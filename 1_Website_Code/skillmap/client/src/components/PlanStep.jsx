import { useEffect, useId, useRef, useState } from 'react';
import { useLang } from '../i18n/LanguageContext.jsx';
import { LevelBadge, Rich } from './Bits.jsx';
import { FormError } from './States.jsx';
import Option from './Option.jsx';

export function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

// How the step's questions went in the level test.
function TestNote({ test }) {
  const { t } = useLang();
  if (!test) return null;
  return (
    <span className={`step-note step-note--${test.wrong ? 'weak' : 'good'}`}>
      {test.wrong ? t('plan.testWrong', { n: test.wrong, total: test.total }) : t('plan.testRight')}
    </span>
  );
}

function Lessons({ lessons, open }) {
  const { t } = useLang();
  if (!lessons?.length) return null;
  return (
    <details className="step-lessons" open={open}>
      <summary>{t('plan.lessons', { n: lessons.length })}</summary>
      <ul>
        {lessons.map((l) => (
          <li key={l.url}>
            <a href={l.url} target="_blank" rel="noreferrer" dir="auto">
              {l.title}
            </a>
            <span className="step-lessons__kind">
              {t('plan.lessonKind', { type: t(`common.linkTypes.${l.type}`), lang: t(`common.${l.lang}`) })}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

// The question that finishes a step. Only the server knows the right answer:
// after a wrong one it sends the options back in a new order.
function CheckQuestion({ check, onAnswer, onClose }) {
  const { t, pick } = useLang();
  const name = useId();
  const questionRef = useRef(null);
  const [options, setOptions] = useState(check.options);
  const [chosen, setChosen] = useState('');
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // The button that opened the question is gone, so the focus moves here.
  useEffect(() => {
    questionRef.current.focus({ preventScroll: true });
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const d = await onAnswer(chosen);
      if (d.correct) return; // the step is done and this question closes
      setWrong(true);
      setChosen('');
      setOptions(d.check.options);
      setBusy(false);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <form className="step-question" onSubmit={submit}>
      <fieldset>
        <legend ref={questionRef} tabIndex={-1}>
          <Rich text={pick(check.q)} />
        </legend>
        <div className="options">
          {options.map((o) => (
            <Option
              key={o.id}
              name={name}
              option={o}
              chosen={chosen === o.id}
              onChoose={(id) => {
                setChosen(id);
                setWrong(false);
              }}
            />
          ))}
        </div>
      </fieldset>
      {wrong && (
        <p className="step-question__wrong" role="alert">
          {t('plan.wrongAnswer')}
        </p>
      )}
      <FormError error={error} />
      <div className="step-question__actions">
        <button type="submit" className="btn btn--primary btn--small" disabled={!chosen || busy}>
          {t('plan.submitAnswer')}
        </button>
        <button type="button" className="btn btn--ghost btn--small" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
    </form>
  );
}

/**
 * One step of the plan: how long it takes, how its questions went in the level
 * test, its lessons, and the check question that finishes it.
 * `onSave(done, answer)` saves the tick and resolves with the server's reply;
 * `current` marks the step the student is on, `marker` goes inside its station.
 */
export default function PlanStep({ step, marker, done, current, showLevel = false, onSave }) {
  const { t, tn, pick } = useLang();
  const [asking, setAsking] = useState(false);
  const [explain, setExplain] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const doneRef = useRef(null);
  const title = pick(step.title);

  // After the right answer, the explanation takes the place of the question.
  useEffect(() => {
    if (explain) doneRef.current?.focus({ preventScroll: true });
  }, [explain]);

  const answer = async (optionId) => {
    const d = await onSave(true, optionId);
    if (d.correct) {
      setAsking(false);
      setExplain(d.explain);
    }
    return d;
  };
  // Taking a tick back, or ticking a step that has no check question.
  const save = async (next) => {
    setBusy(true);
    setError(null);
    try {
      await onSave(next);
      setExplain(null);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className={`line-steps__item${done ? ' is-done' : ''}`}>
      <span className="line-steps__dot" aria-hidden="true">
        {done ? <CheckIcon /> : marker}
      </span>
      <h3>{title}</h3>
      <div className="step-meta">
        {showLevel && <LevelBadge level={step.level} />}
        {step.hours > 0 && <span>{tn('plan.hours', step.hours)}</span>}
        <TestNote test={step.test} />
      </div>
      <p>
        <Rich text={pick(step.details)} />
      </p>
      <Lessons lessons={step.lessons} open={current} />

      {done && (
        <div className="step-done">
          <p ref={doneRef} tabIndex={-1}>
            {explain ? (
              <>
                <strong>{t('plan.rightAnswer')}</strong> <Rich text={pick(explain)} />
              </>
            ) : (
              t('plan.markDone')
            )}
          </p>
          <button type="button" className="link-button" onClick={() => save(false)} disabled={busy}>
            {t('plan.undo')}
            <span className="sr-only">: {title}</span>
          </button>
        </div>
      )}
      {!done && asking && <CheckQuestion check={step.check} onAnswer={answer} onClose={() => setAsking(false)} />}
      {!done && !asking && (
        <button
          type="button"
          className={`btn btn--small ${current ? 'btn--primary' : 'btn--ghost'}`}
          onClick={() => (step.check ? setAsking(true) : save(true))}
          disabled={busy}
        >
          {t(step.check ? 'plan.answerCheck' : 'plan.markDone')}
          <span className="sr-only">: {title}</span>
        </button>
      )}
      <FormError error={error} />
    </li>
  );
}
