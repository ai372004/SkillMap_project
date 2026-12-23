// "Explain your code": the student answers three questions about their own
// code, and the supervisor reads the answers and the score.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import CodeExplain, { ExplainResult } from '../components/CodeExplain.jsx';

const json = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
const question = (n) => ({
  file: 'app.js',
  line: n * 10,
  code: `const a${n} = 1;\nrun(a${n});`,
  question: `Why \`a${n}\`?`,
  answer: '',
  result: null,
  comment: '',
});
const ASKED = {
  id: 5,
  attempt: 1,
  askedAt: '2026-12-20T10:00:00Z',
  answeredAt: null,
  score: null,
  summary: '',
  questions: [1, 2, 3].map(question),
};
const MARKED = {
  ...ASKED,
  answeredAt: '2026-12-20T10:04:00Z',
  score: 50,
  summary: 'Go over the last part.',
  questions: ASKED.questions.map((q, i) => ({
    ...q,
    answer: ['It counts', 'It runs', ''][i],
    result: ['clear', 'partly', 'missing'][i],
    comment: `Comment ${i + 1}`,
  })),
};
const SUBMISSION = { id: 31, files: [{ name: 'app.js', size: 400 }], explanation: null };

describe('Explain your code', () => {
  let sent;
  let answer; // what the server says to the next request
  beforeEach(() => {
    sent = [];
    localStorage.clear();
    localStorage.setItem('masar.lang', 'en');
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      sent.push({ path: String(url).split('/api')[1], body: init.body && JSON.parse(init.body) });
      return answer();
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function Page({ start = SUBMISSION }) {
    const [submission, setSubmission] = useState(start);
    return (
      <LanguageProvider>
        <CodeExplain submission={submission} onChange={setSubmission} />
      </LanguageProvider>
    );
  }

  it('asks, keeps what is written, sends the answers and shows the score', async () => {
    answer = () => json(200, { submission: { ...SUBMISSION, explanation: ASKED } });
    const { unmount } = render(<Page />);
    fireEvent.click(screen.getByRole('button', { name: 'Start the questions' }));
    const boxes = await screen.findAllByRole('textbox');
    expect(boxes).toHaveLength(3);
    expect(sent).toEqual([{ path: '/submissions/31/explain', body: { lang: 'en' } }]);
    expect(screen.getByText('a2', { selector: 'code' })).toBeInTheDocument();
    expect(screen.getByText('21')).toBeInTheDocument(); // the lines keep their numbers in the file

    // All three are needed, and what is written is there after coming back.
    fireEvent.change(boxes[0], { target: { value: 'It counts' } });
    fireEvent.change(boxes[1], { target: { value: 'It runs' } });
    expect(screen.getByRole('button', { name: 'Send the answers' })).toBeDisabled();
    unmount();
    render(<Page start={{ ...SUBMISSION, explanation: ASKED }} />);
    expect(screen.getByLabelText('Your answer to question 2')).toHaveValue('It runs');
    fireEvent.change(screen.getByLabelText('Your answer to question 3'), { target: { value: 'I don’t know' } });

    answer = () => json(502, { error: { code: 'AI_ERROR' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send the answers' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByLabelText('Your answer to question 1')).toHaveValue('It counts');

    answer = () => json(200, { submission: { ...SUBMISSION, explanation: MARKED } });
    fireEvent.click(screen.getByRole('button', { name: 'Send the answers' }));
    expect(await screen.findByRole('img', { name: 'Understanding score 50 out of 100' })).toBeInTheDocument();
    expect(sent.at(-1)).toEqual({
      path: '/submissions/31/explain/answers',
      body: { explanationId: 5, answers: ['It counts', 'It runs', 'I don’t know'] },
    });
    expect(screen.getByText('Partial understanding of the code')).toBeInTheDocument();
    expect(screen.getByText('Comment 3')).toBeInTheDocument();
    expect(localStorage.getItem('masar.explain.5')).toBeNull();
    expect(screen.queryByText(/Attempt/)).not.toBeInTheDocument();

    // Another set takes the place of this one.
    const next = { ...ASKED, id: 6, attempt: 2 };
    answer = () => json(200, { submission: { ...SUBMISSION, explanation: next } });
    fireEvent.click(screen.getByRole('button', { name: 'New questions' }));
    await waitFor(() => expect(screen.getByLabelText('Your answer to question 1')).toHaveValue(''));
  });

  it('says why there are no questions', async () => {
    answer = () => json(429, { error: { code: 'AI_LIMIT' } });
    render(<Page />);
    fireEvent.click(screen.getByRole('button', { name: 'Start the questions' }));
    expect(await screen.findByText('You reached today’s limit. Try again tomorrow.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start the questions' })).toBeEnabled();
  });

  it('shows the supervisor the answers, the attempt and the time taken', () => {
    render(
      <LanguageProvider>
        <ExplainResult explanation={{ ...MARKED, attempt: 2 }} forSupervisor />
      </LanguageProvider>
    );
    expect(screen.getByText('Attempt 2')).toBeInTheDocument();
    expect(screen.getByText('Time to answer: 4 minutes')).toBeInTheDocument();
    const [first, , third] = screen.getAllByRole('listitem');
    expect(within(first).getByText('Clear')).toBeInTheDocument();
    expect(within(first).getByText('It counts')).toBeInTheDocument();
    expect(within(third).getByText('No answer')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
