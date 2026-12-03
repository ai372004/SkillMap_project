import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useLang } from '../i18n/LanguageContext.jsx';
import { useAsync } from '../hooks.js';
import { ErrorState, Loading } from '../components/States.jsx';
import logoUrl from '../assets/skillmap-logo.png';

// The certificate for the student's current level. The server decides whether
// it is earned (every plan step ticked and every task of the level approved).
// "Print" opens the browser's print dialog, where the student can also save it
// as a PDF; the print styles keep only the certificate, on one landscape page.
export default function Certificate() {
  const { t, pick, formatDate } = useLang();
  const cert = useAsync(() => api('/me/certificate'), []);

  if (cert.loading) return <Loading />;
  if (cert.error) return <ErrorState error={cert.error} onRetry={cert.reload} />;
  const c = cert.data;

  if (!c.earned) {
    return (
      <div className="page page--narrow">
        <header className="page-head">
          <h1 className="page-title">{t('certificate.notYetTitle')}</h1>
          <p className="page-lead">{t('certificate.notYetLead')}</p>
        </header>
        {c.needs ? (
          <p>{t(c.needs === 'track' ? 'certificate.needsTrack' : 'certificate.needsLevel')}</p>
        ) : (
          <ul className="cert-left">
            <li className={c.stepsDone === c.stepsTotal ? 'is-done' : ''}>
              {t('certificate.leftSteps', { n: c.stepsDone, total: c.stepsTotal })}
            </li>
            <li className={c.tasksApproved === c.tasksTotal ? 'is-done' : ''}>
              {t('certificate.leftTasks', { n: c.tasksApproved, total: c.tasksTotal })}
            </li>
          </ul>
        )}
        <div className="page-actions">
          <Link to={c.needs === 'track' ? '/track-quiz' : '/plan'} className="btn btn--primary">
            {t(c.needs === 'track' ? 'dashboard.startQuiz' : 'certificate.toPlan')}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-actions no-print">
        <button type="button" className="btn btn--primary" onClick={() => window.print()}>
          {t('certificate.print')}
        </button>
        <Link to="/plan" className="btn btn--ghost">
          {t('certificate.toPlan')}
        </Link>
      </div>
      <p className="muted no-print">{t('certificate.printHint')}</p>

      <article className="certificate" style={{ '--track-base': c.track.color }} aria-labelledby="cert-title">
        <div className="certificate__frame">
          <header className="certificate__head">
            <img src={logoUrl} alt="" width="64" height="64" />
            <span className="certificate__brand" dir="ltr">
              skill<span>map</span>
            </span>
          </header>
          <h1 id="cert-title" className="certificate__title">
            {t('certificate.title')}
          </h1>
          <p className="certificate__intro">{t('certificate.intro')}</p>
          <p className="certificate__name">{c.name}</p>
          <p className="certificate__body">
            {t('certificate.body', { level: t(`levels.${c.level}`), track: pick(c.track.name) })}
          </p>
          <dl className="certificate__facts">
            <div>
              <dt>{t('certificate.date')}</dt>
              <dd>{formatDate(c.completedAt)}</dd>
            </div>
            <div>
              <dt>{t('certificate.code')}</dt>
              <dd dir="ltr">{c.code}</dd>
            </div>
          </dl>
          <footer className="certificate__sign">
            <span className="certificate__line" aria-hidden="true" />
            <span>{t('certificate.supervisor')}</span>
          </footer>
        </div>
      </article>
    </div>
  );
}
