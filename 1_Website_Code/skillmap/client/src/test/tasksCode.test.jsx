// Sending code with a task: the files go with the submission and the AI's
// review appears under the task.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import { AuthProvider, useAuth } from '../auth/AuthContext.jsx';
import Tasks from '../pages/Tasks.jsx';

const json = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
const text = (en) => ({ ar: en, en });
const TASK = {
  id: 'fe-t1',
  level: 'beginner',
  title: text('Landing page'),
  description: text('Build a landing page.'),
  deliverable: text('The code'),
  submission: null,
};

function WhenSignedIn({ children }) {
  const { user } = useAuth();
  return user ? children : null;
}

describe('Tasks with code files', () => {
  let sent;
  beforeEach(() => {
    sent = [];
    localStorage.clear();
    localStorage.setItem('masar.lang', 'en');
    localStorage.setItem('masar.token', 'token');
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const u = String(url);
      if (init.body) sent.push({ url: u, body: JSON.parse(init.body) });
      if (u.endsWith('/auth/me'))
        return json(200, { user: { id: 7, name: 'Omar', role: 'student', chosenTrack: 'frontend' } });
      if (u.endsWith('/tracks/frontend/tasks'))
        return json(200, { track: { id: 'frontend', color: '#1d5fd6', short: text('Front-end') }, tasks: [TASK] });
      if (u.endsWith('/me/progress')) return json(200, { levelResults: {} });
      if (u.endsWith('/tasks/fe-t1/submissions')) {
        return json(201, {
          submission: {
            id: 31,
            taskId: 'fe-t1',
            link: '',
            notes: '',
            status: 'pending',
            files: [{ name: 'index.html', size: 40 }],
            review: null,
          },
        });
      }
      if (u.endsWith('/submissions/31/ai-review')) {
        return json(200, {
          review: {
            score: 82,
            verdict: 'pass',
            summary: 'Clean structure.',
            notes: [{ kind: 'fix', file: 'index.html', line: 3, text: 'Add `alt` text.', fix: '<img alt="logo">' }],
          },
        });
      }
      return json(200, {});
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('sends the files without a link, then shows the AI review', async () => {
    render(
      <MemoryRouter>
        <LanguageProvider>
          <AuthProvider>
            <WhenSignedIn>
              <Tasks />
            </WhenSignedIn>
          </AuthProvider>
        </LanguageProvider>
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Submit task' }));
    const code = '<!doctype html>\n<html>\n<img src="logo.png">\n</html>';
    const file = new File([code], 'index.html', { type: 'text/html' });
    fireEvent.change(screen.getByLabelText('Choose code files'), { target: { files: [file] } });
    expect(await screen.findByText('index.html', { selector: 'code' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Submit task' }));
    expect(await screen.findByRole('img', { name: 'Score 82 out of 100' })).toBeInTheDocument();
    expect(screen.getByText('Good work, ready for your supervisor')).toBeInTheDocument();
    expect(screen.getByText('index.html:3')).toBeInTheDocument();

    await waitFor(() =>
      expect(sent.map((s) => s.url.split('/api')[1])).toEqual(['/tasks/fe-t1/submissions', '/submissions/31/ai-review'])
    );
    expect(sent[0].body).toEqual({ link: '', notes: '', files: [{ name: 'index.html', content: code }] });
    expect(sent[1].body).toEqual({ lang: 'en' });
  });
});
