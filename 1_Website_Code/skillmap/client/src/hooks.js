import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { loadTracks } from './api.js';
import { useLang } from './i18n/LanguageContext.jsx';

// A dependency list turned into one string, so the effect below can compare
// it without spreading an array into its dependency list.
const keyOf = (deps) =>
  deps.map((d) => (d !== null && typeof d === 'object' ? JSON.stringify(d) : String(d))).join('\u0001');

/**
 * Runs an async loader and tracks loading / error / data.
 * Re-runs when `deps` change or when `reload()` is called; `refresh()` also
 * loads again, but the page keeps what it shows until the new data is here.
 * The loader is read through a ref, so callers can pass an inline function.
 */
export function useAsync(loader, deps = []) {
  const loaderRef = useRef(loader);
  const [tick, setTick] = useState(0);
  const depsKey = keyOf(deps);
  const requestKey = `${tick}|${depsKey}`;
  const [result, setResult] = useState({ key: null, error: null, data: null });
  const keyRef = useRef(requestKey);
  const editsRef = useRef(0);

  useEffect(() => {
    loaderRef.current = loader;
    keyRef.current = requestKey;
  });

  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => loaderRef.current())
      .then((data) => !cancelled && setResult({ key: requestKey, error: null, data }))
      .catch((error) => !cancelled && setResult({ key: requestKey, error, data: null }));
    return () => {
      cancelled = true;
    };
  }, [requestKey]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const setData = useCallback((updater) => {
    editsRef.current += 1;
    setResult((r) => ({ ...r, data: typeof updater === 'function' ? updater(r.data) : updater }));
  }, []);
  const refresh = useCallback(() => {
    const key = keyRef.current;
    const edits = editsRef.current;
    loaderRef.current().then(
      // Left out if the page moved on, or changed the data itself, meanwhile.
      (data) =>
        edits === editsRef.current && setResult((r) => (r.key === key && !r.error ? { key, error: null, data } : r)),
      () => {} // the page keeps what it has
    );
  }, []);

  const settled = result.key === requestKey;
  return {
    loading: !settled,
    error: settled ? result.error : null,
    data: settled ? result.data : null,
    reload,
    refresh,
    setData,
  };
}

/** What to show when some of a page's loads failed: the error, and a retry of every one that failed. */
export function failureOf(...loads) {
  const failed = loads.filter((x) => x.error);
  return failed.length > 0 && { error: failed[0].error, onRetry: () => failed.forEach((x) => x.reload()) };
}

/**
 * Calls `refresh` when a link leads to the page that is already open, as a
 * notification about it does: the address is the same, but there is news.
 */
export function useArrival(refresh) {
  const { key } = useLocation();
  const seenRef = useRef(key);
  useEffect(() => {
    if (seenRef.current === key) return;
    seenRef.current = key;
    refresh();
  }, [key, refresh]);
}

/**
 * [open, setOpen] of something that opens over the page, such as the menu:
 * moving to another page closes it, and coming back finds it closed.
 */
export function useOpenOverPage() {
  const { key } = useLocation();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(key);
  if (page !== key) {
    setPage(key);
    setOpen(false);
  }
  return [open, setOpen];
}

/**
 * Something being written, kept in this browser under `key` until `clear()`,
 * so leaving the page doesn't lose it: [draft, setDraft, clear].
 */
export function useDraft(key) {
  const [draft, setDraft] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      return null;
    }
  });
  const change = (next) => {
    setDraft(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* storage blocked or full: the draft lasts as long as the page */
    }
  };
  const clear = () => {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  };
  return [draft, change, clear];
}

/** Copies an address and says so for a moment; where that is blocked, shows it to copy by hand. */
export function useCopyLink() {
  const { t } = useLang();
  const [copied, setCopied] = useState(false);
  const copy = async (url) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      window.prompt(t('common.copyLink'), url);
    }
  };
  return [copied, copy];
}

export function useTracks() {
  return useAsync(loadTracks, []);
}

export function useErrorText() {
  const { t } = useLang();
  return (error) => {
    if (!error) return '';
    const code = error.code || 'default';
    const text = t(`errors.${code}`);
    return text === `errors.${code}` ? t('errors.default') : text;
  };
}

/** "5 minutes ago", "yesterday", then the date: for posts and comments. */
export function useTimeAgo() {
  const { lang, formatDate } = useLang();
  return (date) => {
    const seconds = Math.round((Date.now() - new Date(date).getTime()) / 1000);
    const rtf = new Intl.RelativeTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en', { numeric: 'auto' });
    if (seconds < 45) return rtf.format(0, 'second');
    if (seconds < 3600) return rtf.format(-Math.max(1, Math.round(seconds / 60)), 'minute');
    if (seconds < 86400) return rtf.format(-Math.round(seconds / 3600), 'hour');
    if (seconds < 7 * 86400) return rtf.format(-Math.round(seconds / 86400), 'day');
    return formatDate(date);
  };
}
