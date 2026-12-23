// The review of a level test on a later visit, and "this question is wrong".
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import { AuthProvider } from '../auth/AuthContext.jsx';
import LevelResult from '../pages/LevelResult.jsx';

const text = (en) => ({ ar: en, en });
const question = (id, fields) => ({
  id,
  difficulty: 'easy',
  q: text(`Question ${id}`),
  options: ['a', 'b'].map((o) => ({ id: o, text: text(`${id} option ${o}`) })),
  chosen: 'a',
  correct: 'b',
  isCorrect: false,
  voided: false,
  explain: text('Because.'),
  ...fields,
});
const RESULT = {
  id: 44,
  track: 'data',
  level: 'intermediate',
  percent: 60,
  correctCount: 1,
  total: 2,
  weightedScore: 1,
  maxScore: 2,
  byDifficulty: {},
  retakeAt: null,
};

describe('Level test review', () => {
  let posts;
  beforeEach(() => {
    posts = [];
    localStorage.clear();
    localStorage.setItem('masar.lang', 'en');
    localStorage.setItem('masar.token', 'tok');
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const u = String(url);
      const reply = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
      if (u.endsWith('/auth/me')) return reply({ user: { id: 1, name: 'Sara', role: 'student', chosenTrack: 'data' } });
      if (u.endsWith('/tracks'))
        return reply({ tracks: [{ id: 'data', color: '#392c7d', name: text('Data'), short: text('Data') }] });
      if (u.endsWith('/me/level-results/data/review?attempt=30'))
        return reply({
          result: { ...RESULT, id: 30, percent: 40, createdAt: '2026-11-02T10:00:00Z' },
          latest: false,
          review: [question('q9', { chosen: 'b', changed: true })],
          reports: { q9: { status: 'rejected', reply: 'Look at the second option' } },
        });
      if (u.endsWith('/me/level-results/data/review'))
        return reply({
          result: RESULT,
          latest: true,
          review: [question('q1'), question('q2', { voided: true }), question('q3', { chosen: 'b', isCorrect: true })],
          topics: [
            { level: 'beginner', step: 's2', title: text('SQL basics'), wrong: 1, total: 2 },
            { level: 'advanced', step: 's1', title: text('Machine learning'), wrong: 1, total: 1 },
          ],
          reports: { q2: { status: 'accepted', reply: 'Thank you' } },
        });
      if (u.endsWith('/me/question-reports')) {
        posts.push(JSON.parse(init.body));
        return reply({ report: { id: 1, questionId: 'q1', status: 'open', reply: '' } });
      }
      return reply({});
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const show = (path) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <LanguageProvider>
          <AuthProvider>
            <Routes>
              <Route path="/level-result/:track" element={<LevelResult />} />
            </Routes>
          </AuthProvider>
        </LanguageProvider>
      </MemoryRouter>
    );

  it('opens an earlier attempt for the reply to a report about it', async () => {
    show('/level-result/data?attempt=30');
    expect(await screen.findByText(/This is an earlier attempt, from/)).toBeInTheDocument();
    expect(
      screen.getByText(/the question is right\. «Look at the second option»|«Look at the second option»/)
    ).toBeInTheDocument();
    expect(screen.getByText(/This question was corrected after your attempt/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Retake the test' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Open the latest result' }));
    expect(await screen.findByText('Question q1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Retake the test' })).toBeInTheDocument();
  });

  it('shows the topics to work on, apart from the ones of a higher level', async () => {
    show('/level-result/data');
    const topics = await screen.findByRole('region', { name: 'Topics to work on' });
    expect(topics).toHaveTextContent('SQL basics');
    expect(topics).toHaveTextContent('Wrong on 1 of its 2 test questions');
    expect(topics).toHaveTextContent('You will learn these at a higher level: Machine learning.');
    expect(topics).toHaveTextContent('Your plan starts with these topics');
  });

  it('opens the answers again, takes a report and shows what became of it', async () => {
    show('/level-result/data');
    const first = (await screen.findByText('Question q1')).closest('li');
    expect(first).toHaveClass('is-wrong');
    expect(first).toHaveTextContent('q1 option b');
    const taken = screen.getByText('Question q2').closest('li');
    expect(taken).toHaveClass('is-voided');
    expect(taken).toHaveTextContent('Your supervisor agreed with your report on this question. «Thank you»');
    expect(
      screen.getByText('Your supervisor agreed with your report, so left out of the score: 1')
    ).toBeInTheDocument();

    fireEvent.click(first.querySelector('.question-report__open'));
    fireEvent.change(screen.getByLabelText('What is wrong with the question?'), { target: { value: 'Two answers' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send the report' }));
    expect(await screen.findByText(/Your report reached the supervisor; you will hear back/)).toBeInTheDocument();
    expect(posts).toEqual([{ resultId: 44, questionId: 'q1', note: 'Two answers' }]);
  });
});
