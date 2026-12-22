import { useLang } from '../i18n/LanguageContext.jsx';
import { Rich, latinProps } from './Bits.jsx';

// A test question as a supervisor reads it: every option, the right one
// marked, what the student chose, and the explanation.
export default function QuestionCard({ question, chosen, children }) {
  const { t, pick } = useLang();
  return (
    <article className="question-card">
      <p className="question-card__meta">{t(`difficulty.${question.difficulty}`)}</p>
      <p className="question-card__text">
        <Rich text={pick(question.q)} />
      </p>
      <ul className="question-card__options">
        {question.options.map((o) => {
          const right = o.id === question.answer;
          const picked = o.id === chosen;
          return (
            <li key={o.id} className={right ? 'is-right' : picked ? 'is-wrong' : ''}>
              <span className="question-card__mark" aria-hidden="true">
                {right ? '✓' : picked ? '✗' : ''}
              </span>
              <span {...latinProps(pick(o.text))}>
                <Rich text={pick(o.text)} />
              </span>
              {right && <span className="question-card__tag">{t('reports.right')}</span>}
              {picked && <span className="question-card__tag">{t('reports.studentAnswer')}</span>}
            </li>
          );
        })}
      </ul>
      <p className="question-card__explain">
        <Rich text={pick(question.explain)} />
      </p>
      {children}
    </article>
  );
}
