// The community pages: the public feed, likes, and a question with its answers.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import { AuthProvider } from '../auth/AuthContext.jsx';
import Community from '../pages/Community.jsx';
import CommunityPost from '../pages/CommunityPost.jsx';

const json = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
const author = (id, name, extra = {}) => ({
  id,
  name,
  role: 'student',
  track: 'frontend',
  level: 'intermediate',
  ...extra,
});
const post = (id, fields) => ({
  id,
  kind: 'project',
  title: `Post ${id}`,
  body: '',
  track: null,
  projectUrl: null,
  repoUrl: null,
  tags: [],
  author: author(7, 'Omar'),
  likeCount: 0,
  commentCount: 0,
  liked: false,
  solved: false,
  attachments: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...fields,
});

function renderAt(path, news = null) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <LanguageProvider>
        <AuthProvider>
          {news && <Link to={news}>news</Link>}
          <Routes>
            <Route path="/community" element={<Community />} />
            <Route path="/community/:id" element={<CommunityPost />} />
            <Route path="/login" element={<p>login page</p>} />
          </Routes>
        </AuthProvider>
      </LanguageProvider>
    </MemoryRouter>
  );
}

describe('Community', () => {
  let calls;
  beforeEach(() => {
    calls = [];
    localStorage.clear();
    localStorage.setItem('masar.lang', 'en');
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function serve(routes, user = null) {
    if (user) localStorage.setItem('masar.token', 'token');
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const u = String(url);
      calls.push({ url: u, method: init.method || 'GET', body: init.body && JSON.parse(init.body) });
      if (u.endsWith('/auth/me')) return json(200, { user });
      if (u.endsWith('/tracks'))
        return json(200, {
          tracks: [
            {
              id: 'frontend',
              color: '#1d5fd6',
              short: { ar: 'Front-end', en: 'Front-end' },
              name: { ar: 'Front-end', en: 'Front-end' },
            },
          ],
        });
      for (const [match, reply] of routes) if (match(u, init.method || 'GET')) return reply(u, init);
      return json(200, {});
    });
  }

  it('anyone can browse the feed and filter it by technology', async () => {
    serve([
      [(u) => u.includes('/community/tags'), () => json(200, { tags: [{ tag: 'CSS', count: 2 }] })],
      [
        (u) => u.includes('/community/posts?'),
        (u) =>
          json(200, {
            posts: u.includes('tag=CSS')
              ? [post(2, { title: 'Flexbox help', kind: 'question', tags: ['CSS'] })]
              : [
                  post(1, { title: 'My portfolio', tags: ['HTML', 'CSS'] }),
                  post(2, { title: 'Flexbox help', kind: 'question', tags: ['CSS'] }),
                ],
            page: 1,
            pages: 1,
            total: 2,
          }),
      ],
    ]);
    renderAt('/community');
    expect(await screen.findByRole('heading', { name: 'My portfolio' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Log in to post' })).toBeInTheDocument();

    fireEvent.click(within(screen.getAllByRole('article')[0]).getByRole('button', { name: '#CSS' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'My portfolio' })).toBeNull());
    expect(calls.some((c) => c.url.includes('tag=CSS'))).toBe(true);
    expect(screen.getByText('Posts about')).toBeInTheDocument();
  });

  it('opens more posts, and shows the same ones on the way back from a post', async () => {
    const pageIn = (u) => Number(new URL(u, 'http://localhost').searchParams.get('page'));
    const onPage = (n) => post(n, { title: `Post of page ${n}` });
    serve([
      [(u) => u.includes('/community/tags'), () => json(200, { tags: [] })],
      [
        (u) => u.includes('/community/posts?'),
        (u) => json(200, { posts: [onPage(pageIn(u))], page: pageIn(u), pages: 3, total: 3 }),
      ],
      [(u) => u.endsWith('/community/posts/2'), () => json(200, { post: onPage(2), comments: [] })],
    ]);
    renderAt('/community');
    const shown = () => screen.getAllByRole('article').map((x) => within(x).getByRole('heading').textContent);
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    fireEvent.click(await screen.findByRole('link', { name: 'Post of page 2' }));
    fireEvent.click(await screen.findByRole('link', { name: 'Back to the community' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    await screen.findByRole('link', { name: 'Post of page 3' });
    expect(shown()).toEqual(['Post of page 1', 'Post of page 2', 'Post of page 3']);
  });

  it('says so when a post is gone or its address is wrong', async () => {
    serve([
      [(u) => u.endsWith('/community/posts/9'), () => json(404, { error: { code: 'UNKNOWN_POST' } })],
      [(u) => u.endsWith('/community/posts/abc'), () => json(400, { error: { code: 'INVALID_ID' } })],
    ]);
    for (const id of ['9', 'abc']) {
      renderAt(`/community/${id}`);
      expect(
        await screen.findByRole('heading', { level: 1, name: 'This post doesn’t exist or was removed.' })
      ).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Back to the community' })).toHaveAttribute('href', '/community');
      cleanup();
    }
  });

  it('a like shows at once and is saved', async () => {
    serve(
      [
        [(u) => u.includes('/community/tags'), () => json(200, { tags: [] })],
        [
          (u) => u.includes('/community/posts?'),
          () => json(200, { posts: [post(1, { likeCount: 2 })], page: 1, pages: 1, total: 1 }),
        ],
        [
          (u, m) => u.endsWith('/community/posts/1/like') && m === 'PUT',
          () => json(200, { liked: true, likeCount: 3 }),
        ],
      ],
      { id: 9, name: 'Sara', role: 'student' }
    );
    renderAt('/community');
    const like = await screen.findByRole('button', { name: /Like/ });
    expect(like).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(like);
    await waitFor(() => expect(screen.getByRole('button', { name: /Like/ })).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByRole('button', { name: /Like/ })).toHaveTextContent('3');
    expect(calls.find((c) => c.method === 'PUT').body).toEqual({ liked: true });
  });

  it('a question shows its replies under each answer, and its writer picks the answer', async () => {
    const comments = [
      {
        id: 11,
        postId: 5,
        parentId: null,
        body: 'Add `flex-wrap: wrap`.',
        accepted: false,
        author: author(3, 'Mariam'),
        attachments: [],
        createdAt: new Date().toISOString(),
        editedAt: null,
      },
      {
        id: 12,
        postId: 5,
        parentId: 11,
        body: 'Thanks!',
        accepted: false,
        author: author(9, 'Sara'),
        attachments: [],
        createdAt: new Date().toISOString(),
        editedAt: null,
      },
    ];
    serve(
      [
        [
          (u) => u.endsWith('/community/posts/5'),
          () =>
            json(200, {
              post: post(5, { kind: 'question', title: 'Cards overflow', author: author(9, 'Sara'), commentCount: 2 }),
              comments,
            }),
        ],
        [(u, m) => u.endsWith('/community/posts/5/answer') && m === 'PUT', () => json(200, { commentId: 11 })],
      ],
      { id: 9, name: 'Sara', role: 'student' }
    );
    renderAt('/community/5');
    expect(await screen.findByRole('heading', { name: 'Cards overflow', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Answers (2)' })).toBeInTheDocument();
    const answer = screen.getByText('flex-wrap: wrap').closest('li');
    expect(within(answer).getByText('Thanks!')).toBeInTheDocument();

    fireEvent.click(within(answer).getAllByRole('button', { name: 'Accept as the answer' })[0]);
    expect(await screen.findByText(/Accepted answer/)).toBeInTheDocument();
    expect(screen.getByText('Solved')).toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith('/answer')).body).toEqual({ commentId: 11 });
  });

  const comment = (id, writer) => ({
    id,
    postId: 5,
    parentId: null,
    body: `Comment ${id}`,
    accepted: false,
    author: writer,
    attachments: [],
    createdAt: new Date().toISOString(),
    editedAt: null,
  });

  it('a notification about the open post shows the new comment and keeps the draft', async () => {
    const comments = [comment(11, author(3, 'Mariam'))];
    serve([[(u) => u.endsWith('/community/posts/5'), () => json(200, { post: post(5), comments: [...comments] })]], {
      id: 9,
      name: 'Sara',
      role: 'student',
    });
    renderAt('/community/5', '/community/5#comment-12');
    await screen.findByText('Comment 11');
    const box = screen.getByLabelText('Write a comment…');
    fireEvent.change(box, { target: { value: 'Half a comment' } });

    const seen = vi.fn();
    Element.prototype.scrollIntoView = seen;
    comments.push(comment(12, author(7, 'Omar')));
    fireEvent.click(screen.getByRole('link', { name: 'news' }));
    expect(screen.getByText('Comment 11')).toBeInTheDocument(); // no loading screen in between
    expect(await screen.findByText('Comment 12')).toBeInTheDocument();
    expect(screen.getByLabelText('Write a comment…')).toBe(box);
    expect(box).toHaveValue('Half a comment');
    await waitFor(() => expect(seen).toHaveBeenCalled());
    delete Element.prototype.scrollIntoView;
  });

  it('a member reports a post and a comment, but not their own', async () => {
    serve(
      [
        [
          (u) => u.endsWith('/community/posts/5'),
          () =>
            json(200, { post: post(5), comments: [comment(11, author(3, 'Mariam')), comment(12, author(9, 'Sara'))] }),
        ],
        [(u, m) => u.endsWith('/report') && m === 'POST', () => json(201, { ok: true })],
      ],
      { id: 9, name: 'Sara', role: 'student' }
    );
    renderAt('/community/5');
    await screen.findByText('Comment 11');
    expect(screen.getAllByRole('button', { name: 'Report' })).toHaveLength(2); // the post and Mariam's comment
    const theirs = screen.getByText('Comment 11').closest('li');
    fireEvent.click(within(theirs).getByRole('button', { name: 'Report' }));
    fireEvent.change(within(theirs).getByLabelText('What is wrong?'), { target: { value: 'rude' } });
    fireEvent.click(within(theirs).getByRole('button', { name: 'Send the report' }));
    expect(await within(theirs).findByText('Your report reached the supervisor. Thank you.')).toBeInTheDocument();
    const report = calls.find((c) => c.url.endsWith('/community/comments/11/report'));
    expect(report.body).toEqual({ reason: 'rude', note: '' });
  });
});
