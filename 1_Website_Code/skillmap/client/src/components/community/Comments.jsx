import { useEffect, useRef, useState } from 'react';
import { Link, createPath, useLocation } from 'react-router-dom';
import { api } from '../../api.js';
import { useLang } from '../../i18n/LanguageContext.jsx';
import { textDir } from '../../i18n/textDir.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import { FormError } from '../States.jsx';
import Markdown from '../Markdown.jsx';
import FilePicker from './FilePicker.jsx';
import ReportButton from './ReportButton.jsx';
import { readyIds, stillUploading } from './uploads.js';
import { Attachments, AuthorLine } from './parts.jsx';

/** Writes a comment, or a reply when `parentId` is given. */
function Composer({ postId, parentId = null, onAdded, onCancel, focusOnOpen = false }) {
  const { t } = useLang();
  const [body, setBody] = useState('');
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const boxRef = useRef(null);

  useEffect(() => {
    if (focusOnOpen) boxRef.current?.focus();
  }, [focusOnOpen]);

  const submit = async (e) => {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const d = await api(`/community/posts/${postId}/comments`, {
        method: 'POST',
        body: { body, parentId, attachments: readyIds(files) },
      });
      onAdded(d.comment);
      setBody('');
      setFiles([]);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const label = parentId ? t('community.writeReply') : t('community.writeComment');
  return (
    <form className={`composer${parentId ? ' composer--reply' : ''}`} onSubmit={submit} noValidate>
      <label className="sr-only" htmlFor={`c-${postId}-${parentId ?? 'top'}`}>
        {label}
      </label>
      <textarea
        ref={boxRef}
        id={`c-${postId}-${parentId ?? 'top'}`}
        rows={parentId ? 2 : 3}
        maxLength={2000}
        placeholder={label}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        dir={textDir(body)}
      />
      <div className="composer__bar">
        <FilePicker items={files} setItems={setFiles} max={2} />
        <div className="composer__buttons">
          {onCancel && (
            <button type="button" className="btn btn--small btn--ghost" onClick={onCancel}>
              {t('common.cancel')}
            </button>
          )}
          <button
            type="submit"
            className="btn btn--small btn--primary"
            disabled={busy || !body.trim() || stillUploading(files)}
          >
            {parentId ? t('community.reply') : t('community.send')}
          </button>
        </div>
      </div>
      <FormError error={error} />
    </form>
  );
}

function Comment({ comment, post, replies, onChanged, onRemoved, onReply, onAnswer, replyingTo, onAdded }) {
  const { t } = useLang();
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(comment.body);
  const [error, setError] = useState(null);
  const mine = user?.id === comment.author.id;
  const canRemove = mine || user?.id === post.author.id || user?.role === 'admin';
  const canAnswer = user?.id === post.author.id && post.kind === 'question';

  const startEditing = () => {
    setText(comment.body);
    setEditing(true);
  };

  const save = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const d = await api(`/community/comments/${comment.id}`, { method: 'PATCH', body: { body: text } });
      onChanged(d.comment);
      setEditing(false);
    } catch (err) {
      setError(err);
    }
  };

  const remove = async () => {
    if (!window.confirm(t('community.confirmDeleteComment'))) return;
    try {
      await api(`/community/comments/${comment.id}`, { method: 'DELETE' });
      onRemoved(comment);
    } catch (err) {
      setError(err);
    }
  };

  return (
    <li className={`comment${comment.accepted ? ' is-accepted' : ''}`} id={`comment-${comment.id}`}>
      <AuthorLine author={comment.author} date={comment.createdAt} edited={!!comment.editedAt} size="sm" />
      {comment.accepted && <p className="comment__answer">✓ {t('community.acceptedAnswer')}</p>}
      {editing ? (
        <form className="composer" onSubmit={save}>
          <label className="sr-only" htmlFor={`edit-${comment.id}`}>
            {t('community.edit')}
          </label>
          <textarea
            id={`edit-${comment.id}`}
            rows={3}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            dir={textDir(text)}
          />
          <div className="composer__buttons">
            <button type="button" className="btn btn--small btn--ghost" onClick={() => setEditing(false)}>
              {t('common.cancel')}
            </button>
            <button type="submit" className="btn btn--small btn--primary" disabled={!text.trim()}>
              {t('common.save')}
            </button>
          </div>
        </form>
      ) : (
        <Markdown text={comment.body} className="comment__body" />
      )}
      <Attachments items={comment.attachments} />
      <div className="comment__actions">
        {user && !comment.parentId && (
          <button type="button" className="link-button" onClick={() => onReply(comment.id)}>
            {t('community.reply')}
          </button>
        )}
        {canAnswer && (
          <button type="button" className="link-button" onClick={() => onAnswer(comment.accepted ? null : comment.id)}>
            {comment.accepted ? t('community.unmarkAnswer') : t('community.markAnswer')}
          </button>
        )}
        {mine && !editing && (
          <button type="button" className="link-button" onClick={startEditing}>
            {t('community.edit')}
          </button>
        )}
        {canRemove && (
          <button type="button" className="link-button link-button--danger" onClick={remove}>
            {t('community.delete')}
          </button>
        )}
        {user && !canRemove && <ReportButton path={`/community/comments/${comment.id}`} />}
      </div>
      <FormError error={error} />
      {(replies.length > 0 || replyingTo === comment.id) && (
        <ul className="comments__replies">
          {replies.map((r) => (
            <Comment
              key={r.id}
              comment={r}
              post={post}
              replies={[]}
              onChanged={onChanged}
              onRemoved={onRemoved}
              onReply={onReply}
              onAnswer={onAnswer}
            />
          ))}
          {replyingTo === comment.id && (
            <li>
              <Composer
                postId={post.id}
                parentId={comment.id}
                onAdded={onAdded}
                onCancel={() => onReply(null)}
                focusOnOpen
              />
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

/** The comments of a post, with replies under each one, and the box to write a new one. */
export default function Comments({ post, comments, setComments, onPostChange }) {
  const { t } = useLang();
  const { user } = useAuth();
  const location = useLocation();
  const [replyingTo, setReplyingTo] = useState(null);
  const [error, setError] = useState(null);

  const top = comments.filter((c) => !c.parentId);
  const repliesOf = (id) => comments.filter((c) => c.parentId === id);

  const added = (comment) => {
    setComments((list) => [...list, comment]);
    onPostChange({ ...post, commentCount: post.commentCount + 1 });
    setReplyingTo(null);
  };
  const changed = (comment) => setComments((list) => list.map((c) => (c.id === comment.id ? comment : c)));
  const removed = (comment) => {
    const gone = comments.filter((c) => c.id === comment.id || c.parentId === comment.id).length;
    setComments((list) => list.filter((c) => c.id !== comment.id && c.parentId !== comment.id));
    onPostChange({ ...post, commentCount: post.commentCount - gone, solved: post.solved && !comment.accepted });
  };
  const answer = async (commentId) => {
    setError(null);
    try {
      await api(`/community/posts/${post.id}/answer`, { method: 'PUT', body: { commentId } });
      setComments((list) => list.map((c) => ({ ...c, accepted: c.id === commentId })));
      onPostChange({ ...post, solved: !!commentId });
    } catch (err) {
      setError(err);
    }
  };

  return (
    <>
      <FormError error={error} />
      {top.length === 0 ? (
        <p className="muted">{post.kind === 'question' ? t('community.noAnswers') : t('community.noComments')}</p>
      ) : (
        <ul className="comments">
          {top.map((c) => (
            <Comment
              key={c.id}
              comment={c}
              post={post}
              replies={repliesOf(c.id)}
              onChanged={changed}
              onRemoved={removed}
              onReply={setReplyingTo}
              onAnswer={answer}
              replyingTo={replyingTo}
              onAdded={added}
            />
          ))}
        </ul>
      )}
      {user ? (
        <Composer postId={post.id} onAdded={added} />
      ) : (
        <p className="community__guest">
          <Link to="/login" state={{ from: createPath(location) }} className="text-link">
            {t('community.loginToComment')}
          </Link>
        </p>
      )}
    </>
  );
}
