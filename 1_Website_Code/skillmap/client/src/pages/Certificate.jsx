import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { verifyUrl } from '../certificates.js';
import { useLang } from '../i18n/LanguageContext.jsx';
import { useAsync, useCopyLink } from '../hooks.js';
import CertificatePaper from '../components/CertificatePaper.jsx';
import { ErrorState, FormError, Loading } from '../components/States.jsx';

// What is left for the certificate of the current level.
function Left({ next }) {
  const { t } = useLang();
  return (
    <ul className="cert-left">
      <li className={next.stepsDone === next.stepsTotal ? 'is-done' : ''}>
        {t('certificate.leftSteps', { n: next.stepsDone, total: next.stepsTotal })}
      </li>
      <li className={next.tasksApproved === next.tasksTotal ? 'is-done' : ''}>
        {t('certificate.leftTasks', { n: next.tasksApproved, total: next.tasksTotal })}
      </li>
    </ul>
  );
}

// No certificate yet: what it takes, and where to go.
function NotYet({ next }) {
  const { t } = useLang();
  const noTrack = next.needs === 'track';
  return (
    <div className="page page--narrow">
      <header className="page-head">
        <h1 className="page-title">{t('certificate.notYetTitle')}</h1>
        <p className="page-lead">{t('certificate.notYetLead')}</p>
      </header>
      {next.needs ? <p>{t(noTrack ? 'certificate.needsTrack' : 'certificate.needsLevel')}</p> : <Left next={next} />}
      <div className="page-actions">
        <Link to={noTrack ? '/track-quiz' : '/plan'} className="btn btn--primary">
          {t(noTrack ? 'dashboard.startQuiz' : 'certificate.toPlan')}
        </Link>
      </div>
    </div>
  );
}

// The public page the QR code opens: its link, and whether it lists the student's projects.
function PublicPage({ certificate, onChange }) {
  const { t } = useLang();
  const [copied, copy] = useCopyLink();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // Changes at once on screen, and back again if it couldn't be saved.
  const toggle = async (e) => {
    const showWork = e.target.checked;
    setBusy(true);
    setError(null);
    onChange({ ...certificate, showWork });
    try {
      await api(`/me/certificates/${certificate.code}`, { method: 'PATCH', body: { showWork } });
    } catch (err) {
      onChange(certificate);
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel cert-public no-print" aria-labelledby="cert-public-title">
      <h2 id="cert-public-title" className="panel__title">
        {t('certificate.publicTitle')}
      </h2>
      <p className="muted">{t('certificate.publicText')}</p>
      <div className="cert-public__actions">
        <button type="button" className="btn btn--ghost btn--small" onClick={() => copy(verifyUrl(certificate.code))}>
          <span role="status">{copied ? t('common.linkCopied') : t('common.copyLink')}</span>
        </button>
        <Link to={`/verify/${certificate.code}`} className="text-link">
          {t('certificate.openPublic')}
        </Link>
      </div>
      <label className="cert-public__switch">
        <input
          type="checkbox"
          checked={certificate.showWork}
          onChange={toggle}
          disabled={busy}
          aria-describedby="show-work-hint"
        />
        {t('certificate.showWork')}
      </label>
      <p id="show-work-hint" className="muted cert-public__hint">
        {t('certificate.showWorkHint')}
      </p>
      <FormError error={error} />
    </section>
  );
}

// The student's certificates: one for each level they finished. "Print" opens
// the browser's print dialog, where it can also be saved as a PDF; the print
// styles keep only the certificate, on one landscape page.
export default function Certificate() {
  const { t, pick } = useLang();
  const [params, setParams] = useSearchParams();
  const mine = useAsync(() => api('/me/certificates'), []);

  if (mine.loading) return <Loading />;
  if (mine.error) return <ErrorState error={mine.error} onRetry={mine.reload} />;
  const { name, certificates, next } = mine.data;
  if (!certificates.length) return <NotYet next={next} />;

  // The one in the address (a notification leads to it), or the newest.
  const shown = certificates.find((c) => c.code === params.get('code')) ?? certificates[0];
  const replace = (changed) =>
    mine.setData((d) => ({ ...d, certificates: d.certificates.map((c) => (c.code === changed.code ? changed : c)) }));

  return (
    <div className="page">
      <header className="cert-head no-print">
        <h1 className="page-title">{t('certificate.pageTitle')}</h1>
        {!shown.withdrawn && (
          <button type="button" className="btn btn--primary" onClick={() => window.print()}>
            {t('certificate.print')}
          </button>
        )}
      </header>
      {certificates.length > 1 && (
        <div className="segmented no-print" role="group" aria-label={t('certificate.choose')}>
          {certificates.map((c) => (
            <button
              key={c.code}
              type="button"
              className="segmented__item"
              aria-pressed={c === shown}
              onClick={() => setParams({ code: c.code }, { replace: true })}
            >
              {pick(c.track.short)} · {t(`levels.${c.level}`)}
            </button>
          ))}
        </div>
      )}

      {shown.withdrawn ? (
        <p className="notice notice--warn">{t('certificate.withdrawn')}</p>
      ) : (
        <>
          <CertificatePaper certificate={shown} name={name} />
          <p className="muted cert-hint no-print">{t('certificate.printHint')}</p>
          <PublicPage key={shown.code} certificate={shown} onChange={replace} />
        </>
      )}

      {next && !next.needs && (
        <section className="panel no-print" aria-labelledby="cert-next-title">
          <h2 id="cert-next-title" className="panel__title">
            {t('certificate.nextTitle', { track: pick(next.track.short), level: t(`levels.${next.level}`) })}
          </h2>
          <Left next={next} />
          <Link to="/plan" className="text-link">
            {t('certificate.toPlan')}
          </Link>
        </section>
      )}
    </div>
  );
}
