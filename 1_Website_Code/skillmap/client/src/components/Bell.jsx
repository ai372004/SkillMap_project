import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../api.js';
import { useLang } from '../i18n/LanguageContext.jsx';
import { useOpenOverPage, useTimeAgo } from '../hooks.js';
import { Avatar } from './community/parts.jsx';

// The bell in the top bar: comments, replies, likes, accepted answers,
// reviewed tasks, certificates and the outcome of reports, and for the
// supervisor the tasks that wait for a review. Checked on every page change and
// when the tab gets the focus again. Opening it marks what it shows as read.

// Where a notification leads (nothing for a removed post).
function linkOf(n) {
  if (n.kind === 'task_submitted') return '/admin?tab=submissions';
  if (n.kind === 'task_review') return `/tasks#${n.taskId}`;
  if (n.kind === 'test_open') return `/level-test/${n.track}`;
  if (n.kind === 'certificate') return `/certificate?code=${n.certificate}`;
  if (n.kind === 'report_accepted' || n.kind === 'report_rejected') {
    return `/level-result/${n.track}?attempt=${n.attempt}`;
  }
  if (!n.postId) return null;
  return `/community/${n.postId}${n.commentId ? `#comment-${n.commentId}` : ''}`;
}

// A certificate comes from the platform, not from a person.
const CertificateMark = () => (
  <span className="avatar avatar--sm bell__certificate" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="18" height="18" focusable="false">
      <circle cx="12" cy="9" r="6" />
      <path d="M8.5 14L7 21.5l5-2.6 5 2.6L15.5 14M9.6 9.2l1.7 1.7 3.2-3.5" />
    </svg>
  </span>
);

// An Arabic name in an English sentence (or the other way round) keeps its own
// direction and leaves the words around it in order.
const isolate = (text) => `\u2068${text}\u2069`;

export default function Bell() {
  const { t, pick } = useLang();
  const timeAgo = useTimeAgo();
  const location = useLocation();
  const [data, setData] = useState({ unread: 0, items: [] });
  const [open, setOpen] = useOpenOverPage();
  const boxRef = useRef(null);
  const buttonRef = useRef(null);

  // These are hints: if a check fails, the last answer stays.
  const refresh = useCallback(() => {
    api('/notifications')
      .then((d) => Array.isArray(d.items) && setData(d))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    const onFocus = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [refresh, location.pathname]);

  useEffect(() => {
    if (!open) return undefined;
    const close = () => setOpen(false);
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      close();
      buttonRef.current?.focus();
    };
    const onPointer = (e) => !boxRef.current?.contains(e.target) && close();
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open, setOpen]);

  const toggle = () => {
    setOpen(!open);
    if (open) return;
    // Checked again first, so only what the person can see is marked as read.
    // The new ones stay highlighted until the next check.
    api('/notifications')
      .then((d) => {
        if (!Array.isArray(d.items)) return undefined;
        setData({ ...d, unread: 0 });
        return d.unread
          ? api('/notifications/read', { method: 'POST', body: { upTo: d.items[0].id } }).then((left) =>
              setData((now) => ({ ...now, unread: left.unread || 0 }))
            )
          : undefined;
      })
      .catch(() => {});
  };

  const textOf = (n) => {
    const key = n.kind === 'task_review' ? `task_${n.status}` : n.kind;
    return t(`bell.kinds.${key}`, { name: isolate(n.actor?.name ?? ''), about: isolate(pick(n.about)) });
  };

  return (
    <div className="bell" ref={boxRef}>
      <button
        ref={buttonRef}
        type="button"
        className="bell__button"
        aria-expanded={open}
        aria-controls="bell-list"
        onClick={toggle}
      >
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
          <path
            d="M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15zM10 21h4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className="sr-only">{data.unread ? t('bell.unread', { n: data.unread }) : t('bell.title')}</span>
        {data.unread > 0 && (
          <span className="bell__count" aria-hidden="true">
            {data.unread > 9 ? '9+' : data.unread}
          </span>
        )}
      </button>
      {open && (
        <section id="bell-list" className="bell__panel" aria-label={t('bell.title')}>
          <h2 className="bell__title">{t('bell.title')}</h2>
          {data.items.length === 0 ? (
            <p className="bell__empty">{t('bell.empty')}</p>
          ) : (
            <ul className="bell__list">
              {data.items.map((n) => {
                const to = linkOf(n);
                const body = (
                  <>
                    {n.kind === 'certificate' ? (
                      <CertificateMark />
                    ) : (
                      <Avatar name={n.actor?.name} id={n.actor?.id ?? 0} size="sm" />
                    )}
                    <span className="bell__text">
                      <span>{textOf(n)}</span>
                      <time dateTime={new Date(n.createdAt).toISOString()}>{timeAgo(n.createdAt)}</time>
                    </span>
                  </>
                );
                return (
                  <li key={n.id} className={n.read ? '' : 'is-new'}>
                    {to ? (
                      <Link to={to} className="bell__item">
                        {body}
                      </Link>
                    ) : (
                      <div className="bell__item">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
