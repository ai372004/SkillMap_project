// The AI assistant: its answer appears while it is written, and it says so
// when the AI is switched off.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import { AuthProvider, useAuth } from '../auth/AuthContext.jsx';
import Assistant from '../components/Assistant.jsx';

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
  beforeEach(() => {
    chatBody = null;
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
            { type: 'done' },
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

  it('says when the AI is not switched on', async () => {
    serve(false);
    renderAssistant();
    fireEvent.click(await screen.findByRole('button', { name: 'AI assistant' }));
    expect(await screen.findByText(/isn’t switched on for this server/)).toBeInTheDocument();
    expect(screen.getByLabelText('Type your question…')).toBeDisabled();
  });
});
