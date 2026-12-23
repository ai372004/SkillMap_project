import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import ContentEditor from '../components/ContentEditor.jsx';

const track = { id: 'frontend', color: '#1D5E50', name: { ar: 'واجهات', en: 'Front-end' } };
const q = (id, difficulty) => ({
  id,
  difficulty,
  q: { ar: `سؤال ${id}`, en: `Question ${id}` },
  topic: null,
  options: ['a', 'b', 'c', 'd'].map((k) => ({ id: k, text: { ar: k, en: k } })),
  answer: 'a',
  explain: { ar: 'شرح', en: 'Because' },
});
const step = (id, en, fields) => ({
  id,
  title: { ar: en, en },
  details: { ar: 'تفاصيل', en: 'Details' },
  hours: 6,
  lessons: [{ title: 'MDN', url: 'https://developer.mozilla.org/', lang: 'en', type: 'docs' }],
  check: { q: { ar: 'سؤال', en: 'Check?' }, options: q('x').options, answer: 'c', explain: { ar: 'شرح', en: 'Why' } },
  ...fields,
});
const plan = (steps) => ({ title: { ar: 'خطة', en: 'Plan' }, summary: { ar: 'ملخص', en: 'Summary' }, steps });
const editor = {
  track,
  levelTest: [q('fe1', 'easy'), q('fe2', 'easy'), q('fe3', 'hard')],
  tasks: [],
  plans: {
    beginner: plan([step('s1', 'Semantic HTML'), step('s2', 'CSS', { check: null, lessons: [] })]),
    intermediate: plan([step('s1', 'Forms')]),
    advanced: plan([step('s1', 'React')]),
  },
  resources: [],
  answeredQuestions: ['fe1'],
  submissionsByTask: {},
  resourceTypes: ['docs', 'video'],
};
const reply = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

describe('Content editor', () => {
  beforeEach(() => {
    localStorage.setItem('masar.lang', 'en');
    localStorage.setItem('masar.token', 'tok');
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('lists the questions, counts each difficulty and keeps answered ones from being deleted', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => reply(200, editor));
    render(
      <LanguageProvider>
        <ContentEditor tracks={[track]} />
      </LanguageProvider>
    );
    expect(await screen.findByText('Question fe1')).toBeInTheDocument();
    expect(screen.getByText(/Easy:/).textContent).toBe('Easy: 2');
    const answered = screen.getByText('Question fe1').closest('li');
    expect(within(answered).getByText('Answered by students')).toBeInTheDocument();
    expect(within(answered).getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(
      within(screen.getByText('Question fe2').closest('li')).getByRole('button', { name: 'Delete' })
    ).toBeEnabled();
  });

  it('marks the fields the server refused', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => reply(200, editor))
      .mockImplementationOnce(() =>
        reply(400, { error: { code: 'VALIDATION', message: 'x', details: { fields: ['q.en'] } } })
      );
    render(
      <LanguageProvider>
        <ContentEditor tracks={[track]} />
      </LanguageProvider>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add a question' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    const [url, options] = fetch.mock.calls[1];
    expect(url).toMatch(/\/api\/admin\/content\/frontend\/questions$/);
    expect(options.method).toBe('POST');
    const questionFields = screen.getByText('Question', { selector: 'legend' }).closest('fieldset');
    expect(within(questionFields).getAllByRole('textbox')[1]).toHaveAttribute('aria-invalid', 'true');
  });

  const open = async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(() => reply(200, structuredClone(editor)));
    render(
      <LanguageProvider>
        <ContentEditor tracks={[track]} />
      </LanguageProvider>
    );
    await screen.findByText('Question fe1');
    return () => {
      const [url, { method, body }] = fetch.mock.calls.at(-1);
      return [method, String(url).replace(/^.*\/api/, ''), JSON.parse(body)];
    };
  };

  it('files a question under the plan step that explains it', async () => {
    const lastCall = await open();
    fireEvent.click(within(screen.getByText('Question fe2').closest('li')).getByRole('button', { name: 'Edit' }));
    const topic = screen.getByLabelText(/^Topic/);
    expect(topic).toHaveValue('');
    fireEvent.change(topic, { target: { value: 'intermediate:s1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Question fe1')).toBeInTheDocument();
    const [method, path, body] = lastCall();
    expect([method, path]).toEqual(['PUT', '/admin/content/frontend/questions/fe2']);
    expect(body.topic).toEqual({ level: 'intermediate', step: 's1' });
  });

  it('edits the time, the lessons and the check question of a plan step', async () => {
    const lastCall = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Plan steps' }));
    expect(within(screen.getByText('CSS').closest('li')).getByText('No check question')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Edit: Semantic HTML/ }));
    fireEvent.change(screen.getByLabelText('Time needed, in hours'), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add a lesson' }));
    const row = screen.getAllByRole('row').at(-1);
    fireEvent.change(within(row).getByLabelText('Title'), { target: { value: 'A short video' } });
    fireEvent.change(within(row).getByLabelText('Link'), { target: { value: 'https://example.com/v' } });
    fireEvent.change(within(row).getByLabelText('Type'), { target: { value: 'video' } });
    fireEvent.click(screen.getAllByRole('radio')[1]); // B is now the right answer
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('CSS')).toBeInTheDocument();
    const [method, path, body] = lastCall();
    expect([method, path]).toEqual(['PUT', '/admin/content/frontend/plans/beginner/steps/s1']);
    expect(body).toMatchObject({ hours: '9', check: { answer: 'b' } });
    expect(body.lessons).toEqual([
      step('s1').lessons[0],
      { title: 'A short video', url: 'https://example.com/v', lang: 'en', type: 'video' },
    ]);

    // A step can do without a check question, and one can be added to a step that has none.
    fireEvent.click(screen.getByRole('button', { name: /Edit: Forms/ }));
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.queryByText('Question', { selector: 'legend' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('CSS');
    expect(lastCall()[2].check).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Edit: CSS/ }));
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByText('Question', { selector: 'legend' })).toBeInTheDocument();
  });
});
