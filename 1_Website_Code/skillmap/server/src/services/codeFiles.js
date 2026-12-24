// The rules for the code files a student can send with a task: text files
// only, kept small. Shared by the routes, the GitHub reader and the demo.
import { badRequest } from '../utils/httpError.js';
import { readText } from '../utils/text.js';

export const CODE_EXTENSIONS = new Set(
  'html htm css scss js jsx mjs ts tsx vue json py ipynb java kt c cpp h cs php rb go swift dart sql md txt xml svg yml yaml sh'.split(' ')
);
export const MAX_CODE_FILES = 8;
export const MAX_FILE_CHARS = 100_000;
export const MAX_CODE_CHARS = 150_000;

export const extensionOf = (name) => (name.includes('.') ? name.split('.').pop().toLowerCase() : '');

// "app.js", then "app-2.js" for another file with the same name (from another folder, or pasted).
function freeName(name, used) {
  const dot = name.lastIndexOf('.');
  let free = name;
  for (let n = 2; used.has(free); n += 1) free = `${name.slice(0, dot)}-${n}${name.slice(dot)}`;
  used.add(free);
  return free;
}

/** Checks the files the browser sent: [{ name, content }]. */
export function readCodeFiles(value) {
  if (!Array.isArray(value)) throw badRequest('VALIDATION', 'Invalid files', { fields: ['files'] });
  if (value.length > MAX_CODE_FILES) throw badRequest('CODE_TOO_MANY', 'Too many files', { fields: ['files'] });
  const used = new Set();
  let total = 0;
  const files = value.map((file) => {
    const name = readText(file?.name)
      .split(/[/\\]/)
      .pop()
      .replace(/[\u0000-\u001f"<>|*?:]/g, '')
      .trim()
      .slice(-120);
    const content = typeof file?.content === 'string' ? file.content : '';
    total += content.length;
    if (!CODE_EXTENSIONS.has(extensionOf(name)) || !content.trim() || content.length > MAX_FILE_CHARS || content.includes('\u0000')) {
      throw badRequest('CODE_FILE', 'Only text code files can be sent', { fields: ['files'], name });
    }
    return { name: freeName(name, used), content };
  });
  if (total > MAX_CODE_CHARS) throw badRequest('CODE_TOO_LARGE', 'The files are too large', { fields: ['files'] });
  return files;
}
