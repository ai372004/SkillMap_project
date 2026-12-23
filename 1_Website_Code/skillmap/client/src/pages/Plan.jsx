import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useLang } from '../i18n/LanguageContext.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { useAsync } from '../hooks.js';
import { ErrorState, Loading } from '../components/States.jsx';
import EmptyState from '../components/EmptyState.jsx';
import PlanStep, { CheckIcon } from '../components/PlanStep.jsx';
import { LevelBadge, StatusPill } from '../components/Bits.jsx';

// A small ring that fills as plan steps are finished.
function ProgressRing({ done, total }) {
  const r = 24;
  const length = 2 * Math.PI * r;
  const filled = total ? done / total : 0;
  return (
    <svg className="ring" viewBox="0 0 60 60" width="60" height="60" aria-hidden="true" focusable="false">
      <circle className="ring__track" cx="30" cy="30" r={r} />
      <circle
        className="ring__fill"
        cx="30"
        cy="30"
        r={r}
        strokeDasharray={length}
        strokeDashoffset={length * (1 - filled)}
      />
      <text className="ring__text" x="30" y="30" dominantBaseline="central" textAnchor="middle">
        {done}/{total}
      </text>
    </svg>
  );
}

// The steps of lower levels the student still got questions wrong about.
function ReviewSteps({ steps, done, onSave }) {
  const { t } = useLang();
  const current = steps.find((step) => !done.has(`${step.level}:${step.id}`));
  return (
    <section className="panel plan-review" aria-labelledby="plan-review-title">
      <h2 id="plan-review-title" className="panel__title">
        {t('plan.reviewTitle')}
      </h2>
      <p className="muted">{t('plan.reviewLead')}</p>
      <ol className="line-steps">
        {steps.map((step) => (
          <PlanStep
            key={`${step.level}:${step.id}`}
            step={step}
            marker="↺"
            showLevel
            done={done.has(`${step.level}:${step.id}`)}
            current={step === current}
            onSave={(...change) => onSave(step, ...change)}
          />
        ))}
      </ol>
    </section>
  );
}

