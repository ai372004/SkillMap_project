import { lazy } from 'react';

// Parts of the site that are downloaded when they are first needed.
//
// When a new version goes online while a tab is open, the files of the old one
// are gone, and the next part can't be downloaded. Loading the site again
// brings the new version, so that is done once, by itself. If the file still
// doesn't arrive (no connection, for example), the error is passed on.
const RELOADED_AT = 'masar.reloadedAt';
export const page = { reload: () => window.location.reload() };

function reloadOnce() {
  if (navigator.onLine === false) return false;
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOADED_AT)) < 60_000) return false;
    sessionStorage.setItem(RELOADED_AT, String(Date.now()));
  } catch {
    return false; // nothing would stop it from reloading again and again
  }
  page.reload();
  return true;
}

export function loadPart(load) {
  return load().catch((error) => {
    if (!reloadOnce()) throw error;
    return new Promise(() => {}); // "loading" stays on the screen until the page is back
  });
}

export const lazyPart = (load) => lazy(() => loadPart(load));
