import { useState } from 'react';
import { useLang } from '../i18n/LanguageContext.jsx';

// Small charts for the supervisor's overview, drawn with plain HTML and CSS.
// Every bar is labelled with its track name and its number, so colour is never
// the only way to read it; hovering or focusing a bar shows the exact figures.

function useTip() {
  const [tip, setTip] = useState(null);
  const show = (text) => (e) => {
    const box = e.currentTarget.closest('.chart').getBoundingClientRect();
    const bar = e.currentTarget.getBoundingClientRect();
    setTip({ text, x: bar.left - box.left + bar.width / 2, y: bar.top - box.top });
  };
  const hide = () => setTip(null);
  const el = tip && (
    <span className="chart__tip" role="status" style={{ left: tip.x, top: tip.y }}>
      {tip.text}
    </span>
  );
  // Hover and keyboard focus both show the figures.
  const bind = (text) => ({
    onMouseEnter: show(text),
    onMouseLeave: hide,
    onFocus: show(text),
    onBlur: hide,
    tabIndex: 0,
  });
  return { el, bind };
}

const pct = (n, max) => (max ? (n / max) * 100 : 0);

/** How many students chose each track, next to how many the track quiz pointed to it. */
export function TrackChart({ tracks, chosen, recommended }) {
  const { t, pick } = useLang();
  const { el, bind } = useTip();
  const max = Math.max(1, ...tracks.flatMap((tr) => [chosen[tr.id] || 0, recommended[tr.id] || 0]));
  return (
    <div className="chart">
      <ul className="chart__legend">
        <li>
          <span className="chart__key chart__key--solid" aria-hidden="true" />
          {t('admin.chart.chosen')}
        </li>
        <li>
          <span className="chart__key chart__key--soft" aria-hidden="true" />
          {t('admin.chart.recommended')}
        </li>
      </ul>
      <ul className="chart__rows">
        {tracks.map((tr) => {
          const name = pick(tr.name);
          const c = chosen[tr.id] || 0;
          const r = recommended[tr.id] || 0;
          return (
            <li key={tr.id} className="chart__row" style={{ '--track-base': tr.color }}>
              <span className="chart__label">{name}</span>
              <span className="chart__bars">
                <span className="chart__line">
                  <span
                    className="chart__bar"
                    style={{ inlineSize: `${pct(c, max)}%` }}
                    aria-label={t('admin.chart.tipChosen', { track: name, n: c })}
                    {...bind(t('admin.chart.tipChosen', { track: name, n: c }))}
                  />
                  <span className="chart__value">{c}</span>
                </span>
                <span className="chart__line">
                  <span
                    className="chart__bar chart__bar--soft"
                    style={{ inlineSize: `${pct(r, max)}%` }}
                    aria-label={t('admin.chart.tipRecommended', { track: name, n: r })}
                    {...bind(t('admin.chart.tipRecommended', { track: name, n: r }))}
                  />
                  <span className="chart__value">{r}</span>
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      {el}
    </div>
  );
}

const LEVEL_IDS = ['beginner', 'intermediate', 'advanced'];

/** Each track's students split by their latest level, on one shared scale. */
export function LevelChart({ tracks, levelsByTrack }) {
  const { t, pick } = useLang();
  const { el, bind } = useTip();
  const total = (id) => LEVEL_IDS.reduce((a, l) => a + (levelsByTrack[id]?.[l] || 0), 0);
  const max = Math.max(1, ...tracks.map((tr) => total(tr.id)));
  return (
    <div className="chart">
      <ul className="chart__legend">
        {LEVEL_IDS.map((l, i) => (
          <li key={l}>
            <span className={`chart__key chart__key--lv${i + 1}`} aria-hidden="true" />
            {t(`levels.${l}`)}
          </li>
        ))}
      </ul>
      <ul className="chart__rows">
        {tracks.map((tr) => {
          const name = pick(tr.name);
          const sum = total(tr.id);
          return (
            <li key={tr.id} className="chart__row">
              <span className="chart__label">{name}</span>
              <span className="chart__line">
                <span className="chart__stack" style={{ inlineSize: `${pct(sum, max)}%` }}>
                  {LEVEL_IDS.map((l, i) => {
                    const n = levelsByTrack[tr.id]?.[l] || 0;
                    if (!n) return null;
                    const text = t('admin.chart.tipLevel', { track: name, level: t(`levels.${l}`), n });
                    return (
                      <span
                        key={l}
                        className={`chart__seg chart__seg--lv${i + 1}`}
                        style={{ flexGrow: n }}
                        aria-label={text}
                        {...bind(text)}
                      >
                        {n}
                      </span>
                    );
                  })}
                </span>
                <span className="chart__value">{sum}</span>
              </span>
            </li>
          );
        })}
      </ul>
      {el}
    </div>
  );
}
