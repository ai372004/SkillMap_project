import { useLang } from '../i18n/LanguageContext.jsx';
import { verifyUrl } from '../certificates.js';
import QrCode from './QrCode.jsx';
import logoUrl from '../assets/skillmap-logo.png';

// The certificate itself, as it is shown on the page and printed. Its QR code
// opens the public page that checks it.
export default function CertificatePaper({ certificate, name }) {
  const { t, pick, formatDate } = useLang();
  const { code, track, level, completedAt } = certificate;
  return (
    <article className="certificate" style={{ '--track-base': track.color }} aria-label={t('certificate.title')}>
      <div className="certificate__frame">
        <header className="certificate__head">
          <img src={logoUrl} alt="" width="56" height="56" />
          <span className="certificate__brand" dir="ltr">
            skill<span>map</span>
          </span>
        </header>
        <p className="certificate__title">{t('certificate.title')}</p>
        {/* A finished line: every station of the level is lit. */}
        <svg className="certificate__stations" viewBox="0 0 172 16" aria-hidden="true" focusable="false">
          <path d="M8 8h156" />
          {[8, 60, 112, 164].map((x) => (
            <circle key={x} cx={x} cy="8" r="6" />
          ))}
        </svg>
        <p className="certificate__intro">{t('certificate.intro')}</p>
        <p className="certificate__name" dir="auto">
          {name}
        </p>
        <p className="certificate__body">
          {t('certificate.body', { level: t(`levels.${level}`), track: pick(track.name) })}
        </p>
        <footer className="certificate__foot">
          <div className="certificate__sign">
            <span className="certificate__line" aria-hidden="true" />
            <span>{t('certificate.supervisor')}</span>
          </div>
          <dl className="certificate__facts">
            <div>
              <dt>{t('certificate.date')}</dt>
              <dd>{formatDate(completedAt)}</dd>
            </div>
            <div>
              <dt>{t('certificate.code')}</dt>
              <dd dir="ltr">{code}</dd>
            </div>
          </dl>
          <div className="certificate__qr">
            <QrCode text={verifyUrl(code)} label={t('certificate.qrLabel')} />
            <span>{t('certificate.scan')}</span>
          </div>
        </footer>
      </div>
    </article>
  );
}
