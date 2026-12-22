import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useLang } from '../i18n/LanguageContext.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { useArrival, useAsync } from '../hooks.js';
import { ErrorState, FormError, Loading } from '../components/States.jsx';
import PostCard from '../components/community/PostCard.jsx';
import Comments from '../components/community/Comments.jsx';
import ReportButton from '../components/community/ReportButton.jsx';

// One post on its own page, with its comments. Anyone can read it.
export default function CommunityPost() {
  const { id } = useParams();
  const { t } = useLang();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { hash } = useLocation();
  const data = useAsync(() => api(`/community/posts/${id}`), [id]);
  // A notification can lead to a new comment on the post already open.
  useArrival(data.refresh);
  const [error, setError] = useState(null);

  // The comment the link points to, once it is on the page.
  const target = hash.slice(1);
  const shown = !!data.data && (target === 'comments' || data.data.comments.some((c) => `comment-${c.id}` === target));
  useEffect(() => {
    if (shown) document.getElementById(target)?.scrollIntoView({ block: 'center' });
  }, [target, shown]);

  if (data.loading) return <Loading />;
  if (data.error) {
    return (
      <div className="page page--narrow">
        {data.error.status === 404 ? (
          <div className="state">
            <p>{t('community.postGone')}</p>
            <Link to="/community" className="btn btn--ghost">
              {t('community.back')}
            </Link>
          </div>
        ) : (
          <ErrorState error={data.error} onRetry={data.reload} />
        )}
      </div>
    );
  }

  const { post, comments } = data.data;
  const setPost = (next) => data.setData((d) => ({ ...d, post: next }));
  const setComments = (update) => data.setData((d) => ({ ...d, comments: update(d.comments) }));
  const mine = user?.id === post.author.id;

  const remove = async () => {
    if (!window.confirm(t('community.confirmDeletePost'))) return;
    try {
      await api(`/community/posts/${post.id}`, { method: 'DELETE' });
      navigate('/community', { replace: true });
    } catch (err) {
      setError(err);
    }
  };

  return (
    <div className="page page--narrow community">
      <p className="back-row">
        <Link to="/community" className="text-link">
          {t('community.back')}
        </Link>
      </p>
      <PostCard
        post={post}
        full
        onChange={setPost}
        onTag={(tag) => navigate(`/community?tag=${encodeURIComponent(tag)}`)}
        actions={
          (mine || user?.role === 'admin') && (
            <span className="post__owner">
              {mine && (
                <Link to={`/community/${post.id}/edit`} className="link-button">
                  {t('community.edit')}
                </Link>
              )}
              <button type="button" className="link-button link-button--danger" onClick={remove}>
                {t('community.delete')}
              </button>
            </span>
          )
        }
        report={user && !mine && user.role !== 'admin' && <ReportButton path={`/community/posts/${post.id}`} />}
      />
      <FormError error={error} />
      <section id="comments" className="comments-section" aria-labelledby="comments-title">
        <h2 id="comments-title" className="comments-section__title">
          {post.kind === 'question'
            ? t('community.answersTitle', { n: post.commentCount })
            : t('community.commentsTitle', { n: post.commentCount })}
        </h2>
        <Comments post={post} comments={comments} setComments={setComments} onPostChange={setPost} />
      </section>
    </div>
  );
}
