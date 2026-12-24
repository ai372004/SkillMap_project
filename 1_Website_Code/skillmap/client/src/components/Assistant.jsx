import { Suspense, lazy, useCallback, useRef, useState } from 'react';
import { useLang } from '../i18n/LanguageContext.jsx';

// The AI assistant: a chat button in the corner of every page for signed-in
// users. The chat window is downloaded the first time it is opened, so the
// pages don't get heavier for people who never use it.
const AssistantPanel = lazy(() => import('./AssistantPanel.jsx'));

export default function Assistant() {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef(null);
  const close = useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);
  return (
    <>
      {open && (
        <Suspense fallback={null}>
          <AssistantPanel onClose={close} />
        </Suspense>
      )}
      <button
        ref={buttonRef}
        type="button"
        className={`assistant-fab${open ? ' is-open' : ''}`}
        aria-expanded={open}
        aria-controls="assistant"
        onClick={() => setOpen(!open)}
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
