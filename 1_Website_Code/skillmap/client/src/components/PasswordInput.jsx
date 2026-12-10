import { useState } from 'react';
import { useLang } from '../i18n/LanguageContext.jsx';

// A password box with an eye button that shows or hides what was typed.
export default function PasswordInput(props) {
  const { t } = useLang();
  const [shown, setShown] = useState(false);
  return (
    <div className="password">
      <input {...props} type={shown ? 'text' : 'password'} />
      <button
        type="button"
        className="password__toggle"
        onClick={() => setShown((s) => !s)}
        aria-label={t(shown ? 'auth.hidePassword' : 'auth.showPassword')}
        aria-pressed={shown}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
          <circle cx="12" cy="12" r="3" />
          {shown && <path d="M4 4l16 16" />}
        </svg>
      </button>
    </div>
  );
}
