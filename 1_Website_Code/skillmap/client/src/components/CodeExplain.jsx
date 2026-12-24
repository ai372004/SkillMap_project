import { useState } from 'react';
import { api } from '../api.js';
import { useLang } from '../i18n/LanguageContext.jsx';
import { textDir } from '../i18n/textDir.js';
import { useDraft } from '../hooks.js';
import AiWorking from './AiWorking.jsx';
import CodeLines from './CodeLines.jsx';
import Markdown from './Markdown.jsx';
import ScoreRing from './ScoreRing.jsx';
import { FormError } from './States.jsx';

// "Explain your code": the AI asks three short questions about lines of the
// student's own code and marks the answers. The student answers here; the
// supervisor sees the same questions, answers and score with the task.

const MAX_ANSWER = 1000; // the server cuts longer answers

// How the score reads in words and colour.
const levelOf = (score) => (score >= 80 ? 'high' : score >= 50 ? 'mid' : 'low');
const TONES = { high: 'ok', mid: 'warn', low: 'bad' };

function Place({ question }) {
  return (
    <div className="code-view">
      <p className="code-view__name" dir="ltr">
        {question.file}
      </p>
      <CodeLines code={question.code} first={question.line} />
    </div>
  );
}

function Questions({ explanation, submissionId, onChange }) {
  const { t } = useLang();
  const { questions } = explanation;
  const [draft, setDraft, clearDraft] = useDraft(`masar.explain.${explanation.id}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const answers = questions.map((_, i) => (typeof draft?.[i] === 'string' ? draft[i] : ''));

  const send = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const d = await api(`/submissions/${submissionId}/explain/answers`, {
        method: 'POST',
        body: { explanationId: explanation.id, answers },
      });
      clearDraft();
      onChange(d.submission);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <form className="form" onSubmit={send} noValidate>
      <p className="code-review__summary">{t('explain.lead')}</p>
      <ol className="explain-list">
        {questions.map((q, i) => (
          <li key={i} className="explain-item">
            <Place question={q} />
            <div id={`explain-${explanation.id}-${i}`} className="explain-item__question">
              <Markdown text={q.question} />
            </div>
            <textarea
              rows={3}
              maxLength={MAX_ANSWER}
              dir={textDir(answers[i])}
              aria-label={t('explain.answerLabel', { n: i + 1 })}
              aria-describedby={`explain-${explanation.id}-${i}`}
              placeholder={t('explain.placeholder')}
              disabled={busy}
              value={answers[i]}
              onChange={(e) => setDraft(answers.map((a, j) => (j === i ? e.target.value : a)))}
            />
          </li>
        ))}
      </ol>
      <FormError error={error} />
      {busy ? (
        <AiWorking>{t('explain.marking')}</AiWorking>
      ) : (
        <div className="explain-send">
          <button type="submit" className="btn btn--primary" disabled={answers.some((a) => !a.trim())}>
            {t('explain.send')}
          </button>
          <p className="field__hint">{t('explain.sendHint')}</p>
        </div>
      )}
    </form>
  );
}

// "4 minutes", "2 hours", "3 days", in the language of the page.
function duration(ms, lang) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  let [value, unit] = [minutes, 'minute'];
  if (minutes >= 36 * 60) [value, unit] = [Math.round(minutes / 1440), 'day'];
  else if (minutes >= 90) [value, unit] = [Math.round(minutes / 60), 'hour'];
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en', {
    style: 'unit',
    unit,
    unitDisplay: 'long',
  }).format(value);
}

/** Marked answers with their score. `forSupervisor` adds how long they took and which attempt it is. */
export function ExplainResult({ explanation, forSupervisor = false, children }) {
  const { t, lang } = useLang();
  const { score, questions } = explanation;
  const level = levelOf(score);
  return (
    <div className="code-review code-explain" role="group" aria-label={t('explain.title')}>
      <div className="code-review__head">
        <ScoreRing value={score} label={t('explain.scoreLabel', { n: score })} tone={TONES[level]} />
        <div>
          <p className="code-review__title">{t('explain.title')}</p>
          <p className={`code-explain__verdict code-explain__verdict--${level}`}>{t(`explain.verdict.${level}`)}</p>
        </div>
      </div>
      <Markdown text={explanation.summary} className="code-review__summary" />
      {forSupervisor && (
        <p className="review-meta">
          <span>{t('explain.attempt', { n: explanation.attempt })}</span>
          <span>
            {t('explain.took', {
              time: duration(new Date(explanation.answeredAt) - new Date(explanation.askedAt), lang),
            })}
          </span>
        </p>
      )}
      <ol className="explain-list">
        {questions.map((q, i) => (
          <li key={i} className={`explain-item explain-item--${q.result}`}>
            <details>
              <summary>
                <span className="explain-item__result">{t(`explain.result.${q.result}`)}</span>
                <Markdown text={q.question} />
              </summary>
              <Place question={q} />
              <p className="explain-item__label">{t(forSupervisor ? 'explain.studentAnswer' : 'explain.yourAnswer')}</p>
              {q.answer ? (
                <blockquote className="explain-item__answer" dir={textDir(q.answer)}>
                  {q.answer}
                </blockquote>
              ) : (
                <p className="muted">{t('explain.noAnswer')}</p>
              )}
            </details>
            <Markdown text={q.comment} className="explain-item__comment" />
          </li>
        ))}
      </ol>
      {children}
      <p className="code-review__foot">{t('explain.disclaimer')}</p>
    </div>
  );
}

/** For the student, under the review of a task's code. `onChange` gets the submission as the server returns it. */
export default function CodeExplain({ submission, onChange }) {
  const { t, lang } = useLang();
  const { explanation } = submission;
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState(null);

  const ask = async () => {
    setAsking(true);
    setError(null);
    try {
      const d = await api(`/submissions/${submission.id}/explain`, { method: 'POST', body: { lang } });
      onChange(d.submission);
    } catch (err) {
      setError(err);
    } finally {
      setAsking(false);
    }
  };

  const start = (
    <>
      <FormError error={error} />
      {asking ? (
        <AiWorking>{t('explain.writing')}</AiWorking>
      ) : (
        <button
          type="button"
          className={`btn btn--small ${explanation ? 'btn--ghost' : 'btn--primary'} explain-start`}
          onClick={ask}
        >
          {t(explanation ? 'explain.again' : 'explain.start')}
        </button>
      )}
    </>
  );

  if (explanation?.answeredAt) return <ExplainResult explanation={explanation}>{start}</ExplainResult>;
  return (
    <div className="code-review code-explain" role="group" aria-label={t('explain.title')}>
      <p className="code-review__title">{t('explain.title')}</p>
      {explanation ? (
        <Questions key={explanation.id} explanation={explanation} submissionId={submission.id} onChange={onChange} />
      ) : (
        <>
          <p className="code-review__summary">{t('explain.intro')}</p>
          {start}
        </>
      )}
    </div>
  );
}
