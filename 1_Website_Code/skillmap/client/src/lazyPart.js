import { lazy } from 'react';
import { api } from './api.js';

// Parts of the site that are downloaded when they are first needed.
//
// When a new version goes online while a tab is open, the files of the old one
// are gone, and the next part can't be downloaded. Loading the site again
// brings the new version, so that is done once, by itself. If the file still
// doesn't arrive, or the server can't be reached, the error is passed on.
const RELOADED_AT = 'masar.reloadedAt';
export const page = { reload: () => window.location.reload() };

// Going to another address cancels the downloads of this page. That is no
// reason to load it again: the visitor would be brought back to it.
let leaving = false;
window.addEventListener('beforeunload', () => {
  leaving = true;
  setTimeout(() => (leaving = false), 10_000); // still here after all
});

async function reloadOnce() {
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOADED_AT)) < 60_000) return false;
    await api('/health');
    if (leaving) return true;
    sessionStorage.setItem(RELOADED_AT, String(Date.now()));
  } catch {
    return false; // no server, or no storage: nothing would stop it from reloading again and again
  }
  page.reload();
  return true;
}

export async function loadPart(load) {
  try {
    return await load();
  } catch (error) {
    if (!leaving && !(await reloadOnce())) throw error;
    return new Promise(() => {}); // "loading" stays on the screen until the next page is here
  }
}

export const lazyPart = (load) => lazy(() => loadPart(load));
