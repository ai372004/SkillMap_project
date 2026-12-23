import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import { AuthProvider, useAuth } from '../auth/AuthContext.jsx';
import Plan from '../pages/Plan.jsx';

const text = (en) => ({ ar: en, en });
const step = (level, id, en, fields) => ({
  id,
  level,
  title: text(en),
  details: text(`About ${en}`),
  hours: 4,
  test: null,
  lessons: [{ title: `${en} lesson`, url: `https://example.com/${level}/${id}`, lang: 'en', type: 'article' }],
  check: { q: text(`Which one is ${en}?`), options: ['a', 'b'].map((o) => ({ id: o, text: text(`${id} ${o}`) })) },
  ...fields,
});
const PLAN = {
  track: { id: 'frontend', color: '#1d5fd6', short: text('Front-end') },
  level: 'intermediate',
  plan: {
    title: text('Second plan'),
    summary: text('Interactive pages'),
    steps: [
      step('intermediate', 's2', 'JavaScript', { test: { wrong: 2, total: 3 } }),
      step('intermediate', 's1', 'Forms', { test: { wrong: 0, total: 1 } }),
    ],
  },
  review: [step('beginner', 's1', 'Semantic HTML', { test: { wrong: 1, total: 2 } })],
  done: ['s1'],
  reviewDone: [],
  tasks: [],
  resources: [],
};

const json = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

function WhenSignedIn({ children }) {
  const { user } = useAuth();
  return user ? children : null;
}

function renderPlan() {
  render(
    <MemoryRouter initialEntries={['/plan']}>
      <LanguageProvider>
        <AuthProvider>
          <WhenSignedIn>
            <Plan />
          </WhenSignedIn>
        </AuthProvider>
      </LanguageProvider>
    </MemoryRouter>
  );
}

