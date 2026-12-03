import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import ContentEditor from '../components/ContentEditor.jsx';

const track = { id: 'frontend', color: '#1D5E50', name: { ar: 'واجهات', en: 'Front-end' } };
const q = (id, difficulty) => ({
  id,
  difficulty,
  q: { ar: `سؤال ${id}`, en: `Question ${id}` },
  options: ['a', 'b', 'c', 'd'].map((k) => ({ id: k, text: { ar: k, en: k } })),
  answer: 'a',
  explain: { ar: 'شرح', en: 'Because' },
});
const editor = {
  track,
  levelTest: [q('fe1', 'easy'), q('fe2', 'easy'), q('fe3', 'hard')],
  tasks: [],
  plans: {},
  resources: [],
  answeredQuestions: ['fe1'],
  submissionsByTask: {},
  resourceTypes: ['docs'],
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
});
