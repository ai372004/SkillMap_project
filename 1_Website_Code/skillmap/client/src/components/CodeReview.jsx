import { useLang } from '../i18n/LanguageContext.jsx';
import Markdown from './Markdown.jsx';

// The AI's review of the code sent with a task: a score out of 100, a
// verdict, a short summary and notes pointing to files and lines.
// Shown to the student and, the same way, to the supervisor.

function ScoreRing({ value }) {
  const { t } = useLang();
  const angle = Math.round((value / 100) * 360);
  return (
    <span
      className="score-ring"
      style={{ '--angle': `${angle}deg` }}
      role="img"
      aria-label={t('review.scoreLabel', { n: value })}
    >
      <span className="score-ring__value">{value}</span>
    </span>
  );
}

export default function CodeReview({ review }) {
  const { t } = useLang();
  return (
    <section className={`code-review code-review--${review.verdict}`} aria-label={t('review.title')}>
      <div className="code-review__head">
        <ScoreRing value={review.score} />
        <div>
          <p className="code-review__title">{t('review.title')}</p>
          <p className="code-review__verdict">{t(`review.verdict.${review.verdict}`)}</p>
        </div>
      </div>
      <Markdown text={review.summary} className="code-review__summary" />
      {review.notes.length > 0 && (
        <ul className="code-review__notes">
          {review.notes.map((note, i) => (
            <li key={i} className={`code-note code-note--${note.kind}`}>
              <p className="code-note__head">
                <span className="code-note__kind">{t(`review.kind.${note.kind}`)}</span>
                {note.file && (
                  <code dir="ltr" className="code-note__where">
                    {note.file}
                    {note.line ? `:${note.line}` : ''}
                  </code>
                )}
              </p>
              <Markdown text={note.text} />
              {note.fix && (
                <pre dir="ltr" className="code-note__fix">
                  <code>{note.fix}</code>
                </pre>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="code-review__foot">{t('review.disclaimer')}</p>
    </section>
  );
}