export default function Plan() {
  const { t, tn, pick } = useLang();
  const { user } = useAuth();
  const plan = useAsync(() => api('/me/plan'), [user.chosenTrack]);

  // Finishes a step (with the answer to its check question) or takes that back,
  // then shows what the server says is done.
  const save = async (step, done, answer) => {
    const d = await api(`/me/plan/steps/${step.id}`, { method: 'PUT', body: { done, answer, level: step.level } });
    plan.setData((p) => ({ ...p, done: d.done, reviewDone: d.reviewDone }));
    return d;
  };

  if (plan.loading) return <Loading />;

  if (plan.data?.needs) {
    const noTrack = plan.data.needs === 'track';
    return (
      <div className="page page--narrow">
        <h1 className="page-title">{t('plan.title')}</h1>
        <EmptyState art="start" text={noTrack ? t('plan.noTrack') : t('plan.noLevel')}>
          <Link to={noTrack ? '/track-quiz' : `/level-test/${plan.data.track.id}`} className="btn btn--primary">
            {noTrack ? t('dashboard.startQuiz') : t('dashboard.startLevel')}
          </Link>
        </EmptyState>
      </div>
    );
  }
  if (plan.error) return <ErrorState error={plan.error} onRetry={plan.reload} />;

  const { track, level, plan: p, review, tasks, resources } = plan.data;
  const levelTasks = tasks.filter((task) => task.recommended);
  const done = new Set(plan.data.done);
  const left = p.steps.filter((step) => !done.has(step.id));
  const doneCount = p.steps.length - left.length;
  const hoursLeft = left.reduce((sum, step) => sum + step.hours, 0);
  const finished = left.length === 0;
  const approvedCount = levelTasks.filter((task) => task.submission?.status === 'approved').length;
  // The server checks the same rule before showing the certificate.
  const earned = finished && approvedCount === levelTasks.length;

  return (
    <div className="page" style={{ '--track-base': track.color }}>
      <header className="page-head page-head--plan">
        <div>
          <h1 className="page-title">{pick(p.title)}</h1>
          <p className="page-lead">{pick(p.summary)}</p>
        </div>
        <div className="page-head__side">
          <LevelBadge level={level} />
          <p className="muted">{t('plan.subtitle', { track: pick(track.short), level: t(`levels.${level}`) })}</p>
        </div>
      </header>

      <div className="plan-layout">
        <div>
          {review.length > 0 && <ReviewSteps steps={review} done={new Set(plan.data.reviewDone)} onSave={save} />}

          <section aria-labelledby="steps-title">
            <div className="steps-head">
              <h2 id="steps-title" className="section__title section__title--sm">
                {t('plan.steps')}
              </h2>
              <div className="steps-head__progress">
                <ProgressRing done={doneCount} total={p.steps.length} />
                <div>
                  <p role="status" aria-live="polite">
                    {t('plan.progress', { n: doneCount, total: p.steps.length })}
                  </p>
                  {hoursLeft > 0 && (
                    <p className="steps-head__time">{t('plan.timeLeft', { time: tn('plan.hours', hoursLeft) })}</p>
                  )}
                </div>
              </div>
            </div>
            {p.steps.some((step) => step.test?.wrong) && <p className="muted plan-order">{t('plan.ordered')}</p>}
            <ol className="line-steps">
              {p.steps.map((step, i) => (
                <PlanStep
                  key={step.id}
                  step={step}
                  marker={i + 1}
                  done={done.has(step.id)}
                  current={step === left[0]}
                  onSave={(...change) => save(step, ...change)}
                />
              ))}
            </ol>
          </section>

          {finished && (
            <div className="plan-finished">
              <span className="plan-finished__icon" aria-hidden="true">
                <CheckIcon />
              </span>
              <div>
                <h3>{t('plan.finishedTitle')}</h3>
                <p>{t(level === 'advanced' ? 'plan.finishedTextTop' : 'plan.finishedText')}</p>
                <div className="plan-finished__actions">
                  <Link to="/tasks" className="btn btn--primary btn--small">
                    {t('celebrate.go.firstApproval')}
                  </Link>
                  {level !== 'advanced' && (
                    <Link to={`/level-test/${track.id}`} className="btn btn--ghost btn--small">
                      {t('plan.retake')}
                    </Link>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        <aside className="plan-side">
          <section className="panel cert-panel" aria-labelledby="cert-title">
            <h2 id="cert-title" className="panel__title">
              {t('certificate.panelTitle')}
            </h2>
            {earned ? (
              <>
                <p>{t('certificate.panelReady')}</p>
                <Link to="/certificate" className="btn btn--primary btn--small">
                  {t('certificate.open')}
                </Link>
              </>
            ) : (
              <>
                <p className="muted">{t('certificate.notYetLead')}</p>
                <ul className="cert-left">
                  <li className={finished ? 'is-done' : ''}>
                    {t('certificate.leftSteps', { n: doneCount, total: p.steps.length })}
                  </li>
                  <li className={approvedCount === levelTasks.length ? 'is-done' : ''}>
                    {t('certificate.leftTasks', { n: approvedCount, total: levelTasks.length })}
                  </li>
                </ul>
              </>
            )}
          </section>

          <section className="panel" aria-labelledby="ptasks-title">
            <h2 id="ptasks-title" className="panel__title">
              {t('plan.tasksForLevel')}
            </h2>
            <ul className="mini-tasks">
              {levelTasks.map((task) => (
                <li key={task.id}>
                  <Link to={`/tasks#${task.id}`}>
                    {t('tasks.number', { n: task.id.split('-t')[1] })}: {pick(task.title)}
                  </Link>
                  <StatusPill status={task.submission?.status} />
                </li>
              ))}
            </ul>
            <Link to="/tasks" className="text-link">
              {t('plan.allTasks')}
            </Link>
          </section>

          <section className="panel" aria-labelledby="res-title">
            <h2 id="res-title" className="panel__title">
              {t('plan.resources')}
            </h2>
            <ul className="resources">
              {resources.map((r) => (
                <li key={r.url}>
                  <a href={r.url} target="_blank" rel="noreferrer" dir="auto">
                    {r.title}
                  </a>
                  <span className="resources__lang">{t(`common.${r.lang}`)}</span>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
