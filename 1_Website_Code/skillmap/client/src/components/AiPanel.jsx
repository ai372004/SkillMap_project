import { useState } from 'react';
import { api } from '../api.js';
import { useLang } from '../i18n/LanguageContext.jsx';
import AiWorking from './AiWorking.jsx';
import { ScrollBox } from './Bits.jsx';
import { FormError } from './States.jsx';
import QuestionCard from './QuestionCard.jsx';

// The AI on the supervisor's overview: how much it is used, how long each kind
// of request takes and what it costs, and a button that tries it for real.

const seconds = (ms) => (ms / 1000).toFixed(ms < 10_000 ? 1 : 0);
const dollars = (n) => (n === null || n === undefined ? '—' : `$${n < 1 ? n.toFixed(3) : n.toFixed(2)}`);

function Check({ enabled }) {
  const { t } = useLang();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  const run = async () => {
    setBusy(true);
    setResult(null);
    setError(null);
    try {
      setResult(await api('/admin/ai-check', { method: 'POST', body: {} }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ai-check">
      <button type="button" className="btn btn--small btn--ghost" disabled={busy || !enabled} onClick={run}>
        {t('aiPanel.check')}
      </button>
      <p className="field__hint">{t('aiPanel.checkHint')}</p>
      {busy && <AiWorking>{t('aiPanel.checking')}</AiWorking>}
      <FormError error={error} />
      {result && !result.ok && (
        <p className="form-error" role="alert">
          {t(`aiPanel.reasons.${result.reason}`)}
        </p>
      )}
      {result?.ok && (
        <div role="status">
          <p className="form-success">{t('aiPanel.works', { s: seconds(result.ms), cost: dollars(result.cost) })}</p>
          <details className="ai-check__sample">
            <summary>{t('aiPanel.sample')}</summary>
            <div className="ai-check__questions">
              {result.questions.map((q, i) => (
                <QuestionCard key={i} question={q} />
              ))}
            </div>
          </details>
        </div>
      )}
    </div>
  );
}

export default function AiPanel({ ai }) {
  const { t } = useLang();
  const calls = ai.calls ?? [];
  const known = calls.filter((c) => c.cost !== null);
  return (
    <section className="panel" aria-labelledby="ai-stats">
      <h2 id="ai-stats" className="panel__title">
        {t('admin.aiTitle')}
      </h2>
      {!ai.enabled && <p className="muted">{t(ai.demo ? 'aiPanel.offDemo' : 'admin.aiOff')}</p>}
      <dl className="counts">
        <div>
          <dt>{t('admin.aiChatsToday')}</dt>
          <dd>{ai.chatsToday}</dd>
        </div>
        <div>
          <dt>{t('admin.aiReviews')}</dt>
          <dd>{ai.reviews}</dd>
        </div>
        <div>
          <dt>{t('admin.aiAverage')}</dt>
          <dd>{ai.averageScore ?? '—'}</dd>
        </div>
        <div>
          <dt>{t('admin.aiExplanations')}</dt>
          <dd>{ai.explanations}</dd>
        </div>
        <div>
          <dt>{t('admin.aiUnderstanding')}</dt>
          <dd>{ai.averageUnderstanding ?? '—'}</dd>
        </div>
        <div>
          <dt>{t('admin.aiTests')}</dt>
          <dd>{ai.aiTests}</dd>
        </div>
      </dl>
      {calls.length > 0 && (
        <ScrollBox className="table-wrap">
          <table className="table">
            <caption>{t('aiPanel.month', { cost: dollars(known.reduce((sum, c) => sum + c.cost, 0)) })}</caption>
            <thead>
              <tr>
                <th scope="col">{t('aiPanel.kind')}</th>
                <th scope="col">{t('aiPanel.calls')}</th>
                <th scope="col">{t('aiPanel.failed')}</th>
                <th scope="col">{t('aiPanel.time')}</th>
                <th scope="col">{t('aiPanel.cost')}</th>
              </tr>
            </thead>
            <tbody>
              {calls.map((c) => (
                <tr key={`${c.kind}-${c.model}`}>
                  <th scope="row">{t(`aiPanel.kinds.${c.kind}`)}</th>
                  <td>{c.calls}</td>
                  <td>{c.failed}</td>
                  <td>{t('aiPanel.seconds', { s: seconds(c.ms) })}</td>
                  <td dir="ltr">{dollars(c.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollBox>
      )}
      <Check enabled={ai.enabled} />
    </section>
  );
}
