import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useLang } from '../i18n/LanguageContext.jsx';
import { useAsync } from '../hooks.js';
import { EXAMPLE_CODE, isExample } from '../certificates.js';
import { LevelBadge, TrackChip } from '../components/Bits.jsx';
import { ErrorState, Loading } from '../components/States.jsx';

const ICONS = {
  valid: 'M7 12.5l3.4 3.4L17.2 9',
  withdrawn: 'M12 7v6M12 16.5v.2',
  unknown: 'M8.5 8.5l7 7M15.5 8.5l-7 7',
  example: 'M12 11v6M12 7.3v.2',
};

// The answer in one glance: right, no longer valid, unknown, or the example of the home page.
function Verdict({ kind, children }) {
  const { t } = useLang();
  return (
    <section className={`verify verify--${kind}`} aria-labelledby="verify-result">
      <svg className="verify__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="12" />
        <path d={ICONS[kind]} />
      </svg>
      <h2 id="verify-result" className="verify__title">
        {t(`verify.${kind}Title`)}
      </h2>
      <p className="verify__text">{t(`verify.${kind}Text`)}</p>
      {children}
    </section>
  );
}

function Valid({ certificate }) {
  const { t, pick, formatDate } = useLang();
  const { name, track, level, completedAt, code, projects } = certificate;
  return (
    <>
      <Verdict kind="valid">
        <dl className="verify__facts">
          <div>
            <dt>{t('verify.name')}</dt>
            <dd dir="auto">{name}</dd>
          </div>
          <div>
            <dt>{t('verify.track')}</dt>
            <dd>
              <TrackChip track={track} />
            </dd>
          </div>
          <div>
            <dt>{t('verify.level')}</dt>
            <dd>
              <LevelBadge level={level} />
            </dd>
          </div>
          <div>
            <dt>{t('certificate.date')}</dt>
            <dd>{formatDate(completedAt)}</dd>
          </div>
          <div>
            <dt>{t('certificate.code')}</dt>
            <dd>
              <span dir="ltr">{code}</span>
            </dd>
          </div>
        </dl>
        {isExample(code) && <p className="muted">{t('verify.sampleNote')}</p>}
      </Verdict>

      {projects?.length > 0 && (
        <section className="panel" aria-labelledby="verify-projects">
          <h2 id="verify-projects" className="panel__title">
            {t('verify.projects')}
          </h2>
          <ul className="verify__projects">
            {projects.map((project) => (
              <li key={pick(project.title)}>
                <span>{pick(project.title)}</span>
                {project.link && (
                  <a href={project.link} target="_blank" rel="noreferrer nofollow" className="text-link">
                    {t('verify.openProject')}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel" aria-labelledby="verify-meaning">
        <h2 id="verify-meaning" className="panel__title">
          {t('verify.meaningTitle')}
        </h2>
        <p>{t('verify.meaning')}</p>
        <Link to="/" className="text-link">
          {t('verify.about')}
        </Link>
      </section>
    </>
  );
}

function Result({ code }) {
  const { t } = useLang();
  const found = useAsync(() => api(`/certificates/${encodeURIComponent(code)}`), [code]);
  if (found.loading) return <Loading shape="rows" />;
  if (found.error?.code === 'UNKNOWN_CERTIFICATE') {
    if (isExample(code)) return <Verdict kind="example" />;
    return (
      <Verdict kind="unknown">
        {import.meta.env.MODE === 'demo' && <p className="muted">{t('verify.demoNote')}</p>}
      </Verdict>
    );
  }
  if (found.error) return <ErrorState error={found.error} onRetry={found.reload} />;
  const { certificate } = found.data;
  return certificate.valid ? <Valid certificate={certificate} /> : <Verdict kind="withdrawn" />;
}

// Checks a certificate by its number. Open to anyone: the QR code on a
// certificate leads here, and the number can be typed too.
export default function Verify() {
  const { t } = useLang();
  const { code } = useParams();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');

  const submit = (e) => {
    e.preventDefault();
    const number = typed.trim();
    if (!number) return;
    setTyped('');
    navigate(`/verify/${encodeURIComponent(number)}`);
  };

  return (
    <div className="page page--narrow">
      <header className="page-head">
        <h1 className="page-title">{t('verify.title')}</h1>
        {!code && <p className="page-lead">{t('verify.lead')}</p>}
      </header>
      {code && <Result code={code} />}
      <form className="verify-form" onSubmit={submit}>
        <label htmlFor="verify-code">{t(code ? 'verify.another' : 'certificate.code')}</label>
        <div className="verify-form__row">
          <input
            id="verify-code"
            dir="ltr"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck="false"
            placeholder={EXAMPLE_CODE}
            maxLength={40}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            required
          />
          <button type="submit" className={`btn ${code ? 'btn--ghost' : 'btn--primary'}`}>
            {t('verify.check')}
          </button>
        </div>
      </form>
    </div>
  );
}
