import { useState } from 'react';
import { api } from '../../api.js';
import { useLang } from '../../i18n/LanguageContext.jsx';
import { textDir } from '../../i18n/textDir.js';
import { FormError } from '../States.jsx';

const REASONS = ['spam', 'rude', 'copied', 'other'];

/** "Report" for someone else's post or comment; `path` is /community/posts/:id or /community/comments/:id. */
export default function ReportButton({ path }) {
  const { t } = useLang();
  const [state, setState] = useState('closed'); // closed, open, sent
  const [reason, setReason] = useState('spam');
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);

  const send = async (e) => {
    e.preventDefault();
    try {
      await api(`${path}/report`, { method: 'POST', body: { reason, note } });
      setState('sent');
    } catch (err) {
      setError(err);
    }
  };

  if (state === 'sent') {
    return (
      <span className="report__sent" role="status">
        {t('report.sent')}
      </span>
    );
  }
  if (state === 'closed') {
    return (
      <button type="button" className="link-button" onClick={() => setState('open')}>
        {t('report.open')}
      </button>
    );
  }
  const id = path.replaceAll('/', '-');
  return (
    <form className="report" onSubmit={send}>
      <label htmlFor={`reason${id}`}>{t('report.why')}</label>
      <select id={`reason${id}`} value={reason} onChange={(e) => setReason(e.target.value)}>
        {REASONS.map((r) => (
          <option key={r} value={r}>
            {t(`report.reasons.${r}`)}
          </option>
        ))}
      </select>
      <label className="sr-only" htmlFor={`note${id}`}>
        {t('report.note')}
      </label>
      <input
        id={`note${id}`}
        maxLength={500}
        placeholder={t('report.note')}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        dir={textDir(note)}
      />
      <FormError error={error} />
      <div className="composer__buttons">
        <button type="button" className="btn btn--small btn--ghost" onClick={() => setState('closed')}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="btn btn--small btn--primary">
          {t('report.send')}
        </button>
      </div>
    </form>
  );
}
