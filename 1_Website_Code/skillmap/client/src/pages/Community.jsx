import { useCallback, useEffect, useState } from 'react';
import { Link, createPath, useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useLang } from '../i18n/LanguageContext.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { useAsync } from '../hooks.js';
import { ErrorState, Loading } from '../components/States.jsx';
import EmptyState from '../components/EmptyState.jsx';
import PostCard from '../components/community/PostCard.jsx';

const KINDS = ['', 'project', 'question', 'post'];

// How many pages of the feed were open, by place in the history: coming back
// from a post finds the same posts again.
const opened = new Map();

const unique = (posts) => [...new Map(posts.map((p) => [p.id, p])).values()];

// The community feed: everyone can browse; members post, like and comment.
// The filters live in the address (?kind=&tag=&q=&sort=), so a filtered feed
// can be shared and the back button works.
export default function Community() {
  const { t } = useLang();
  const { user } = useAuth();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const kind = KINDS.includes(params.get('kind')) ? params.get('kind') : '';
  const tag = params.get('tag') || '';
  const q = params.get('q') || '';
  const sort = params.get('sort') === 'top' ? 'top' : 'new';
  // The search box follows the address: a link to the feed or the back button
  // changes the box too. Only our own update after typing leaves it alone, so
  // nothing typed meanwhile is lost.
  const [search, setSearch] = useState(q);
  const [shownQ, setShownQ] = useState(q);
  const typedHere = useNavigationType() === 'REPLACE' && location.state?.typed === true;
  if (q !== shownQ) {
    setShownQ(q);
    if (!typedHere) setSearch(q);
  }
  const tags = useAsync(() => api('/community/tags'), []);

  // The first page comes with the filters (or all the pages that were open, on
  // the way back); "Show more" adds the next ones, kept for the filters they
  // were loaded with.
  const filterKey = `${kind}|${tag}|${q}|${sort}`;
  const pageQuery = (page) => {
    const query = new URLSearchParams({ page: String(page), sort });
    if (kind) query.set('kind', kind);
    if (tag) query.set('tag', tag);
    if (q) query.set('q', q);
    return `/community/posts?${query}`;
  };
  const openPages = opened.get(location.key) ?? 1;
  const first = useAsync(async () => {
    const pages = await Promise.all(Array.from({ length: openPages }, (_, i) => api(pageQuery(i + 1))));
    return { ...pages[0], posts: pages.flatMap((d) => d.posts) };
  }, [filterKey]);
  const [more, setMore] = useState({ key: '', page: 1, posts: [], loading: false, error: null });
  const extra = more.key === filterKey ? more : { page: openPages, posts: [], loading: false, error: null };
  useEffect(() => {
    opened.set(location.key, extra.page);
  }, [location.key, extra.page]);

  const setFilter = useCallback(
    (name, value) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (value) next.set(name, value);
          else next.delete(name);
          return next;
        },
        name === 'q' ? { replace: true, state: { typed: true } } : undefined
      ),
    [setParams]
  );

  // A search starts a moment after the typing stops.
  useEffect(() => {
    if (search.trim() === q) return undefined;
    const timer = setTimeout(() => setFilter('q', search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search, q, setFilter]);

  const loadMore = async () => {
    const key = filterKey;
    const page = extra.page + 1;
    setMore({ ...extra, key, loading: true, error: null });
    try {
      const d = await api(pageQuery(page));
      setMore((m) => (m.key === key ? { key, page, posts: [...m.posts, ...d.posts], loading: false, error: null } : m));
    } catch (error) {
      setMore((m) => (m.key === key ? { ...m, loading: false, error } : m));
    }
  };

  const shown = first.data ? unique([...first.data.posts, ...extra.posts]) : [];
  const updatePost = (post) => {
    const swap = (list) => list.map((p) => (p.id === post.id ? post : p));
    first.setData((d) => ({ ...d, posts: swap(d.posts) }));
    setMore((m) => ({ ...m, posts: swap(m.posts) }));
  };
  const filtered = !!(kind || tag || q);

  return (
    <div className="page community">
      <header className="page-head community__head">
        <div>
          <h1 className="page-title">{t('community.title')}</h1>
          <p className="page-lead">{t('community.lead')}</p>
        </div>
        {user ? (
          <Link to="/community/new" className="btn btn--primary">
            {t('community.newPost')}
          </Link>
        ) : (
          <Link to="/login" state={{ from: createPath(location) }} className="btn btn--ghost">
            {t('community.loginToPost')}
          </Link>
        )}
      </header>

      <div className="community__layout">
        <div className="community__main">
          <div className="community__tools">
            <div className="segmented" role="group" aria-label={t('community.filterKind')}>
              {KINDS.map((k) => (
                <button key={k || 'all'} type="button" aria-pressed={kind === k} onClick={() => setFilter('kind', k)}>
                  {k ? t(`community.plural.${k}`) : t('community.all')}
                </button>
              ))}
            </div>
            <div className="community__search">
              <label className="sr-only" htmlFor="community-search">
                {t('community.search')}
              </label>
              <input
                id="community-search"
                type="search"
                placeholder={t('community.search')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <label className="sr-only" htmlFor="community-sort">
                {t('community.sortLabel')}
              </label>
              <select
                id="community-sort"
                value={sort}
                onChange={(e) => setFilter('sort', e.target.value === 'top' ? 'top' : '')}
              >
                <option value="new">{t('community.sortNew')}</option>
                <option value="top">{t('community.sortTop')}</option>
              </select>
            </div>
            {tag && (
              <p className="community__active">
                {t('community.taggedWith')}{' '}
                <button type="button" className="tag is-active" onClick={() => setFilter('tag', '')}>
                  #{tag} <span aria-hidden="true">×</span>
                  <span className="sr-only">{t('community.clearTag')}</span>
                </button>
              </p>
            )}
          </div>

          {first.error && <ErrorState error={first.error} onRetry={first.reload} />}
          {first.loading && <Loading />}
          {first.data && shown.length === 0 && (
            <EmptyState
              art="start"
              title={filtered ? t('community.noMatches') : t('community.emptyTitle')}
              text={filtered ? '' : t('community.emptyText')}
            >
              {user && !filtered && (
                <Link to="/community/new" className="btn btn--primary">
                  {t('community.newPost')}
                </Link>
              )}
            </EmptyState>
          )}

          <div className="feed" aria-busy={first.loading || extra.loading}>
            {shown.map((post) => (
              <PostCard key={post.id} post={post} onChange={updatePost} onTag={(name) => setFilter('tag', name)} />
            ))}
          </div>

          {extra.error && <ErrorState error={extra.error} onRetry={loadMore} />}
          {first.data && extra.page < first.data.pages && (
            <button type="button" className="btn btn--ghost btn--block" disabled={extra.loading} onClick={loadMore}>
              {extra.loading ? t('common.loading') : t('community.loadMore')}
            </button>
          )}
        </div>

        <aside className="community__side">
          <section className="panel">
            <h2 className="panel__title">{t('community.aboutTitle')}</h2>
            <p>{t('community.aboutText')}</p>
            {user && (
              <p className="community__start">
                <Link to="/community/new?kind=project" className="text-link">
                  {t('community.shareProject')}
                </Link>
                <Link to="/community/new?kind=question" className="text-link">
                  {t('community.askQuestion')}
                </Link>
              </p>
            )}
          </section>
          {tags.data?.tags?.length > 0 && (
            <section className="panel">
              <h2 className="panel__title">{t('community.popularTags')}</h2>
              <ul className="tags">
                {tags.data.tags.map((x) => (
                  <li key={x.tag}>
                    <button
                      type="button"
                      className={`tag${tag.toLowerCase() === x.tag.toLowerCase() ? ' is-active' : ''}`}
                      onClick={() => setFilter('tag', x.tag)}
                      dir="auto"
                    >
                      #{x.tag} <span className="tag__count">{x.count}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
