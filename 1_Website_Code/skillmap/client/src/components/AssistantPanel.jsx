import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ApiError, api, apiStream } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { useLang } from '../i18n/LanguageContext.jsx';
import { textDir } from '../i18n/textDir.js';
import { FormError } from './States.jsx';
import Markdown from './Markdown.jsx';
import { forRequest } from '../chatHistory.js';

// The AI assistant's chat window (opened from the button in Assistant.jsx).
// It knows the student's track, level, plan and tasks (the server adds them),
// and its answer appears while it is being written. The conversation is kept
// for this browser tab only.

const storageKey = (userId) => `skillmap.assistant.${userId}`;

function loadChat(key) {
  let messages = [];
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || '[]');
    if (Array.isArray(saved)) messages = saved.filter((m) => m.content);
  } catch {
    /* storage blocked: the chat starts empty */
  }
  // Closed before its answer began: the question goes back to the box.
  const unanswered = messages[messages.length - 1]?.role === 'user' ? messages.pop().content : '';
  return { messages, unanswered };
}

function saveChat(key, messages) {
  try {
    const kept = messages.filter((m) => m.content).slice(-40);
    sessionStorage.setItem(key, JSON.stringify(kept.map(({ role, content }) => ({ role, content }))));
  } catch {
    /* storage blocked or full: the chat still works for this visit */
  }
}

// Only in the offline demo: the visitor can paste their own key, which stays in their browser.
function DemoKeyForm({ onSaved }) {
  const { t } = useLang();
  const [key, setKey] = useState('');
  const [error, setError] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    try {
      await api('/ai/key', { method: 'POST', body: { key } });
      onSaved();
    } catch (err) {
      setError(err);
    }
  };
  return (
    <form className="assistant__key" onSubmit={save}>
      <p>{t('assistant.demoKeyText')}</p>
      <label htmlFor="assistant-key">{t('assistant.demoKeyLabel')}</label>
      <input
        id="assistant-key"
        type="password"
        dir="ltr"
        autoComplete="off"
        value={key}
        onChange={(e) => setKey(e.target.value)}
      />
      <FormError error={error} />
      <button type="submit" className="btn btn--small btn--primary" disabled={!key.trim()}>
        {t('assistant.demoKeySave')}
      </button>
    </form>
  );
}

