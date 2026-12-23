// The home page: what the platform does, shown with parts of its own pages.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import { AuthProvider } from '../auth/AuthContext.jsx';
import Home from '../pages/Home.jsx';
import Verify from '../pages/Verify.jsx';

const reply = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
const text = (en) => ({ ar: en, en });
const TRACKS = [
  ['frontend', 'Front-end development', '#1D5E50'],
  ['uiux', 'UI/UX design', '#8A4A8F'],
  ['backend', 'Back-end development', '#2F5D8C'],
  ['data', 'Data analysis', '#93650F'],
].map(([id, name, color]) => ({
  id,
  color,
  name: text(name),
  short: text(id),
  description: text(`About ${name}`),
  tools: ['Tool'],
}));
const post = (id, fields = {}) => ({
  id,
  kind: 'project',
  title: `Project ${id}`,
  body: 'Built with **care**',
  tags: [],
  author: { id: 5, name: 'Mona', role: 'student', track: 'frontend', level: 'beginner' },
  attachments: [],
  likeCount: 4,
  commentCount: 2,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...fields,
});

describe('Home page', () => {
  let posts;
  beforeEach(() => {
    posts = [];
    localStorage.clear();
    localStorage.setItem('masar.lang', 'en');
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const path = String(url).split('/api')[1];
      if (path === '/tracks') return reply({ tracks: TRACKS });
      if (path.startsWith('/community/posts')) return reply({ posts, total: posts.length, page: 1, pages: 1 });
      if (path.startsWith('/certificates/')) return reply({ error: { code: 'UNKNOWN_CERTIFICATE' } }, 404);
      return reply({ error: { code: 'NOT_FOUND' } }, 404);
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const show = (path = '/') =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <LanguageProvider>
          <AuthProvider>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/verify/:code?" element={<Verify />} />
            </Routes>
          </AuthProvider>
        </LanguageProvider>
      </MemoryRouter>
    );

  it('walks through the journey with parts of the real pages', async () => {
    show();
    const tour = (await screen.findByText('From the first question to the certificate')).closest('section');
    const stops = within(tour)
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent);
    expect(stops).toEqual([
      'Track questions',
      'Level test',
      'Development plan',
      'JavaScript basics',
      'Hands-on tasks',
      'Certificate',
    ]);
    expect(within(tour).getByLabelText('Front-end development 67%')).toBeTruthy();
    expect(within(tour).getByLabelText('Score 84 out of 100')).toBeTruthy();
    expect(within(tour).getByText('SKM-7K4Q-M2XD')).toBeTruthy();
    expect(within(tour).getByRole('link', { name: 'Open the check page' }).getAttribute('href')).toBe(
      '/verify/SKM-7K4Q-M2XD'
    );
    expect(screen.getByText('Four tracks')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Get started' })).toHaveLength(2);
  });

  it('lets a visitor answer the question of a plan step', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: /answer the check question/i }));
    fireEvent.click(screen.getByLabelText(/Saves the page/));
    fireEvent.click(screen.getByRole('button', { name: 'Check my answer' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/each time the button is clicked/));
    fireEvent.click(screen.getByRole('button', { name: 'Check my answer' }));
    expect(await screen.findByText(/without brackets/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the three newest projects of the community, with a picture or their text', async () => {
    posts = [
      post(4, { attachments: [{ id: 70, kind: 'image', name: 'a.webp', width: 1200, height: 750 }] }),
      post(3),
      post(2),
      post(1),
    ];
    show();
    const link = await screen.findByRole('link', { name: 'Project 4' });
    expect(link.getAttribute('href')).toBe('/community/4');
    expect(link.closest('li').querySelector('img').getAttribute('src')).toContain('/community/files/70');
    expect(screen.getByRole('link', { name: 'Project 3' }).closest('li').textContent).toContain('Built with care');
    expect(screen.queryByRole('link', { name: 'Project 1' })).toBeNull();
  });

  it('says so when nobody has shared a project yet', async () => {
    show();
    expect(await screen.findByText(/No projects have been shared yet/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the community' }).getAttribute('href')).toBe('/community');
  });

  it('explains the number of the example to whoever checks it', async () => {
    show('/verify/skm7k4qm2xd');
    expect(await screen.findByText('This is the example certificate')).toBeTruthy();
    cleanup();
    show('/verify/SKM-AAAA-BBBB');
    expect(await screen.findByText('No certificate has this number')).toBeTruthy();
  });
});
