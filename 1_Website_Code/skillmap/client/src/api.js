// Small wrapper around fetch for the skillmap API.
const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '') + '/api';
const TOKEN_KEY = 'masar.token';

// The session, in a browser that blocks its storage: the visitor stays signed
// in until the page is closed.
let held = null;

export function getToken() {
  try {
    return held ?? localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token) {
  held = null;
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    held = token;
  }
}

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let onUnauthorized = null;
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

function authHeaders(extra) {
  const headers = { Accept: 'application/json', ...extra };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function send(path, init) {
  try {
    return await fetch(BASE + path, init);
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK', 'Network error');
  }
}

// Turns an error answer into an ApiError (and signs out on an expired session).
async function failure(res, hadToken) {
  const err = (await res.json().catch(() => ({}))).error || {};
  if (res.status === 401 && hadToken && onUnauthorized) onUnauthorized();
  return new ApiError(
    res.status,
    err.code || (res.status >= 500 ? 'SERVER_ERROR' : 'default'),
    err.message,
    err.details
  );
}

export async function api(path, { method = 'GET', body } = {}) {
  const headers = authHeaders(body !== undefined ? { 'Content-Type': 'application/json' } : {});
  const res = await send(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw await failure(res, !!headers.Authorization);
  return res.json().catch(() => ({}));
}

/** Where a community image or file can be opened. */
export const fileUrl = (id) => `${BASE}/community/files/${id}`;

/**
 * Uploads one image or file to the community (its bytes, as they are) and
 * resolves with the saved attachment. Images keep their type; any other file
 * is sent as plain bytes, and the server decides by its name.
 */
export async function apiUpload(blob, { name, width, height, image }) {
  const params = new URLSearchParams({ name });
  if (width) params.set('width', width);
  if (height) params.set('height', height);
  const headers = authHeaders({ 'Content-Type': image ? blob.type : 'application/octet-stream' });
  const res = await send(`/community/uploads?${params}`, { method: 'POST', headers, body: blob });
  if (!res.ok) throw await failure(res, !!headers.Authorization);
  return (await res.json()).attachment;
}

/**
 * Sends JSON and reads the answer as server-sent events (the assistant's
 * reply arrives in pieces); `onEvent` gets each event. Stops with `signal`.
 */
export async function apiStream(path, body, onEvent, { signal } = {}) {
  const headers = authHeaders({ 'Content-Type': 'application/json', Accept: 'text/event-stream' });
  const res = await send(path, { method: 'POST', headers, body: JSON.stringify(body), signal });
  if (!res.ok) throw await failure(res, !!headers.Authorization);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end;
    while ((end = buffer.indexOf('\n\n')) !== -1) {
      const line = buffer
        .slice(0, end)
        .split('\n')
        .find((l) => l.startsWith('data: '));
      buffer = buffer.slice(end + 2);
      if (line) onEvent(JSON.parse(line.slice(6)));
    }
  }
}

/**
 * Downloads a file from the API (sent with the login token) and saves it
 * under the name the server suggests, or `fallbackName`.
 */
export async function apiDownload(path, fallbackName) {
  const token = getToken();
  let res;
  try {
    res = await fetch(BASE + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Network error');
  }
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))).error || {};
    throw new ApiError(res.status, err.code || (res.status >= 500 ? 'SERVER_ERROR' : 'default'), err.message);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Cached public data that rarely changes.
let tracksPromise = null;
export function loadTracks() {
  tracksPromise ??= api('/tracks')
    .then((d) => d.tracks)
    .catch((e) => {
      tracksPromise = null;
      throw e;
    });
  return tracksPromise;
}