export default function AssistantPanel({ onClose }) {
  const { user } = useAuth();
  const { t, lang } = useLang();
  const location = useLocation();
  const key = storageKey(user.id);
  const [saved] = useState(() => loadChat(key));
  const [messages, setMessages] = useState(saved.messages);
  const [draft, setDraft] = useState(saved.unanswered);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [cut, setCut] = useState(false); // the last answer reached the size limit
  const abortRef = useRef(null);
  const chatRef = useRef(0); // counts the chats: an answer to an earlier one is left out
  const endRef = useRef(null);
  const inputRef = useRef(null);

  const refreshStatus = () =>
    api('/ai/status')
      .then(setStatus)
      .catch(() => setStatus({ enabled: false }));

  useEffect(() => {
    api('/ai/status')
      .then(setStatus)
      .catch(() => setStatus({ enabled: false }));
    inputRef.current?.focus();
    // Closing the chat stops an answer that is still being written.
    return () => abortRef.current?.abort();
  }, []);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    saveChat(key, messages);
  }, [key, messages]);
  // Keep the newest message in view (block body: scrollIntoView may return a promise).
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [messages]);

  const ask = async (text) => {
    const question = text.trim();
    if (!question || busy) return;
    const history = [...messages, { role: 'user', content: question }];
    setMessages([...history, { role: 'assistant', content: '', pending: true }]);
    setDraft('');
    setBusy(true);
    setError(null);
    setCut(false);
    const controller = new AbortController();
    abortRef.current = controller;
    const chat = chatRef.current;
    let answer = '';
    try {
      await apiStream(
        '/ai/chat',
        { messages: forRequest(history), lang, page: location.pathname },
        (event) => {
          if (event.type === 'start')
            setStatus((s) => ({ ...s, enabled: true, chat: { used: event.used, limit: event.limit } }));
          if (event.type === 'text') {
            answer += event.text;
            setMessages([...history, { role: 'assistant', content: answer, pending: true }]);
          }
          if (event.type === 'done') setCut(!!event.cut);
          if (event.type === 'error') throw new ApiError(502, event.code);
        },
        { signal: controller.signal }
      );
      setMessages([...history, { role: 'assistant', content: answer }]);
    } catch (err) {
      if (chat !== chatRef.current) return;
      if (answer) {
        setMessages([...history, { role: 'assistant', content: answer }]);
      } else {
        // Nothing came back: put the question back in the box to try again.
        setMessages(messages);
        setDraft(question);
      }
      if (err.name !== 'AbortError') setError(err);
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      ask(draft);
    }
  };

  const clear = () => {
    chatRef.current += 1;
    abortRef.current?.abort();
    setMessages([]);
    setError(null);
    setCut(false);
  };

  const suggestions = t(user.role === 'admin' ? 'assistant.adminSuggestions' : 'assistant.suggestions');
  const off = status && !status.enabled;

  return (
    <section id="assistant" className="assistant" role="dialog" aria-labelledby="assistant-title">
      <div className="assistant__head">
        <span className="assistant__mark" aria-hidden="true">
          <SparkIcon />
        </span>
        <div className="assistant__heading">
          <h2 id="assistant-title">{t('assistant.title')}</h2>
          <p>{t('assistant.subtitle')}</p>
        </div>
        {messages.length > 0 && (
          <button type="button" className="assistant__icon-btn" onClick={clear}>
            {t('assistant.newChat')}
          </button>
        )}
        <button type="button" className="assistant__icon-btn assistant__close" onClick={onClose}>
          <span aria-hidden="true">×</span>
          <span className="sr-only">{t('common.close')}</span>
        </button>
      </div>

      <div className="assistant__body" aria-live="polite" aria-busy={busy}>
        {off && status.demoKey === 'missing' && <DemoKeyForm onSaved={refreshStatus} />}
        {off && status.demoKey !== 'missing' && <p className="assistant__off">{t('assistant.off')}</p>}
        {!off && messages.length === 0 && (
          <div className="assistant__welcome">
            <p>{t('assistant.welcome', { name: user.name.split(' ')[0] })}</p>
            <ul className="assistant__suggestions">
              {(Array.isArray(suggestions) ? suggestions : []).map((s) => (
                <li key={s}>
                  <button type="button" onClick={() => ask(s)} disabled={!status}>
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`bubble bubble--${m.role}${m.pending ? ' is-pending' : ''}`}>
            {m.role === 'assistant' ? (
              m.content ? (
                <Markdown text={m.content} />
              ) : (
                <span className="typing" aria-label={t('assistant.thinking')}>
                  <span />
                  <span />
                  <span />
                </span>
              )
            ) : (
              <p dir={textDir(m.content)}>{m.content}</p>
            )}
          </div>
        ))}
        {cut && !busy && (
          <button type="button" className="btn btn--small btn--ghost" onClick={() => ask(t('assistant.goOn'))}>
            {t('assistant.goOn')}
          </button>
        )}
        <FormError error={error} />
        <div ref={endRef} />
      </div>

      <form
        className="assistant__form"
        onSubmit={(e) => {
          e.preventDefault();
          ask(draft);
        }}
      >
        <label className="sr-only" htmlFor="assistant-input">
          {t('assistant.placeholder')}
        </label>
        <textarea
          ref={inputRef}
          id="assistant-input"
          rows={1}
          maxLength={4000}
          dir={textDir(draft)}
          placeholder={t('assistant.placeholder')}
          value={draft}
          disabled={off}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {busy ? (
          <button type="button" className="assistant__send" onClick={() => abortRef.current?.abort()}>
            <span aria-hidden="true">■</span>
            <span className="sr-only">{t('assistant.stop')}</span>
          </button>
        ) : (
          <button type="submit" className="assistant__send" disabled={!draft.trim() || off}>
            <SendIcon />
            <span className="sr-only">{t('assistant.send')}</span>
          </button>
        )}
      </form>
      <p className="assistant__foot">
        {t('assistant.disclaimer')}
        {status?.chat && ` · ${t('assistant.usage', { used: status.chat.used, limit: status.chat.limit })}`}
        {status?.demoKey === 'set' && (
          <>
            {' · '}
            <button
              type="button"
              className="link-button"
              onClick={() =>
                api('/ai/key', { method: 'DELETE' })
                  .then(refreshStatus)
                  .catch(() => {})
              }
            >
              {t('assistant.demoKeyRemove')}
            </button>
          </>
        )}
      </p>
    </section>
  );
}

function SparkIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
      <path
        d="M12 2.5l2.1 6.1 6.4 1.9-6.4 1.9L12 18.5l-2.1-6.1-6.4-1.9 6.4-1.9z M19 15l.9 2.6 2.6.9-2.6.9L19 22l-.9-2.6-2.6-.9 2.6-.9z"
        fill="currentColor"
      />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" className="flip-rtl">
      <path d="M4 12l16-8-6 16-2.5-6.5z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}
