import { useLang } from '../i18n/LanguageContext.jsx';
import Markdown from './Markdown.jsx';
import ScoreRing from './ScoreRing.jsx';

// The AI's review of the code sent with a task: a score out of 100, a
// verdict, a short summary and notes pointing to files and lines.
// Shown to the student and, the same way, to the supervisor.

export default function CodeReview({ review }) {
  const { t } = useLang();
  return (
    <div className={`code-review code-review--${review.verdict}`} role="group" aria-label={t('review.title')}>
      <div className="code-review__head">
        <ScoreRing
          value={review.score}
          label={t('review.scoreLabel', { n: review.score })}
          tone={review.verdict === 'pass' ? 'ok' : 'warn'}
        />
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
    </div>
  );
}
