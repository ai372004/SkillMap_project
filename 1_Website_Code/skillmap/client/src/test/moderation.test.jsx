// The supervisor's oversight: deciding on reported questions and content, and
// checking that the AI works.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import Moderation from '../components/Moderation.jsx';
import AiPanel from '../components/AiPanel.jsx';

const text = (en) => ({ ar: en, en });
const TRACKS = [{ id: 'data', color: '#392c7d', name: text('Data'), short: text('Data') }];
const QUESTION = {
  id: 'da-1',
  track: 'data',
  difficulty: 'easy',
  q: text('What is a mean?'),
  options: ['a', 'b'].map((id) => ({ id, text: text(`Option ${id}`) })),
  answer: 'b',
  explain: text('The average.'),
};
const info = (total) => ({ page: 1, pages: 1, pageSize: 10, total });

describe('Supervisor oversight', () => {
  let calls;
  let routes;
  beforeEach(() => {
    calls = [];
    localStorage.clear();
    localStorage.setItem('masar.lang', 'en');
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const path = String(url).split('/api')[1].split('?')[0];
      const method = init.method || 'GET';
      calls.push({ path, method, body: init.body && JSON.parse(init.body) });
      const body = routes[`${method} ${path}`];
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body ?? {}) });
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  const show = (ui) =>
    render(
      <MemoryRouter>
        <LanguageProvider>{ui}</LanguageProvider>
      </MemoryRouter>
    );
  const sent = (method) => calls.filter((c) => c.method === method);

  it('shows a reported question with the student’s answer, and sends the decision', async () => {
    const report = { id: 5, note: 'Both are right', student: 'Sara', source: 'bank', chosen: 'a', question: QUESTION };
    routes = {
      'GET /admin/question-reports': { reports: [{ ...report, createdAt: new Date().toISOString() }], ...info(1) },
    };
    const onChange = vi.fn();
    show(<Moderation tracks={TRACKS} counts={{ questions: 1, content: 0 }} onChange={onChange} />);
    expect(await screen.findByText('Both are right')).toBeInTheDocument();
    expect(screen.getByText('Option a').closest('li')).toHaveTextContent('Student’s answer');
    expect(screen.getByText('Option b').closest('li')).toHaveClass('is-right');

    fireEvent.change(screen.getByLabelText(/Your reply to the student/), { target: { value: 'You are right' } });
    routes['GET /admin/question-reports'] = { reports: [], ...info(0) };
    fireEvent.click(screen.getByRole('button', { name: 'The report is right, leave it out' }));
    expect(await screen.findByText('No reports about questions')).toBeInTheDocument();
    expect(sent('PATCH')).toEqual([
      { path: '/admin/question-reports/5', method: 'PATCH', body: { accepted: true, reply: 'You are right' } },
    ]);
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('keeps or removes reported content', async () => {
    const item = (commentId) => ({
      postId: 9,
      commentId,
      title: 'My game',
      body: 'Buy now!',
      author: 'Omar',
      count: 2,
      reports: [
        { reason: 'spam', note: '' },
        { reason: 'other', note: 'إعلان لموقع React.' },
      ],
    });
    routes = {
      'GET /admin/question-reports': { reports: [], ...info(0) },
      'GET /admin/content-reports': { items: [item(null)], ...info(1) },
    };
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    show(<Moderation tracks={TRACKS} counts={{ questions: 0, content: 1 }} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Community content/ }));
    expect(await screen.findByText('Post by Omar')).toBeInTheDocument();
    expect(screen.getByText('إعلان لموقع React.')).toHaveAttribute('dir', 'rtl');
    routes['GET /admin/content-reports'] = { items: [item(31)], ...info(1) };
    fireEvent.click(screen.getByRole('button', { name: 'The content is fine' }));
    expect(await screen.findByText('Comment by Omar')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove the comment' }));
    await waitFor(() => expect(sent('DELETE').map((c) => c.path)).toEqual(['/community/comments/31']));
    expect(sent('POST')[0]).toMatchObject({
      path: '/admin/content-reports/keep',
      body: { postId: 9, commentId: null },
    });
  });

  it('tries the AI for real, and says why when it does not work', async () => {
    const calls30 = [
      { kind: 'chat', model: 'm', calls: 12, failed: 1, ms: 3400, cost: 0.31 },
      { kind: 'review', model: 'm', calls: 2, failed: 0, ms: 21000, cost: 0.09 },
    ];
    const ai = { enabled: true, chatsToday: 3, reviews: 2, averageScore: 70, aiTests: 1, calls: calls30 };
    routes = { 'POST /admin/ai-check': { ok: false, reason: 'credit' } };
    show(<AiPanel ai={ai} />);
    expect(screen.getByRole('row', { name: 'Code review 2 0 21 s $0.090' })).toBeInTheDocument();
    expect(screen.getByText('Last 30 days, approximate cost $0.400')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try the AI now' }));
    expect(await screen.findByText(/has no credit/)).toBeInTheDocument();

    routes['POST /admin/ai-check'] = { ok: true, ms: 6200, cost: 0.021, questions: [QUESTION] };
    fireEvent.click(screen.getByRole('button', { name: 'Try the AI now' }));
    expect(await screen.findByText('It works. It took 6.2 seconds and cost about $0.021.')).toBeInTheDocument();
    expect(screen.getByText('What is a mean?')).toBeInTheDocument();
  });
});
