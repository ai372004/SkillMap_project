// A score out of 100 drawn as a ring that fills up to it. `tone` colours it:
// ok, warn or bad.
export default function ScoreRing({ value, label, tone = 'ok' }) {
  const angle = Math.round((value / 100) * 360);
  return (
    <span
      className={`score-ring score-ring--${tone}`}
      style={{ '--angle': `${angle}deg` }}
      role="img"
      aria-label={label}
    >
      <span className="score-ring__value">{value}</span>
    </span>
  );
}
