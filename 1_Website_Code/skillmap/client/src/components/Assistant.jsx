import { useCallback, useRef, useState } from 'react';
import { useLang } from '../i18n/LanguageContext.jsx';
import { loadPart } from '../lazyPart.js';

// The AI assistant: a chat button in the corner of every page for signed-in
// users. The chat window is downloaded the first time it is opened, so the
// pages don't get heavier for people who never use it.
export default function Assistant() {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const [Panel, setPanel] = useState(null);
  const [failed, setFailed] = useState(false);
  const buttonRef = useRef(null);
  const close = useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);

  function toggle() {
    setOpen(!open);
    if (open || Panel) return;
    setFailed(false);
    loadPart(() => import('./AssistantPanel.jsx')).then(
      (part) => setPanel(() => part.default),
      () => setFailed(true)
    );
  }

  return (
    <>
      {open && Panel && <Panel onClose={close} />}
      {open && failed && (
        <p className="assistant-fail" role="alert">
          {t('errors.NETWORK')}
        </p>
      )}
      <button
        ref={buttonRef}
        type="button"
        className={`assistant-fab${open ? ' is-open' : ''}`}
        aria-expanded={open}
        aria-controls="assistant"
        onClick={toggle}
      >
        <Spark />
        <span className={open ? 'sr-only' : 'assistant-fab__label'}>{t('assistant.open')}</span>
      </button>
    </>
  );
}

function Spark() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
      <path
        d="M12 2.5l2.1 6.1 6.4 1.9-6.4 1.9L12 18.5l-2.1-6.1-6.4-1.9 6.4-1.9z M19 15l.9 2.6 2.6.9-2.6.9L19 22l-.9-2.6-2.6-.9 2.6-.9z"
        fill="currentColor"
      />
    </svg>
  );
}
