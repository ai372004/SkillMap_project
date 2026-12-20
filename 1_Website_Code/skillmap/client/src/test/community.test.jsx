// The community pages: the public feed, likes, and a question with its answers.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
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

function renderAt(path) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <LanguageProvider>
        <AuthProvider>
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
});
