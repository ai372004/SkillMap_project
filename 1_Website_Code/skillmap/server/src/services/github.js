// Reads the main code files of a public GitHub repository, so the AI can
// review a task that was sent as a link. Only github.com links are followed,
// and only a few small text files are read. Works on the server and in the demo.
import { HttpError, badRequest } from '../utils/httpError.js';
import { CODE_EXTENSIONS, MAX_CODE_FILES, MAX_FILE_CHARS, extensionOf } from './codeFiles.js';

const TIMEOUT_MS = 12_000;
// Less than for uploaded files: a repository can hold far more than the task needs.
const MAX_REPO_CHARS = 80_000;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * The repository a link points to: { owner, repo, ref, path }, or null when it
 * isn't a GitHub repository. Also reads links to a branch and folder (/tree/…)
 * or to one file (/blob/…).
 */
export function parseGithubUrl(link) {
  let url;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.hostname !== 'github.com' && url.hostname !== 'www.github.com') return null;
  let parts;
  try {
    parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const [owner, rawRepo, view, ref, ...rest] = parts;
  const repo = rawRepo?.replace(/\.git$/, '');
  const safe = (x) => NAME.test(x) && x !== '.' && x !== '..';
  if (!owner || !repo || !safe(owner) || !safe(repo)) return null;
  if (view !== 'tree' && view !== 'blob') return { owner, repo, ref: 'HEAD', path: '' };
  if (!ref || !safe(ref) || rest.includes('..')) return null;
  return { owner, repo, ref, path: rest.join('/') };
}

// Folders and files that are not the student's own work, or not worth reading.
const SKIP_DIRS = /(^|\/)(node_modules|dist|build|out|vendor|coverage|\.[^/]+|__pycache__|venv|env|bin|obj|target|migrations)\//;
const SKIP_FILES = /(^|\/)(package-lock\.json|composer\.lock|.*\.min\.(js|css)|.*\.map|tsconfig.*\.json|.*\.config\.(js|mjs|ts))$/i;
// What to read first when there are more files than we can send.
const MAIN_NAMES = /(^|\/)(index|main|app|server|style|styles|home|script)\.[a-z]+$/i;
const LATER = new Set(['md', 'txt', 'json', 'svg', 'xml', 'yml', 'yaml', 'sh']);

/** Picks the files to read from the repository's list of { path, size }. */
export function pickFiles(entries, folder = '') {
  const inFolder = (path) => !folder || path === folder || path.startsWith(`${folder}/`);
  const rank = ({ path }) =>
    (LATER.has(extensionOf(path)) ? 100 : 0) + (MAIN_NAMES.test(path) ? 0 : 10) + Math.min(9, path.split('/').length - 1);
  const list = entries
    .filter((f) => inFolder(f.path) && CODE_EXTENSIONS.has(extensionOf(f.path)))
    .filter((f) => !SKIP_DIRS.test(f.path) && !SKIP_FILES.test(f.path) && f.size > 0 && f.size <= MAX_FILE_CHARS)
    .sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
  const picked = [];
  let total = 0;
  for (const f of list) {
    if (picked.length >= MAX_CODE_FILES) break;
    if (total + f.size > MAX_REPO_CHARS) continue;
    picked.push(f);
    total += f.size;
  }
  return picked;
}

const encodePath = (path) => path.split('/').map(encodeURIComponent).join('/');

/**
 * The main code files of the repository in `link`: [{ name, content }].
 * Throws a clear error when the repository is private, missing or has no code.
 */
export async function readGithubCode(link, { fetchImpl = fetch, token = '' } = {}) {
  const at = parseGithubUrl(link);
  if (!at) throw badRequest('NOT_GITHUB', 'The link is not a GitHub repository');
  const get = async (url, headers = {}) => {
    let res;
    try {
      res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new HttpError(502, 'GITHUB_BUSY', 'GitHub did not answer');
    }
    if (res.status === 404 || res.status === 409) {
      throw badRequest('GITHUB_NOT_FOUND', 'The repository or branch is private, empty or does not exist');
    }
    if (!res.ok) throw new HttpError(502, 'GITHUB_BUSY', `GitHub answered ${res.status}`);
    return res;
  };

  const repo = `${encodeURIComponent(at.owner)}/${encodeURIComponent(at.repo)}`;
  const headers = { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const api = (path) => get(`https://api.github.com/repos/${repo}/git/${path}`, headers);
  const treeOf = (ref) => api(`trees/${encodeURIComponent(ref)}?recursive=1`);
  let tree;
  try {
    tree = await treeOf(at.ref);
  } catch (err) {
    if (err.code !== 'GITHUB_NOT_FOUND' || !at.path) throw err;
    // In /tree/feature/login/src the branch can be "feature/login": take the
    // longest branch name the link starts with. Never another branch, so the
    // code that is reviewed is always the code that was sent.
    const full = `${at.ref}/${at.path}`;
    const branches = (await (await api(`matching-refs/heads/${encodeURIComponent(at.ref)}`)).json())
      .map((x) => ({ name: String(x.ref).replace('refs/heads/', ''), sha: String(x.object?.sha) }))
      .filter(({ name }) => full === name || full.startsWith(`${name}/`))
      .sort((a, b) => b.name.length - a.name.length);
    if (!branches.length) throw err;
    Object.assign(at, { ref: branches[0].sha, path: full.slice(branches[0].name.length + 1) });
    tree = await treeOf(at.ref);
  }
  const entries = ((await tree.json()).tree || [])
    .filter((x) => x.type === 'blob')
    .map((x) => ({ path: String(x.path), size: Number(x.size) || 0 }));
  const picked = pickFiles(entries, at.path);
  if (!picked.length) throw badRequest('GITHUB_NO_CODE', 'No code files were found in the repository');

  const files = await Promise.all(
    picked.map(async (f) => {
      const res = await get(`https://raw.githubusercontent.com/${repo}/${encodeURIComponent(at.ref)}/${encodePath(f.path)}`);
      return { name: f.path.slice(-120), content: (await res.text()).slice(0, MAX_FILE_CHARS) };
    })
  );
  const readable = files.filter((f) => f.content.trim() && !f.content.includes('\u0000'));
  if (!readable.length) throw badRequest('GITHUB_NO_CODE', 'No code files were found in the repository');
  return readable;
}
