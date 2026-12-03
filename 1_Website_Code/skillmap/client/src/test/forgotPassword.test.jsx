import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import { AuthProvider } from '../auth/AuthContext.jsx';
import { ForgotPassword, Login } from '../pages/Auth.jsx';

function renderAt(path) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <LanguageProvider>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
          </Routes>
        </AuthProvider>
      </LanguageProvider>
    </MemoryRouter>
  );
}
const reply = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

describe('Forgot password', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('masar.lang', 'en');
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('is linked from the sign-in page', async () => {
    renderAt('/login');
    fireEvent.click(screen.getByRole('link', { name: 'Forgot your password?' }));
    expect(await screen.findByRole('heading', { name: 'Forgot your password' })).toBeInTheDocument();
  });

  it('checks the email before sending anything', () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    renderAt('/forgot-password');
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'not an email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send the request to the supervisor' }));
    expect(screen.getByText('Enter a valid email address.')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends the request and says what happens next', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(() => reply(202, { ok: true }));
    renderAt('/forgot-password');
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'sara@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send the request to the supervisor' }));
    expect(await screen.findByRole('status')).toHaveTextContent('the supervisor will give you a temporary password');
    const [url, options] = fetch.mock.calls[0];
    expect(url).toMatch(/\/api\/auth\/forgot-password$/);
    expect(JSON.parse(options.body)).toEqual({ email: 'sara@example.com' });
  });
});
