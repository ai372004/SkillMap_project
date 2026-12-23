import { Link } from 'react-router-dom';
import { api, fileUrl } from '../../api.js';
import { useAsync } from '../../hooks.js';
import { useLang } from '../../i18n/LanguageContext.jsx';
import { textDir } from '../../i18n/textDir.js';
import Markdown from '../../components/Markdown.jsx';
import { AuthorLine, CommentIcon, HeartIcon } from '../../components/community/parts.jsx';

const SHOWN = 3;

// A project from the community: its first picture (or the start of its text),
// title and author. The whole card opens the post.
function Project({ post }) {
  const { t } = useLang();
  const picture = post.attachments.find((a) => a.kind === 'image');
  return (
    <li className="project">
      {picture ? (
        <img
          className="project__cover"
          src={picture.url ?? fileUrl(picture.id)}
          alt=""
          loading="lazy"
          width={picture.width || undefined}
          height={picture.height || undefined}
        />
      ) : (
        <div className="project__cover project__cover--text">
          <Markdown text={post.body} />
        </div>
      )}
      <div className="project__text">
        <h3 dir={textDir(post.title)}>
          <Link to={`/community/${post.id}`}>{post.title}</Link>
        </h3>
        <AuthorLine author={post.author} date={post.createdAt} size="sm" />
        <p className="project__counts">
          <span>
            <HeartIcon />
            <span className="sr-only">{t('community.like')}</span> {post.likeCount}
          </span>
          <span>
            <CommentIcon />
            <span className="sr-only">{t('community.comments')}</span> {post.commentCount}
          </span>
        </p>
      </div>
    </li>
  );
}

export default function Projects() {
  const { t } = useLang();
  const latest = useAsync(() => api('/community/posts?kind=project'));
  const posts = latest.data?.posts.slice(0, SHOWN) ?? [];
  return (
    <section className="section" aria-labelledby="projects-title">
      <h2 id="projects-title" className="section__title">
        {t('home.projectsTitle')}
      </h2>
      <p className="section__lead">{t('home.projectsLead')}</p>
      <ul className="projects" aria-busy={latest.loading}>
        {latest.loading
          ? Array.from({ length: SHOWN }, (_, i) => <li key={i} className="project project--wait" aria-hidden="true" />)
          : posts.map((post) => <Project key={post.id} post={post} />)}
      </ul>
      {latest.data && !posts.length && <p className="muted">{t('home.projectsEmpty')}</p>}
      <Link to="/community" className="btn btn--ghost">
        {t('home.projectsOpen')}
      </Link>
    </section>
  );
}
