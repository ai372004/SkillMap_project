import { useEffect, useRef, useState } from 'react';
import { fileUrl } from '../../api.js';
import { useLang } from '../../i18n/LanguageContext.jsx';
import { useTimeAgo, useTracks } from '../../hooks.js';
import { trackById } from '../Bits.jsx';

// A round badge with the person's initials, in a colour that stays the same for them.
export function Avatar({ name, id, size = 'md' }) {
  const initials = String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => [...word][0])
    .join('')
    .toUpperCase();
  const hue = [...String(id)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 17);
  return (
    <span className={`avatar avatar--${size}`} style={{ '--avatar-hue': hue }} aria-hidden="true">
      {initials}
    </span>
  );
}

/** Who wrote it, their track and level (or "Supervisor"), and when. */
export function AuthorLine({ author, date, edited, size }) {
  const { t, pick } = useLang();
  const tracks = useTracks();
  const timeAgo = useTimeAgo();
  const track = trackById(tracks.data, author.track);
  return (
    <div className="author">
      <Avatar name={author.name} id={author.id} size={size} />
      <div className="author__text">
        <span className="author__name">{author.name}</span>
        <span className="author__meta">
          {author.role === 'admin' ? (
            <span className="author__role">{t('community.supervisor')}</span>
          ) : (
            track && (
              <span className="author__track" style={{ '--track-base': track.color }}>
                {pick(track.short)}
                {author.level && ` · ${t(`levels.${author.level}`)}`}
              </span>
            )
          )}
          <time dateTime={new Date(date).toISOString()}>{timeAgo(date)}</time>
          {edited && <span>· {t('community.edited')}</span>}
        </span>
      </div>
    </div>
  );
}

export function KindBadge({ kind, solved }) {
  const { t } = useLang();
  return (
    <span className={`kind kind--${kind}${solved ? ' is-solved' : ''}`}>
      {solved ? t('community.solved') : t(`community.kinds.${kind}`)}
    </span>
  );
}

export function TagList({ tags, onPick }) {
  if (!tags?.length) return null;
  return (
    <ul className="tags" aria-label="tags">
      {tags.map((tag) => (
        <li key={tag}>
          {onPick ? (
            <button type="button" className="tag" onClick={() => onPick(tag)} dir="auto">
              #{tag}
            </button>
          ) : (
            <span className="tag" dir="auto">
              #{tag}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

const formatSize = (bytes) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

// The full-size image over the page; Escape, the button or a click outside closes it.
function Lightbox({ image, onClose }) {
  const { t } = useLang();
  const closeRef = useRef(null);
  useEffect(() => {
    const before = document.activeElement;
    closeRef.current?.focus();
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={image.name}>
      {/* The dark area around the image closes it too (the button below does the same for the keyboard). */}
      <button type="button" className="lightbox__backdrop" tabIndex={-1} aria-hidden="true" onClick={onClose} />
      <img src={image.url ?? fileUrl(image.id)} alt={image.name} />
      <button ref={closeRef} type="button" className="lightbox__close" onClick={onClose}>
        {t('common.close')}
      </button>
    </div>
  );
}

/** The images of a post or comment as a grid (click to enlarge), then the other files. */
export function Attachments({ items }) {
  const { t } = useLang();
  const [open, setOpen] = useState(null);
  if (!items?.length) return null;
  const images = items.filter((a) => a.kind === 'image');
  const files = items.filter((a) => a.kind === 'file');
  return (
    <div className="attachments">
      {images.length > 0 && (
        <ul className={`gallery gallery--${Math.min(images.length, 4)}`}>
          {images.map((img) => (
            <li key={img.id}>
              <button type="button" className="gallery__item" onClick={() => setOpen(img)}>
                <img
                  src={img.url ?? fileUrl(img.id)}
                  alt={img.name}
                  loading="lazy"
                  width={img.width || undefined}
                  height={img.height || undefined}
                />
                <span className="sr-only">{t('community.enlarge')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <ul className="files">
          {files.map((f) => (
            <li key={f.id}>
              <a className="file-chip" href={f.url ?? fileUrl(f.id)} download={f.name}>
                <FileIcon />
                <span className="file-chip__name" dir="auto">
                  {f.name}
                </span>
                <span className="file-chip__size" dir="ltr">
                  {formatSize(f.size)}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {open && <Lightbox image={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function FileIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path
        d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function HeartIcon({ filled }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path
        d="M12 20.5s-7.5-4.6-9.3-9.4C1.4 7.6 3.6 4 7.2 4c2 0 3.6 1.1 4.8 2.8C13.2 5.1 14.8 4 16.8 4c3.6 0 5.8 3.6 4.5 7.1-1.8 4.8-9.3 9.4-9.3 9.4z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CommentIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}
