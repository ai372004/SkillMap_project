import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import { AuthProvider } from '../auth/AuthContext.jsx';
import ProtectedRoute from '../auth/ProtectedRoute.jsx';
import { ThemeProvider } from '../theme/ThemeContext.jsx';
import Layout from '../components/Layout.jsx';

function Back() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(-1)}>
      Back
    </button>
  );
}

describe('Top bar while a saved session is checked', () => {
  let resolveMe;
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('masar.lang', 'en');
    localStorage.setItem('masar.token', 'saved-token');
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).endsWith('/auth/me'))
        return new Promise((resolve) => {
          resolveMe = () =>
            resolve({
              ok: true,
              status: 200,
              json: () => Promise.resolve({ user: { id: 'u1', name: 'Sara', role: 'student' } }),
            });
        });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ unseenReviews: 0, badges: [] }) });
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('never shows "Log in" to a student who is already signed in', async () => {
    render(
      <MemoryRouter>
        <LanguageProvider>
          <ThemeProvider>
            <AuthProvider>
              <Routes>
                <Route element={<Layout />}>
                  <Route index element={<p>Home</p>} />
                </Route>
              </Routes>
            </AuthProvider>
          </ThemeProvider>
        </LanguageProvider>
      </MemoryRouter>
    );
    expect(screen.queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'My journey' })).not.toBeInTheDocument();
    resolveMe();
    expect(await screen.findByRole('link', { name: 'My journey' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
  });
});

describe('Signed in', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('masar.lang', 'en');
    localStorage.setItem('masar.token', 'saved-token');
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const me = String(url).endsWith('/auth/me');
      const body = me ? { user: { id: 'u1', name: 'Sara', role: 'student' } } : { unseenReviews: 0, badges: [] };
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const show = (path, pages) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <LanguageProvider>
          <ThemeProvider>
            <AuthProvider>
              <Routes>
                <Route element={<Layout />}>
                  {pages.map(([route, element]) => (
                    <Route key={route} path={route} element={element} />
                  ))}
                </Route>
              </Routes>
            </AuthProvider>
          </ThemeProvider>
        </LanguageProvider>
      </MemoryRouter>
    );

  describe('when the saved session cannot be checked', () => {
    let answers;
    const refused = { status: 401, body: { error: { code: 'INVALID_TOKEN' } } };
    beforeEach(() => {
      const normal = globalThis.fetch;
      globalThis.fetch = vi.fn((url, init) => {
        const next = String(url).endsWith('/auth/me') ? answers.shift() : 'normal';
        if (next === 'lost') return Promise.reject(new TypeError('Failed to fetch'));
        if (next === refused)
          return Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve(refused.body) });
        return normal(url, init);
      });
    });
    const showPlan = () =>
      show('/plan', [
        ['/plan', <ProtectedRoute>{<p>The plan</p>}</ProtectedRoute>],
        ['/login', <h1>Log in page</h1>],
      ]);

    it('keeps the student signed in and tries again', async () => {
      answers = ['lost', 'lost', 'normal'];
      showPlan();
      expect(await screen.findByRole('alert')).toHaveTextContent('Can’t reach the server');
      expect(screen.queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      fireEvent(window, new Event('online')); // the connection is back
      expect(await screen.findByText('The plan')).toBeInTheDocument();
      expect(localStorage.getItem('masar.token')).toBe('saved-token');
    });

    it('asks for the password only when the session has expired', async () => {
      answers = [refused];
      showPlan();
      expect(await screen.findByRole('heading', { name: 'Log in page' })).toBeInTheDocument();
      expect(localStorage.getItem('masar.token')).toBeNull();
    });
  });

  it('has the assistant on every page except during a test', async () => {
    show('/level-test/data', [
      ['/level-test/:track', <Link to="/plan">Leave the test</Link>],
      ['/plan', <p>Plan</p>],
    ]);
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'AI assistant' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Leave the test' }));
    expect(await screen.findByRole('button', { name: 'AI assistant' })).toBeInTheDocument();
  });

  it('skips to the content of the page without leaving its address', async () => {
    show('/plan', [['/plan', <p>Plan page</p>]]);
    const skip = await screen.findByRole('link', { name: 'Skip to content' });
    expect(fireEvent.click(skip)).toBe(false); // the browser doesn't follow it
    expect(screen.getByRole('main')).toHaveFocus();
    expect(screen.getByText('Plan page')).toBeInTheDocument();
  });

  it('leads to the home page after logging out of a page for members', async () => {
    show('/plan', [
      ['/', <p>Home page</p>],
      ['/login', <p>Login page</p>],
      [
        '/plan',
        <ProtectedRoute>
          <p>My plan page</p>
        </ProtectedRoute>,
      ],
    ]);
    expect(await screen.findByText('My plan page')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
    expect(await screen.findByText('Home page')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Log in' })).toBeInTheDocument();
    expect(localStorage.getItem('masar.token')).toBeNull();
  });

  it('closes the menu and the notifications on another page, and leaves them closed on the way back', async () => {
    show('/dashboard', [
      ['/dashboard', <p>My journey page</p>],
      ['/plan', <Back />],
    ]);
    const bell = await screen.findByRole('button', { name: 'Notifications' });
    const menu = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(bell);
    fireEvent.click(menu);
    expect(bell).toHaveAttribute('aria-expanded', 'true');
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('link', { name: 'Plan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
    expect(await screen.findByText('My journey page')).toBeInTheDocument();
    expect(bell).toHaveAttribute('aria-expanded', 'false');
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });
});
