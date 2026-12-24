// The AI assistant: its answer appears while it is written, and it says so
// when the AI is switched off.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import { AuthProvider, useAuth } from '../auth/AuthContext.jsx';
import Assistant from '../components/Assistant.jsx';
import { forRequest } from '../chatHistory.js';

const json = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

// A server-sent-events answer that arrives in several pieces.
function streamOf(events) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const e of events) controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
        controller.close();
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
  );
}

function WhenSignedIn({ children }) {
  const { user } = useAuth();
  return user ? children : null;
}

function renderAssistant() {
  render(
    <MemoryRouter initialEntries={['/plan']}>
      <LanguageProvider>
        <AuthProvider>
          <WhenSignedIn>
            <Assistant />
          </WhenSignedIn>
        </AuthProvider>
      </LanguageProvider>
    </MemoryRouter>
  );
}

describe('AI assistant', () => {
  let chatBody;
  let cut;
  beforeEach(() => {
    chatBody = null;
    cut = false;
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('masar.lang', 'en');
    localStorage.setItem('masar.token', 'token');
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function serve(enabled) {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const u = String(url);
      if (u.endsWith('/auth/me')) return json(200, { user: { id: 7, name: 'Omar Khaled', role: 'student' } });
      if (u.endsWith('/ai/status')) return json(200, { enabled, chat: { used: 0, limit: 40 } });
      if (u.endsWith('/ai/chat')) {
        chatBody = JSON.parse(init.body);
        return Promise.resolve(
          streamOf([
            { type: 'start', used: 1, limit: 40 },
            { type: 'text', text: 'Start with **Flexbox**:\n\n' },
            { type: 'text', text: '```css\n.row { display: flex; }\n```' },
            { type: 'done', cut },
          ])
        );
      }
      return json(200, {});
    });
  }

  it('streams the answer, with the page and language sent along', async () => {
    serve(true);
    renderAssistant();
    fireEvent.click(await screen.findByRole('button', { name: 'AI assistant' }));
    const box = await screen.findByLabelText('Type your question…');
    expect(
      await screen.findByText(
        'Hi Omar! Ask me anything about your track: an idea you don’t get, a step in your plan, or a problem in a task.'
      )
    ).toBeInTheDocument();

    fireEvent.change(box, { target: { value: 'What next?' } });
    fireEvent.keyDown(box, { key: 'Enter' });

    expect(await screen.findByText('Flexbox')).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('.md__code code').textContent).toBe('.row { display: flex; }'));
    expect(chatBody).toEqual({ messages: [{ role: 'user', content: 'What next?' }], lang: 'en', page: '/plan' });
    expect(screen.getByText(/1 of 40 messages today/)).toBeInTheDocument();
    // The conversation is kept for this tab.
    expect(JSON.parse(sessionStorage.getItem('skillmap.assistant.7'))).toHaveLength(2);
  });

  it('offers to go on when an answer reached the size limit', async () => {
    cut = true;
    serve(true);
    renderAssistant();
    fireEvent.click(await screen.findByRole('button', { name: 'AI assistant' }));
    const box = await screen.findByLabelText('Type your question…');
    await waitFor(() => expect(box).toBeEnabled());
    fireEvent.change(box, { target: { value: 'A full page, please' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    cut = false;
    fireEvent.click(await screen.findByRole('button', { name: 'Continue the answer' }));
    await waitFor(() => expect(chatBody.messages.at(-1).content).toBe('Continue the answer'));
    expect(chatBody.messages).toHaveLength(3);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Continue the answer' })).not.toBeInTheDocument());
  });

  // An answer that started and has not ended yet; stopping the request ends it.
  function serveUnfinished(first) {
    serve(true);
    const others = globalThis.fetch.getMockImplementation();
    globalThis.fetch.mockImplementation((url, init = {}) => {
      if (!String(url).endsWith('/ai/chat')) return others(url, init);
      const stopped = () => new DOMException('Stopped', 'AbortError');
      if (!first) return new Promise((_, fail) => init.signal.addEventListener('abort', () => fail(stopped())));
      const events = `data: ${JSON.stringify({ type: 'text', text: first })}\n\n`;
      return Promise.resolve(
        new Response(
          new ReadableStream({
            start(stream) {
              stream.enqueue(new TextEncoder().encode(events));
              init.signal.addEventListener('abort', () => stream.error(stopped()));
            },
          }),
          { status: 200 }
        )
      );
    });
  }

  it('starts a new chat while an answer is still being written', async () => {
    serveUnfinished('Start with');
    renderAssistant();
    fireEvent.click(await screen.findByRole('button', { name: 'AI assistant' }));
    const box = await screen.findByLabelText('Type your question…');
    await waitFor(() => expect(box).toBeEnabled());
    fireEvent.change(box, { target: { value: 'What next?' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText('Start with')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument());
    expect(screen.queryByText('What next?')).not.toBeInTheDocument();
    expect(screen.queryByText('Start with')).not.toBeInTheDocument();
    expect(box).toHaveValue('');
  });

  it('gives an unanswered question back when the chat was closed, and the focus to its button', async () => {
    serveUnfinished('');
    renderAssistant();
    const button = await screen.findByRole('button', { name: 'AI assistant' });
    fireEvent.click(button);
    const box = await screen.findByLabelText('Type your question…');
    await waitFor(() => expect(box).toBeEnabled());
    fireEvent.change(box, { target: { value: 'What next?' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(box).toHaveValue(''));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(await screen.findByLabelText('Type your question…')).toHaveValue('What next?');
  });

  it('sends the newest part of a long conversation, so the chat never gets stuck', () => {
    const history = Array.from({ length: 41 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));
    history[37].content = 'x'.repeat(9000);
    // The answer to continue keeps its end, where it stopped.
    history[39].content = `${'x'.repeat(20_000)} the last line`;
    const request = forRequest(history);
    expect(request).toHaveLength(19);
    expect(request[0].role).toBe('user');
    expect(request.at(-1).content).toBe('m40');
    expect(request.at(-2).content).toHaveLength(16_005);
    expect(request.at(-2).content).toMatch(/the last line$/);
    expect(request.at(-4).content).toHaveLength(6005);
    const huge = Array.from({ length: 19 }, (_, i) => ({
      role: i % 2 ? 'assistant' : 'user',
      content: 'y'.repeat(6000),
    }));
    expect(forRequest(huge).length).toBe(5);
  });

  it('says when the AI is not switched on', async () => {
    serve(false);
    renderAssistant();
    fireEvent.click(await screen.findByRole('button', { name: 'AI assistant' }));
    expect(await screen.findByText(/isn’t switched on for this server/)).toBeInTheDocument();
    expect(screen.getByLabelText('Type your question…')).toBeDisabled();
  });
});
