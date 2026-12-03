import { useLang } from '../i18n/LanguageContext.jsx';
import { useTip } from './useTip.jsx';

// A student's level test attempts in one track over time, with the lines where
// "intermediate" (50%) and "advanced" (80%) start. Time runs in the reading
// direction: right to left in Arabic, left to right in English.
const W = 640;
const H = 210;
const PAD = { top: 22, bottom: 34, start: 92, end: 24 };
const THRESHOLDS = [
  { pct: 50, level: 'intermediate' },
  { pct: 80, level: 'advanced' },
];

export default function ProgressChart({ attempts, track, retakeAt }) {
  const { t, pick, formatDate, dir, lang } = useLang();
  const { el, bind } = useTip();
  if (!attempts.length) return null;

  const rtl = dir === 'rtl';
  // A short day and month under each point ("13 نوفمبر", "13 Nov"), with Latin digits like the rest of the site.
  const short = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short' });
  const plotW = W - PAD.start - PAD.end;
  const plotH = H - PAD.top - PAD.bottom;
  const along = (i) => (attempts.length === 1 ? plotW / 2 : (i / (attempts.length - 1)) * plotW);
  const x = (i) => (rtl ? W - PAD.start - along(i) : PAD.start + along(i));
  const y = (pct) => PAD.top + plotH - (pct / 100) * plotH;
  const startX = rtl ? W - PAD.start : PAD.start;
  const endX = rtl ? PAD.end : W - PAD.end;
  // The SVG is laid out left to right (direction: ltr), so the anchors mean what they say.
  const labelX = rtl ? W - 4 : 4;
  const anchor = rtl ? 'end' : 'start';
  const points = attempts.map((a, i) => `${x(i)},${y(a.percent)}`).join(' ');
  const labelAll = attempts.length <= 6;

  return (
    <div className="chart progress-chart" style={{ '--track-base': track.color }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        direction="ltr"
        role="group"
        aria-label={t('dashboard.historyAria', { track: pick(track.name), n: attempts.length })}
      >
        <line className="progress-chart__axis" x1={startX} x2={endX} y1={y(0)} y2={y(0)} />
        {THRESHOLDS.map((th) => (
          <g key={th.pct}>
            <line className="progress-chart__guide" x1={startX} x2={endX} y1={y(th.pct)} y2={y(th.pct)} />
            <text className="progress-chart__guide-label" x={labelX} y={y(th.pct) + 4} textAnchor={anchor}>
              {t(`levels.${th.level}`)}
            </text>
          </g>
        ))}
        <text className="progress-chart__guide-label" x={labelX} y={y(0) + 4} textAnchor={anchor}>
          0%
        </text>
        {attempts.length > 1 && <polyline className="progress-chart__line" points={points} />}
        {attempts.map((a, i) => {
          const text = t('dashboard.historyPoint', {
            date: formatDate(a.createdAt),
            pct: a.percent,
            level: t(`levels.${a.level}`),
          });
          const last = i === attempts.length - 1;
          return (
            <g key={a.createdAt} className="progress-chart__point" aria-label={text} role="img" {...bind(text)}>
              <circle cx={x(i)} cy={y(a.percent)} r="12" className="progress-chart__hit" />
              <circle cx={x(i)} cy={y(a.percent)} r="5.5" className="progress-chart__dot" />
              {(labelAll || last) && (
                <text className="progress-chart__value" x={x(i)} y={y(a.percent) - 11} textAnchor="middle">
                  {a.percent}%
                </text>
              )}
              <text className="progress-chart__date" x={x(i)} y={H - 10} textAnchor="middle" direction={dir}>
                {short.format(new Date(a.createdAt))}
              </text>
            </g>
          );
        })}
      </svg>
      {el}
      {attempts.length === 1 && retakeAt && (
        <p className="muted progress-chart__note">{t('dashboard.historyOne', { date: formatDate(retakeAt) })}</p>
      )}
    </div>
  );
}
