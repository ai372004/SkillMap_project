import { useState } from 'react';
import { Link, createPath, useHref, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../../api.js';
import { useLang } from '../../i18n/LanguageContext.jsx';
import { textDir } from '../../i18n/textDir.js';
import { useCopyLink } from '../../hooks.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import Markdown from '../Markdown.jsx';
import { Attachments, AuthorLine, CommentIcon, HeartIcon, KindBadge, TagList } from './parts.jsx';

// Says to the page of a post that the visitor came from the feed, so it can lead back to the same place.
const FROM_FEED = { fromFeed: true };

const wasEdited = (item) => new Date(item.updatedAt) - new Date(item.createdAt) > 60_000;

// Likes at once on screen; the server's count replaces it (or the like is undone if it fails).
function LikeButton({ post, onChange }) {
  const { t } = useLang();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    if (!user) {
      navigate('/login', { state: { from: createPath(location) } });
      return;
    }
    const liked = !post.liked;
    setBusy(true);
    onChange({ ...post, liked, likeCount: post.likeCount + (liked ? 1 : -1) });
    try {
      const d = await api(`/community/posts/${post.id}/like`, { method: 'PUT', body: { liked } });
      onChange({ ...post, liked: d.liked, likeCount: d.likeCount });
    } catch {
      onChange(post);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      className={`action${post.liked ? ' is-on' : ''}`}
      aria-pressed={post.liked}
      disabled={busy}
      onClick={toggle}
    >
      <HeartIcon filled={post.liked} />
      <span>{t('community.like')}</span>
      <span className="action__count">{post.likeCount}</span>
    </button>
  );
}

function ShareButton({ id }) {
  const { t } = useLang();
  const href = useHref(`/community/${id}`);
  const [copied, copy] = useCopyLink();
  return (
    <button type="button" className="action" onClick={() => copy(new URL(href, window.location.href).href)}>
      <ShareIcon />
      <span role="status">{copied ? t('common.linkCopied') : t('community.share')}</span>
    </button>
  );
}

/**
 * One post in the feed (title links to its page, long text is shortened) or
 * on its own page (`full`). `onChange` receives the post after a like.
 */
export default function PostCard({ post, full = false, onChange, onTag, actions, report }) {
  const { t } = useLang();
  const href = `/community/${post.id}`;
  const long = !full && (post.body.length > 420 || post.body.split('\n').length > 8);
  const Title = full ? 'h1' : 'h2';

  return (
    <article className={`post${full ? ' post--full' : ''}`} aria-labelledby={`post-${post.id}`}>
      <header className="post__head">
        <AuthorLine author={post.author} date={post.createdAt} edited={wasEdited(post)} />
        <KindBadge kind={post.kind} solved={post.solved} />
      </header>
      <Title id={`post-${post.id}`} className="post__title" dir={textDir(post.title)}>
        {full ? (
          post.title
        ) : (
          <Link to={href} state={FROM_FEED}>
            {post.title}
          </Link>
        )}
      </Title>
      {post.body && (
        <div className={`post__body${long ? ' is-clamped' : ''}`}>
          <Markdown text={post.body} />
        </div>
      )}
      {long && (
        <Link to={href} state={FROM_FEED} className="text-link post__more">
          {t('community.readMore')}
        </Link>
      )}
      <Attachments items={post.attachments} />
      {(post.projectUrl || post.repoUrl) && (
        <p className="post__links">
          {post.projectUrl && (
            <a
              className="btn btn--small btn--primary"
              href={post.projectUrl}
              target="_blank"
              rel="noopener noreferrer nofollow ugc"
            >
              {t('community.liveSite')} ↗
            </a>
          )}
          {post.repoUrl && (
            <a
              className="btn btn--small btn--ghost"
              href={post.repoUrl}
              target="_blank"
              rel="noopener noreferrer nofollow ugc"
            >
              {t('community.code')} ↗
            </a>
          )}
        </p>
      )}
      <TagList tags={post.tags} onPick={onTag} />
      <footer className="post__actions">
        <LikeButton post={post} onChange={onChange} />
        {full ? (
          <a
            href="#comments"
            className="action"
            onClick={(e) => {
              e.preventDefault();
              document.getElementById('comments')?.scrollIntoView({ behavior: 'smooth' });
            }}
          >
            <CommentIcon />
            <span>{t('community.comments')}</span>
            <span className="action__count">{post.commentCount}</span>
          </a>
        ) : (
          <Link to={href} state={FROM_FEED} className="action">
            <CommentIcon />
            <span>{t('community.comments')}</span>
            <span className="action__count">{post.commentCount}</span>
          </Link>
        )}
        <ShareButton id={post.id} />
        {actions}
      </footer>
      {report}
    </article>
  );
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path
        d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
