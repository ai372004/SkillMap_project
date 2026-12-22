import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import { AuthProvider } from '../auth/AuthContext.jsx';
import { ThemeProvider } from '../theme/ThemeContext.jsx';
import Layout from '../components/Layout.jsx';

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

describe('The assistant and the tests', () => {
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

  it('is on every page except during a test', async () => {
    render(
      <MemoryRouter initialEntries={['/level-test/data']}>
        <LanguageProvider>
          <ThemeProvider>
            <AuthProvider>
              <Routes>
                <Route element={<Layout />}>
                  <Route path="/level-test/:track" element={<Link to="/plan">Leave the test</Link>} />
                  <Route path="/plan" element={<p>Plan</p>} />
                </Route>
              </Routes>
            </AuthProvider>
          </ThemeProvider>
        </LanguageProvider>
      </MemoryRouter>
    );
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'AI assistant' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Leave the test' }));
    expect(await screen.findByRole('button', { name: 'AI assistant' })).toBeInTheDocument();
  });
});
