// Sending code with a task: the files go with the submission and the AI's
// review appears under the task.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router-dom';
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
  let task;
  let saved; // what the server answers when the task is sent
  let ai; // whether the server has the AI
  beforeEach(() => {
    sent = [];
    task = TASK;
    ai = true;
    saved = {
      id: 31,
      taskId: 'fe-t1',
      link: '',
      notes: '',
      status: 'pending',
      codeSource: 'upload',
      files: [{ name: 'index.html', size: 40 }],
      review: null,
    };
    localStorage.clear();
    localStorage.setItem('masar.lang', 'en');
    localStorage.setItem('masar.token', 'token');
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const u = String(url);
      if (init.body) sent.push({ url: u, body: JSON.parse(init.body) });
      if (u.endsWith('/auth/me'))
        return json(200, { user: { id: 7, name: 'Omar', role: 'student', chosenTrack: 'frontend' } });
      if (u.endsWith('/tracks/frontend/tasks'))
        return json(200, { track: { id: 'frontend', color: '#1d5fd6', short: text('Front-end') }, tasks: [task], ai });
      if (u.endsWith('/me/progress')) return json(200, { levelResults: {} });
      if (u.endsWith('/tasks/fe-t1/submissions')) {
        return json(201, { submission: saved, ai });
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

  const show = () =>
    render(
      <MemoryRouter>
        <LanguageProvider>
          <AuthProvider>
            <WhenSignedIn>
              <Link to="#fe-t1">news</Link>
              <Tasks />
            </WhenSignedIn>
          </AuthProvider>
        </LanguageProvider>
      </MemoryRouter>
    );
  const submissions = () => sent.filter((s) => s.url.endsWith('/submissions')).map((s) => s.body);

  it('sends the files without a link, then shows the AI review', async () => {
    show();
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

  it('does not promise or ask for an AI review on a server without the AI', async () => {
    ai = false;
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Submit task' }));
    expect(document.body).toHaveTextContent('Your supervisor reviews it, writes you notes and approves it.');
    expect(document.body).not.toHaveTextContent(/\bAI\b/);
    const file = new File(['<p>hi</p>'], 'index.html', { type: 'text/html' });
    fireEvent.change(screen.getByLabelText('Choose code files'), { target: { files: [file] } });
    await screen.findByText('index.html', { selector: 'code' });
    fireEvent.click(screen.getByRole('button', { name: 'Submit task' }));
    expect(await screen.findByText('Submitted. The review will appear here.')).toBeInTheDocument();
    expect(sent.map((s) => s.url.split('/api')[1])).toEqual(['/tasks/fe-t1/submissions']);
    expect(document.body).not.toHaveTextContent(/\bAI\b/);
  });

  it('puts a file chosen again in the place of its old version, and says what it leaves out', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Submit task' }));
    const choose = (...files) =>
      fireEvent.change(screen.getByLabelText('Choose code files'), { target: { files: [...files] } });
    const file = (name, code) => new File([code], name);
    choose(file('app.js', 'let a;'), file('empty.css', ' \n'));
    expect(await screen.findByText('Can’t send empty.css: it is empty.')).toBeInTheDocument();
    choose(file('app.js', 'let a;\nlet b;'));
    expect(await screen.findByText('2 lines')).toBeInTheDocument();
    expect(screen.getAllByText('app.js', { selector: 'code' })).toHaveLength(1);
    choose(...Array.from({ length: 8 }, (_, i) => file(`part${i}.js`, 'let x;')));
    expect(await screen.findByText('You can send up to 8 code files.')).toBeInTheDocument();
    expect(screen.queryByText('part7.js', { selector: 'code' })).not.toBeInTheDocument();
  });

  it('keeps the code sent before when only the link changes, until it is removed', async () => {
    const review = { score: 82, verdict: 'pass', summary: 'Clean structure.', notes: [] };
    saved = { ...saved, link: 'https://example.com/new', review };
    task = { ...TASK, submission: { ...saved, link: 'https://example.com/old' } };
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Submit again' }));
    expect(screen.getByText(/The code you sent before stays with the task:/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Link to your work'), { target: { value: 'https://example.com/new' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit again' }));
    await waitFor(() => expect(submissions()).toEqual([{ link: 'https://example.com/new', notes: '' }]));
    expect(await screen.findByText('Submitted. The review will appear here.')).toBeInTheDocument();
    expect(sent).toHaveLength(1); // the review is still there, so none is asked for

    fireEvent.click(screen.getByRole('button', { name: 'Submit again' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove it' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit again' }));
    await waitFor(() => expect(submissions()[1]).toEqual({ link: 'https://example.com/new', notes: '', files: [] }));
  });

  it('shows the supervisor’s reply when a notification leads here, without losing what is being written', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    task = { ...TASK, submission: { ...saved, link: 'https://example.com/a' } };
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Submit again' }));
    fireEvent.change(screen.getByLabelText(/^Notes/), { target: { value: 'My new notes' } });
    task = { ...task, submission: { ...task.submission, status: 'needs_revision', feedback: 'Add a README' } };
    fireEvent.click(screen.getByRole('link', { name: 'news' }));
    expect(await screen.findByText('Add a README')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Notes/)).toHaveValue('My new notes');
    delete Element.prototype.scrollIntoView;
  });

  it('shows a reply in its own direction, whatever the language of the page', async () => {
    const feedback = 'شغل ممتاز. أصلح ملاحظة innerHTML قبل أن تضع المشروع في معرض أعمالك.';
    task = { ...TASK, submission: { ...saved, status: 'approved', feedback } };
    show();
    expect(await screen.findByText(feedback)).toHaveAttribute('dir', 'rtl');
  });

  it('leaves out what comes back about code that was replaced meanwhile', async () => {
    let answerOld;
    const answers = [
      new Promise((resolve) => (answerOld = () => resolve({ status: 409, code: 'SUBMISSION_CHANGED' }))),
      Promise.resolve({ status: 200 }),
    ];
    const base = globalThis.fetch.getMockImplementation();
    globalThis.fetch.mockImplementation(async (url, init) => {
      const normal = await base(url, init);
      if (!String(url).endsWith('/ai-review')) return normal;
      const { status, code } = await answers.shift();
      return status === 200 ? normal : json(status, { error: { code } });
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Submit task' }));
    const send = async (name, code) => {
      fireEvent.change(screen.getByLabelText('Choose code files'), { target: { files: [new File([code], 'a.js')] } });
      await screen.findByText('a.js', { selector: '.code-files code' });
      fireEvent.click(screen.getByRole('button', { name }));
    };
    await send('Submit task', 'old();');
    fireEvent.click(await screen.findByRole('button', { name: 'Submit again' }));
    await send('Submit again', 'fixed();');
    expect(await screen.findByRole('img', { name: 'Score 82 out of 100' })).toBeInTheDocument();
    answerOld();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Score 82 out of 100' })).toBeInTheDocument();
  });

  it('offers "explain your code" once there is a review, and leaves out questions about replaced code', async () => {
    const review = { score: 82, verdict: 'pass', summary: 'Clean structure.', notes: [] };
    const questions = [1, 2, 3].map((n) => ({
      file: 'a.js',
      line: n,
      code: `x(${n});`,
      question: `Why ${n}?`,
      answer: '',
    }));
    const explanation = { id: 4, attempt: 1, answeredAt: null, questions };
    task = { ...TASK, submission: { ...saved, codeVersion: 1, review, explanation: null } };
    let answerLate;
    const base = globalThis.fetch.getMockImplementation();
    globalThis.fetch.mockImplementation((url, init) => {
      if (!String(url).endsWith('/submissions/31/explain')) return base(url, init);
      const body = { submission: { ...task.submission, explanation } };
      return new Promise((resolve) => (answerLate = () => resolve(json(200, body))));
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Start the questions' }));
    // New code arrives before the questions about the old code do.
    saved = { ...saved, codeVersion: 2, review };
    fireEvent.click(screen.getByRole('button', { name: 'Submit again' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit again' }));
    expect(await screen.findByText('Submitted. The review will appear here.')).toBeInTheDocument();
    answerLate();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Why 1?')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start the questions' })).toBeInTheDocument();
  });

  it('asks for a review of a GitHub repository too', async () => {
    saved = { ...saved, link: 'https://github.com/omar/landing', codeSource: null, files: [] };
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Submit task' }));
    fireEvent.change(screen.getByLabelText('Link to your work'), { target: { value: saved.link } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit task' }));
    expect(await screen.findByRole('img', { name: 'Score 82 out of 100' })).toBeInTheDocument();
    expect(submissions()).toEqual([{ link: saved.link, notes: '' }]);
  });
});