describe('Plan', () => {
  let planReply;
  let puts;
  let answerStep;
  beforeEach(() => {
    planReply = PLAN;
    puts = [];
    // The server's side: "b" is the right answer to every check question.
    answerStep = ({ done, answer, level }) => {
      if (done && answer !== 'b') {
        return json(200, { correct: false, check: PLAN.plan.steps[0].check, done: ['s1'], reviewDone: [] });
      }
      const own = level === 'intermediate';
      return json(200, {
        correct: true,
        explain: text('Because b.'),
        done: own ? (done ? ['s1', 's2'] : []) : ['s1'],
        reviewDone: own ? [] : ['beginner:s1'],
      });
    };
    localStorage.clear();
    localStorage.setItem('masar.lang', 'en');
    localStorage.setItem('masar.token', 'test-token');
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      const u = String(url);
      if (u.endsWith('/auth/me')) return json(200, { user: { id: 'u1', role: 'student', chosenTrack: 'frontend' } });
      if (u.endsWith('/me/plan')) return json(200, structuredClone(planReply));
      if (u.includes('/me/plan/steps/') && init?.method === 'PUT') {
        const body = JSON.parse(init.body);
        puts.push([u.split('/').pop(), body]);
        return answerStep(body);
      }
      return json(200, {});
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const item = (title) => screen.getByRole('heading', { name: title, level: 3 }).closest('li');
  const answerWith = (title, option) => {
    fireEvent.click(within(item(title)).getByRole('radio', { name: option }));
    fireEvent.click(within(item(title)).getByRole('button', { name: 'Check my answer' }));
  };

  it('shows each step with its time, lessons and how its questions went in the test', async () => {
    renderPlan();
    expect(await screen.findByText('1 of 2 steps done')).toBeInTheDocument();
    expect(screen.getByText('About 4 hours left')).toBeInTheDocument();
    expect(screen.getByText(/we start with what you got wrong/)).toBeInTheDocument();

    const weak = within(item('JavaScript'));
    expect(weak.getByText('Wrong on 2 of its 3 test questions')).toBeInTheDocument();
    expect(weak.getByRole('link', { name: 'JavaScript lesson' })).toHaveAttribute(
      'href',
      'https://example.com/intermediate/s2'
    );
    expect(weak.getByText('Article, English')).toBeInTheDocument();
    expect(within(item('Forms')).getByText('Right on its test questions')).toBeInTheDocument();

    // The topic from the level below is offered before the plan, apart from its progress.
    const review = within(screen.getByRole('region', { name: 'Review these first' }));
    expect(review.getByRole('heading', { name: 'Semantic HTML' })).toBeInTheDocument();
    expect(review.getByText('Beginner')).toBeInTheDocument();
  });

  it('finishes a step with the right answer to its check question', async () => {
    renderPlan();
    await screen.findByText('1 of 2 steps done');
    fireEvent.click(screen.getByRole('button', { name: /Answer the check question: JavaScript/ }));
    expect(screen.getByRole('button', { name: 'Check my answer' })).toBeDisabled();

    answerWith('JavaScript', 's2 a');
    expect(await screen.findByRole('alert')).toHaveTextContent('That isn’t the right answer');
    expect(screen.getByText('1 of 2 steps done')).toBeInTheDocument();

    answerWith('JavaScript', 's2 b');
    expect(await screen.findByText('2 of 2 steps done')).toBeInTheDocument();
    expect(within(item('JavaScript')).getByText('Because b.', { exact: false })).toHaveFocus();
    expect(screen.queryByText(/hours left/)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'You finished every step of the plan' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Retake the level test' })).toHaveAttribute('href', '/level-test/frontend');
    expect(puts).toEqual([
      ['s2', { done: true, answer: 'a', level: 'intermediate' }],
      ['s2', { done: true, answer: 'b', level: 'intermediate' }],
    ]);
  });

  it('keeps a review step under its own level, outside the plan’s progress', async () => {
    renderPlan();
    await screen.findByText('1 of 2 steps done');
    fireEvent.click(screen.getByRole('button', { name: /Answer the check question: Semantic HTML/ }));
    answerWith('Semantic HTML', 's1 b');
    expect(await screen.findByRole('button', { name: 'Undo: Semantic HTML' })).toBeInTheDocument();
    expect(screen.getByText('1 of 2 steps done')).toBeInTheDocument();
    expect(puts).toEqual([['s1', { done: true, answer: 'b', level: 'beginner' }]]);
  });

  it('takes a finished step back, and explains when saving fails', async () => {
    renderPlan();
    await screen.findByText('1 of 2 steps done');
    const undo = () => screen.getByRole('button', { name: 'Undo: Forms' });
    const works = answerStep;
    answerStep = () => json(500, { error: { code: 'SERVER_ERROR' } });
    fireEvent.click(undo());
    expect(await within(item('Forms')).findByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 steps done')).toBeInTheDocument();

    answerStep = works;
    fireEvent.click(undo());
    expect(await screen.findByText('0 of 2 steps done')).toBeInTheDocument();
    expect(puts.at(-1)).toEqual(['s1', { done: false, level: 'intermediate' }]);
  });

  it('ticks a step that has no check question straight away', async () => {
    planReply = { ...PLAN, plan: { ...PLAN.plan, steps: PLAN.plan.steps.map((s) => ({ ...s, check: null })) } };
    answerStep = () => json(200, { correct: true, explain: null, done: ['s1', 's2'], reviewDone: [] });
    renderPlan();
    fireEvent.click(await screen.findByRole('button', { name: 'I finished this step: JavaScript' }));
    expect(await screen.findByText('2 of 2 steps done')).toBeInTheDocument();
  });

  it('points to the level test when the student has not taken it yet', async () => {
    planReply = { needs: 'level', track: { id: 'frontend' } };
    renderPlan();
    expect(await screen.findByText('Test your level first so we can prepare your plan.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start the level test' })).toHaveAttribute('href', '/level-test/frontend');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
