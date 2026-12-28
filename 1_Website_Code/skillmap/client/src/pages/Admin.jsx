import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api, apiDownload } from '../api.js';
import { useLang } from '../i18n/LanguageContext.jsx';
import { textDir } from '../i18n/textDir.js';
import { failureOf, useArrival, useAsync, useTracks } from '../hooks.js';
import EmptyState from '../components/EmptyState.jsx';
import { ErrorState, FormError, Loading } from '../components/States.jsx';
import { LevelBadge, Meter, ScrollBox, StatusPill, TrackChip, trackById } from '../components/Bits.jsx';
import Pager from '../components/Pager.jsx';
import { HardTopics, LevelChart, TrackChart } from '../components/Charts.jsx';
import ContentEditor from '../components/ContentEditor.jsx';
import { ExplainResult } from '../components/CodeExplain.jsx';
import CodeLines from '../components/CodeLines.jsx';
import CodeReview from '../components/CodeReview.jsx';
import AiPanel from '../components/AiPanel.jsx';
import Moderation from '../components/Moderation.jsx';

// Content editing needs the real server; the offline demo shows the other tabs only.
const TABS = [
  'overview',
  'students',
  'submissions',
  'reports',
  ...(import.meta.env.MODE === 'demo' ? [] : ['content']),
];
const STATUSES = ['pending', 'needs_revision', 'approved'];

const STATIONS = ['registered', 'trackQuiz', 'levelTest', 'submitted', 'approved', 'certified'];
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const isQuiet = (s) => s.approved === 0 && Date.now() - new Date(s.lastSeenAt || s.createdAt).getTime() > WEEK_MS;

// How many students reached each station, and where the biggest drop is.
function Funnel({ funnel, quiet, pending, onShowQuiet, resetRequests = 0, onShowResets }) {
  const { t } = useLang();
  const total = funnel.registered;
  let drop = null;
  STATIONS.slice(1).forEach((key, i) => {
    const n = funnel[STATIONS[i]] - funnel[key];
    if (n > 0 && (!drop || n > drop.n)) drop = { n, from: STATIONS[i], to: key };
  });

  return (
    <section className="panel funnel" aria-labelledby="funnel-title">
      <h2 id="funnel-title" className="panel__title">
        {t('admin.funnelTitle')}
      </h2>
      {total === 0 ? (
        <EmptyState compact art="start" text={t('admin.funnelEmpty')} />
      ) : (
        <>
          <p className="muted funnel__lead">{t('admin.funnelLead')}</p>
          <ol className="funnel__list">
            {STATIONS.map((key) => {
              const n = funnel[key];
              const pct = Math.round((n / total) * 100);
              return (
                <li key={key} className={`funnel__row${drop?.to === key ? ' is-drop' : ''}`}>
                  <span className="funnel__name">{t(`admin.funnel.${key}`)}</span>
                  <span className="funnel__bar" aria-hidden="true">
                    <span className="funnel__fill" style={{ inlineSize: `${Math.max(pct, n ? 2 : 0)}%` }} />
                  </span>
                  <span className="funnel__count">
                    <strong>{n}</strong>
                    {key !== 'registered' && <span className="funnel__pct">{t('admin.funnelPct', { pct })}</span>}
                  </span>
                </li>
              );
            })}
          </ol>
          {drop && (
            <p className="funnel__note">
              {t('admin.funnelDrop', {
                from: t(`admin.funnel.${drop.from}`),
                to: t(`admin.funnel.${drop.to}`),
                n: drop.n,
              })}
              {/* Students waiting for a review haven't stopped; say so when that explains the drop. */}
              {drop.to === 'approved' && pending > 0 && ` ${t('admin.funnelPending', { n: pending })}`}
            </p>
          )}
        </>
      )}
      <div className={`quiet${quiet ? ' quiet--some' : ''}`}>
        {quiet ? (
          <>
            <div>
              <p className="quiet__title">{t('admin.quietTitle', { n: quiet })}</p>
              <p className="quiet__text">{t('admin.quietText')}</p>
            </div>
            <button type="button" className="btn btn--small btn--ghost" onClick={onShowQuiet}>
              {t('admin.showQuiet')}
            </button>
          </>
        ) : (
          <p className="quiet__text">{t('admin.quietNone')}</p>
        )}
      </div>
      {resetRequests > 0 && (
        <div className="quiet quiet--some">
          <div>
            <p className="quiet__title">{t('admin.resetTitle', { n: resetRequests })}</p>
            <p className="quiet__text">{t('admin.resetText')}</p>
          </div>
          <button type="button" className="btn btn--small btn--ghost" onClick={onShowResets}>
            {t('admin.showResets')}
          </button>
        </div>
      )}
    </section>
  );
}

function Overview({ tracks, onShowQuiet, onShowResets }) {
  const { t } = useLang();
  const stats = useAsync(() => api('/admin/stats'), []);
  if (stats.loading) return <Loading />;
  if (stats.error) return <ErrorState error={stats.error} onRetry={stats.reload} />;
  const s = stats.data;

  return (
    <>
      <dl className="counts counts--big">
        <div>
          <dt>{t('admin.students')}</dt>
          <dd>{s.students}</dd>
        </div>
        <div>
          <dt>{t('admin.newThisWeek')}</dt>
          <dd>{s.newThisWeek}</dd>
        </div>
        <div>
          <dt>{t('admin.trackQuizzes')}</dt>
          <dd>{s.trackQuizzes}</dd>
        </div>
        <div>
          <dt>{t('admin.levelTests')}</dt>
          <dd>{s.levelTests}</dd>
        </div>
        <div>
          <dt>{t('admin.toReview')}</dt>
          <dd>{s.submissions.pending}</dd>
        </div>
      </dl>

      {s.community && (
        <section className="panel" aria-labelledby="community-stats">
          <h2 id="community-stats" className="panel__title">
            {t('admin.communityTitle')}
          </h2>
          <dl className="counts">
            <div>
              <dt>{t('admin.posts')}</dt>
              <dd>{s.community.posts}</dd>
            </div>
            <div>
              <dt>{t('admin.projects')}</dt>
              <dd>{s.community.projects}</dd>
            </div>
            <div>
              <dt>{t('admin.questions')}</dt>
              <dd>{s.community.questions}</dd>
            </div>
            <div>
              <dt>{t('admin.comments')}</dt>
              <dd>{s.community.comments}</dd>
            </div>
          </dl>
        </section>
      )}
      {s.ai && <AiPanel ai={s.ai} />}

      {s.funnel && (
        <Funnel
          funnel={s.funnel}
          quiet={s.quiet || 0}
          pending={s.submissions.pending}
          onShowQuiet={onShowQuiet}
          resetRequests={s.resetRequests || 0}
          onShowResets={onShowResets}
        />
      )}

      {s.hardTopics && (
        <section className="panel funnel" aria-labelledby="hard-title">
          <h2 id="hard-title" className="panel__title">
            {t('admin.hardTopics.title')}
          </h2>
          <p className="muted funnel__lead">
            {t(s.hardTopics.length ? 'admin.hardTopics.lead' : 'admin.hardTopics.empty')}
          </p>
          <HardTopics tracks={tracks} topics={s.hardTopics} />
        </section>
      )}

      <div className="grid-2">
        <section className="panel" aria-labelledby="rec-title">
          <h2 id="rec-title" className="panel__title">
            {t('admin.chart.tracksTitle')}
          </h2>
          <TrackChart tracks={tracks} chosen={s.chosen} recommended={s.recommended} />
        </section>

        <section className="panel" aria-labelledby="lv-title">
          <h2 id="lv-title" className="panel__title">
            {t('admin.levelsByTrack')}
          </h2>
          <LevelChart tracks={tracks} levelsByTrack={s.levelsByTrack} />
          <details className="chart__table">
            <summary>{t('admin.chart.showTable')}</summary>
            <ScrollBox className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">{t('admin.colTrack')}</th>
                    <th scope="col">{t('levels.beginner')}</th>
                    <th scope="col">{t('levels.intermediate')}</th>
                    <th scope="col">{t('levels.advanced')}</th>
                  </tr>
                </thead>
                <tbody>
                  {tracks.map((tr) => (
                    <tr key={tr.id}>
                      <th scope="row">
                        <TrackChip track={tr} />
                      </th>
                      <td>{s.levelsByTrack[tr.id].beginner}</td>
                      <td>{s.levelsByTrack[tr.id].intermediate}</td>
                      <td>{s.levelsByTrack[tr.id].advanced}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollBox>
          </details>
        </section>
      </div>
    </>
  );
}

function StudentProgress({ student, plan }) {
  const { t, pick, formatDate, formatAgo } = useLang();
  const task = plan?.nextTask;
  return (
    <section className="progress-card" aria-labelledby="progress-title">
      <h3 id="progress-title">{t('admin.progressTitle')}</h3>
      <dl className="progress-card__facts">
        <div>
          <dt>{t('admin.lastSeen')}</dt>
          <dd>
            {formatAgo(student.lastSeenAt || student.createdAt)}
            {isQuiet({ ...student, approved: plan?.tasksApproved ?? 0 }) && (
              <span className="quiet-chip">{t('admin.quietChip')}</span>
            )}
          </dd>
        </div>
        <div>
          <dt>{t('admin.joinedOn')}</dt>
          <dd>{formatDate(student.createdAt)}</dd>
        </div>
        <div>
          <dt>{t('admin.planProgress')}</dt>
          <dd>
            {plan ? (
              <span className="progress-card__steps">
                <Meter
                  value={(plan.stepsDone / plan.stepsTotal) * 100}
                  label={t('admin.planSteps', { n: plan.stepsDone, total: plan.stepsTotal })}
                />
                {t('admin.planSteps', { n: plan.stepsDone, total: plan.stepsTotal })}
              </span>
            ) : (
              t('admin.noPlanYet')
            )}
          </dd>
        </div>
        {plan && (
          <div>
            <dt>{t('admin.nextTask')}</dt>
            <dd>
              {!task
                ? t('admin.allTasksDone')
                : task.status === 'needs_revision'
                  ? t('admin.revisionTask', { task: pick(task.title) })
                  : pick(task.title)}
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}

// Lets the student take this test again before the waiting time is over.
function ReopenTest({ studentId, result, track, onOpened }) {
  const { t, pick } = useLang();
  const [stage, setStage] = useState('idle'); // idle | busy | done
  const [error, setError] = useState(null);

  const run = async () => {
    setStage('busy');
    setError(null);
    try {
      await api(`/admin/students/${studentId}/level-tests/${result.track}/reopen`, { method: 'POST' });
      setStage('done');
      onOpened();
    } catch (err) {
      setError(err);
      setStage('idle');
    }
  };

  if (stage === 'done') {
    return (
      <span className="form-success" role="status">
        {t('admin.reopened')}
      </span>
    );
  }
  if (!result.retakeAt || new Date(result.retakeAt) <= new Date()) return null;
  return (
    <>
      <button type="button" className="link-button" onClick={run} disabled={stage === 'busy'}>
        {t('admin.reopenTest')}
        <span className="sr-only"> ({pick(track?.short)})</span>
      </button>
      <FormError error={error} />
    </>
  );
}

function StudentDetails({ id, tracks, onClose }) {
  const { t, pick, formatDate } = useLang();
  const details = useAsync(() => api(`/admin/students/${id}`), [id]);
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const onReopened = (resultId) =>
    details.setData((d) => ({
      ...d,
      levelResults: d.levelResults.map((r) => (r.id === resultId ? { ...r, retakeAt: null } : r)),
    }));

  return (
    <dialog ref={dialogRef} className="dialog" onClose={onClose} aria-labelledby="student-title">
      <div className="dialog__head">
        <h2 id="student-title">{details.data?.student.name || t('admin.details')}</h2>
        <button type="button" className="btn btn--small btn--ghost" onClick={() => dialogRef.current.close()}>
          {t('admin.close')}
        </button>
      </div>
      {details.loading && <Loading shape="rows" />}
      {details.error && <ErrorState error={details.error} onRetry={details.reload} />}
      {details.data && (
        <div className="dialog__body">
          <p className="muted break" dir="ltr">
            {details.data.student.email}
          </p>
          {details.data.student.university && (
            <p>
              <bdi>{details.data.student.university}</bdi>
            </p>
          )}

          <StudentProgress student={details.data.student} plan={details.data.plan} />

          {details.data.weakTopics?.length > 0 && (
            <>
              <h3>{t('admin.weakTopics')}</h3>
              <ul className="history">
                {details.data.weakTopics.map((topic) => (
                  <li key={`${topic.level}:${topic.step}`}>
                    <span>{pick(topic.title)}</span>
                    <LevelBadge level={topic.level} />
                    <span>{t('admin.hardTopics.wrong', { n: topic.wrong, total: topic.total })}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          <h3>{t('admin.trackHistory')}</h3>
          <ul className="history">
            {details.data.trackResults.map((r) => (
              <li key={r.id}>
                <span>{formatDate(r.createdAt)}</span>
                <TrackChip track={trackById(tracks, r.recommendedTrack)} />
                <span>{t('common.percent', { n: r.scores[0].percent })}</span>
              </li>
            ))}
          </ul>
          {!details.data.trackResults.length && <p className="muted">{t('admin.noAttempts')}</p>}

          <h3>{t('admin.levelHistory')}</h3>
          <ul className="history">
            {details.data.levelResults.map((r) => (
              <li key={r.id}>
                <span>{formatDate(r.createdAt)}</span>
                <TrackChip track={trackById(tracks, r.track)} />
                <LevelBadge level={r.level} />
                <span>{t('common.percent', { n: r.percent })}</span>
                {/* The list is newest first: only the latest attempt of a track can be followed by another. */}
                {details.data.levelResults.find((x) => x.track === r.track) === r && (
                  <ReopenTest
                    studentId={id}
                    result={r}
                    track={trackById(tracks, r.track)}
                    onOpened={() => onReopened(r.id)}
                  />
                )}
              </li>
            ))}
          </ul>
          {!details.data.levelResults.length && <p className="muted">{t('admin.noAttempts')}</p>}

          <h3>{t('admin.tabs.submissions')}</h3>
          <ul className="history">
            {details.data.submissions.map((s) => (
              <li key={s.id}>
                <span>{pick(s.title)}</span>
                {s.review && <span>{t('review.scoreLabel', { n: s.review.score })}</span>}
                {s.explanation?.answeredAt && <span>{t('explain.scoreLabel', { n: s.explanation.score })}</span>}
                {s.link && (
                  <a href={s.link} target="_blank" rel="noreferrer">
                    {t('common.open')}
                  </a>
                )}
                <StatusPill status={s.status} />
              </li>
            ))}
          </ul>
          {!details.data.submissions.length && <p className="muted">{t('admin.noStudentSubmissions')}</p>}

          {details.data.certificates.length > 0 && (
            <>
              <h3>{t('admin.certificates')}</h3>
              <ul className="history">
                {details.data.certificates.map((c) => (
                  <li key={c.code}>
                    <span>{formatDate(c.completedAt)}</span>
                    <TrackChip track={trackById(tracks, c.track)} />
                    <LevelBadge level={c.level} />
                    <Link to={`/verify/${c.code}`} dir="ltr">
                      {c.code}
                    </Link>
                    {c.withdrawn && <span className="muted">{t('admin.certificateOnHold')}</span>}
                  </li>
                ))}
              </ul>
            </>
          )}

          <ResetPassword id={id} />
        </div>
      )}
    </dialog>
  );
}

// Supervisor resets a student's password: a confirm step, then the one-time temporary password.
function ResetPassword({ id }) {
  const { t } = useLang();
  const [stage, setStage] = useState('idle'); // idle | confirm | busy | done
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);

  const run = async () => {
    setStage('busy');
    setError(null);
    try {
      const d = await api(`/admin/students/${id}/reset-password`, { method: 'POST' });
      setPassword(d.temporaryPassword);
      setStage('done');
    } catch (err) {
      setError(err);
      setStage('confirm');
    }
  };

  return (
    <div className="reset-password">
      <h3>{t('admin.resetPassword')}</h3>
      {stage === 'idle' && (
        <button type="button" className="btn btn--small" onClick={() => setStage('confirm')}>
          {t('admin.resetPassword')}
        </button>
      )}
      {(stage === 'confirm' || stage === 'busy') && (
        <>
          <p>{t('admin.resetConfirm')}</p>
          <div className="form__actions">
            <button type="button" className="btn btn--small btn--primary" onClick={run} disabled={stage === 'busy'}>
              {t('admin.resetYes')}
            </button>
            <button
              type="button"
              className="btn btn--small btn--ghost"
              onClick={() => setStage('idle')}
              disabled={stage === 'busy'}
            >
              {t('admin.resetNo')}
            </button>
          </div>
          <FormError error={error} />
        </>
      )}
      {stage === 'done' && (
        <p className="notice notice--ok" role="status">
          {t('admin.resetDone')}{' '}
          <code className="temp-password" dir="ltr">
            {password}
          </code>
        </p>
      )}
    </div>
  );
}

function Students({ tracks, initialQuiet = false, initialReset = false }) {
  const { t, pick, formatAgo } = useLang();
  const [query, setQuery] = useState({ search: '', track: '', quiet: initialQuiet, reset: initialReset, page: 1 });
  const [draft, setDraft] = useState('');
  const [openId, setOpenId] = useState(null);
  const list = useAsync(() => {
    const params = new URLSearchParams();
    if (query.search) params.set('search', query.search);
    if (query.track) params.set('track', query.track);
    if (query.quiet) params.set('quiet', '1');
    if (query.reset) params.set('reset', '1');
    params.set('page', query.page);
    return api(`/admin/students?${params}`);
  }, [query.search, query.track, query.quiet, query.reset, query.page]);

  return (
    <>
      <form
        className="filters"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery((q) => ({ ...q, search: draft.trim(), page: 1 }));
        }}
      >
        <label className="sr-only" htmlFor="student-search">
          {t('admin.search')}
        </label>
        <input
          id="student-search"
          type="search"
          placeholder={t('admin.search')}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <label className="sr-only" htmlFor="student-track">
          {t('admin.colTrack')}
        </label>
        <select
          id="student-track"
          value={query.track}
          onChange={(e) => setQuery((q) => ({ ...q, track: e.target.value, page: 1 }))}
        >
          <option value="">{t('admin.allTracks')}</option>
          {tracks.map((tr) => (
            <option key={tr.id} value={tr.id}>
              {pick(tr.name)}
            </option>
          ))}
        </select>
        <label className="filters__check">
          <input
            type="checkbox"
            checked={query.quiet}
            onChange={(e) => setQuery((q) => ({ ...q, quiet: e.target.checked, page: 1 }))}
          />
          {t('admin.quietOnly')}
        </label>
        <label className="filters__check">
          <input
            type="checkbox"
            checked={query.reset}
            onChange={(e) => setQuery((q) => ({ ...q, reset: e.target.checked, page: 1 }))}
          />
          {t('admin.resetOnly')}
        </label>
      </form>

      {list.loading && <Loading shape="rows" />}
      {list.error && <ErrorState error={list.error} onRetry={list.reload} />}
      {list.data &&
        !list.data.students.length &&
        (query.search || query.track || query.quiet || query.reset ? (
          <EmptyState art="start" title={t('admin.noStudents')} text={t('admin.noStudentsHint')} />
        ) : (
          <EmptyState art="start" title={t('admin.noStudentsYet')} text={t('admin.noStudentsYetHint')} />
        ))}
      {list.data && list.data.students.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t('admin.colName')}</th>
                <th scope="col">{t('admin.colEmail')}</th>
                <th scope="col">{t('admin.colTrack')}</th>
                <th scope="col">{t('admin.colLevel')}</th>
                <th scope="col">{t('admin.colSubmissions')}</th>
                <th scope="col">{t('admin.colLastSeen')}</th>
              </tr>
            </thead>
            <tbody>
              {list.data.students.map((s) => (
                <tr key={s.id}>
                  <th scope="row">
                    <button type="button" className="link-button" onClick={() => setOpenId(s.id)}>
                      {s.name}
                    </button>
                    {s.resetRequestedAt && <span className="quiet-chip">{t('admin.resetChip')}</span>}
                  </th>
                  <td dir="ltr">{s.email}</td>
                  <td>{s.chosenTrack ? <TrackChip track={trackById(tracks, s.chosenTrack)} /> : '—'}</td>
                  <td>{s.level ? <LevelBadge level={s.level} /> : '—'}</td>
                  <td>
                    {s.approved}/{s.submissions}
                  </td>
                  <td>
                    <span className="last-seen">
                      {formatAgo(s.lastSeenAt || s.createdAt)}
                      {isQuiet(s) && <span className="quiet-chip">{t('admin.quietChip')}</span>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.data && (
        <Pager
          page={list.data.page}
          pages={list.data.pages}
          total={list.data.total}
          onChange={(page) => setQuery((q) => ({ ...q, page }))}
          label={t('admin.tabs.students')}
        />
      )}
      {openId && (
        <StudentDetails
          id={openId}
          tracks={tracks}
          onClose={() => {
            setOpenId(null);
            list.refresh(); // a new password there answers the request shown in the list
          }}
        />
      )}
    </>
  );
}

// The code files a student sent, with line numbers, loaded when opened.
function SubmissionCode({ id }) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const files = useAsync(() => (open ? api(`/admin/submissions/${id}/files`) : Promise.resolve(null)), [id, open]);
  return (
    <div className="submission-code">
      <button type="button" className="link-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? t('admin.hideCode') : t('admin.showCode')}
      </button>
      {open && files.loading && <Loading shape="rows" />}
      {open && files.error && <ErrorState error={files.error} onRetry={files.reload} />}
      {open &&
        files.data?.files.map((f) => (
          <details key={f.name} className="code-view" open>
            <summary dir="ltr">{f.name}</summary>
            <CodeLines code={f.content} />
          </details>
        ))}
    </div>
  );
}

function ReviewItem({ sub, task, track, onSaved }) {
  const { t, pick, formatDate } = useLang();
  const [feedback, setFeedback] = useState(sub.feedback || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const save = async (status) => {
    setBusy(true);
    setError(null);
    try {
      const d = await api(`/admin/submissions/${sub.id}`, { method: 'PATCH', body: { status, feedback } });
      onSaved(d.submission);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="task" style={{ '--track-base': track?.color }}>
      <div className="task__head">
        <h2 className="task__title">{task ? pick(task.title) : sub.taskId}</h2>
        <StatusPill status={sub.status} />
      </div>
      <p className="review-meta">
        <TrackChip track={track} />
        <span>
          {t('admin.student')}: {sub.user?.name}
        </span>
        <span>{formatDate(sub.updatedAt)}</span>
      </p>
      {sub.link && (
        <p>
          <a href={sub.link} target="_blank" rel="noreferrer" dir="ltr" className="break">
            {sub.link}
          </a>
        </p>
      )}
      {sub.files?.length > 0 && <SubmissionCode id={sub.id} />}
      {sub.review && (
        <details className="admin-ai">
          <summary>{t('admin.aiScore', { n: sub.review.score })}</summary>
          <CodeReview review={sub.review} />
        </details>
      )}
      {sub.explanation?.answeredAt ? (
        <details className="admin-ai">
          <summary>{t('admin.understanding', { n: sub.explanation.score })}</summary>
          <ExplainResult explanation={sub.explanation} forSupervisor />
        </details>
      ) : (
        sub.review && (
          <p className="admin-ai muted">{t(sub.explanation ? 'admin.explainWaiting' : 'admin.explainNone')}</p>
        )
      )}
      {sub.notes && (
        <p className="muted student-notes">
          {t('admin.notes')}: <span dir={textDir(sub.notes)}>{sub.notes}</span>
        </p>
      )}
      <div className="field">
        <label htmlFor={`fb-${sub.id}`}>{t('tasks.feedback')}</label>
        <textarea
          id={`fb-${sub.id}`}
          rows={2}
          maxLength={1000}
          placeholder={t('admin.feedbackPlaceholder')}
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
        />
      </div>
      <FormError error={error} />
      <div className="row-actions">
        <button type="button" className="btn btn--small btn--primary" disabled={busy} onClick={() => save('approved')}>
          {t('admin.approve')}
        </button>
        <button
          type="button"
          className="btn btn--small btn--ghost"
          disabled={busy}
          onClick={() => save('needs_revision')}
        >
          {t('admin.requestChanges')}
        </button>
      </div>
    </li>
  );
}

function Submissions({ tracks }) {
  const { t, pick } = useLang();
  const { search } = useLocation();
  const [status, setStatus] = useState('pending');
  const [track, setTrack] = useState('');
  const [page, setPage] = useState(1);
  const tasks = useAsync(async () => {
    const all = await Promise.all(tracks.map((tr) => api(`/tracks/${tr.id}/tasks`)));
    return Object.fromEntries(all.flatMap((d) => d.tasks.map((task) => [task.id, task])));
  }, [tracks]);
  const subs = useAsync(() => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (track) params.set('track', track);
    params.set('page', page);
    return api(`/admin/submissions?${params}`);
  }, [status, track, page]);

  // A notification about a new task can come while this list is open. It leads
  // to the tasks that wait, and a reply being written stays as it is.
  useArrival(() => {
    if (!search.includes('tab=submissions')) return;
    setStatus('pending');
    setTrack('');
    setPage(1);
    subs.refresh();
  });

  // A reviewed item leaves the "pending" list straight away.
  const onSaved = (updated) =>
    subs.setData((d) => {
      const submissions = d.submissions
        .map((s) => (s.id === updated.id ? updated : s))
        .filter((s) => !status || s.status === status);
      return { ...d, submissions, total: d.total - (d.submissions.length - submissions.length) };
    });

  // The last one on this page was reviewed, but more are waiting: show those.
  if (subs.data?.total > 0 && !subs.data.submissions.length) {
    if (page > 1) setPage(page - 1);
    else subs.reload();
  }
  const failure = failureOf(subs, tasks);

  return (
    <>
      <div className="filters">
        <label className="sr-only" htmlFor="sub-status">
          {t('admin.allStatuses')}
        </label>
        <select
          id="sub-status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{t('admin.allStatuses')}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="sub-track">
          {t('admin.colTrack')}
        </label>
        <select
          id="sub-track"
          value={track}
          onChange={(e) => {
            setTrack(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{t('admin.allTracks')}</option>
          {tracks.map((tr) => (
            <option key={tr.id} value={tr.id}>
              {pick(tr.name)}
            </option>
          ))}
        </select>
      </div>

      {!failure && (subs.loading || tasks.loading) && <Loading shape="rows" />}
      {failure && <ErrorState {...failure} />}
      {subs.data &&
        tasks.data &&
        !subs.data.submissions.length &&
        (status === 'pending' && !track ? (
          <EmptyState art="done" title={t('admin.allReviewed')} text={t('admin.allReviewedHint')} />
        ) : (
          <EmptyState art="start" title={t('admin.noSubmissions')} />
        ))}
      {subs.data && tasks.data && (
        <ul className="task-list">
          {subs.data.submissions.map((s) => (
            <ReviewItem
              key={s.id}
              sub={s}
              task={tasks.data[s.taskId]}
              track={trackById(tracks, s.track)}
              onSaved={onSaved}
            />
          ))}
        </ul>
      )}
      {subs.data && tasks.data && (
        <Pager
          page={subs.data.page}
          pages={subs.data.pages}
          total={subs.data.total}
          onChange={setPage}
          label={t('admin.tabs.submissions')}
        />
      )}
    </>
  );
}

// All students and their results as a CSV file that opens in Excel.
function ExportButton() {
  const { t, lang } = useLang();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiDownload(`/admin/export.csv?lang=${lang}`, 'skillmap-students.csv');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="page-head__side">
      <button type="button" className="btn btn--ghost btn--small" onClick={download} disabled={busy}>
        {busy ? t('common.loading') : t('admin.exportCsv')}
      </button>
      <FormError error={error} />
    </div>
  );
}

export default function Admin() {
  const { t } = useLang();
  const [tab, setTab] = useState('overview');
  // A notification leads to a tab (/admin?tab=submissions), also when this page is open already.
  const { search, key: arrival } = useLocation();
  const [arrived, setArrived] = useState(null);
  if (arrived !== arrival) {
    setArrived(arrival);
    const asked = new URLSearchParams(search).get('tab');
    if (TABS.includes(asked)) setTab(asked);
  }
  // Set when the supervisor follows "show their names" from the overview.
  const [quietOnly, setQuietOnly] = useState(false);
  // Set when the supervisor follows "show the requests" for new passwords.
  const [resetOnly, setResetOnly] = useState(false);
  const tracks = useTracks();
  // Reports waiting for a decision, for the numbers on the tab.
  const open = useAsync(() => api('/admin/open-reports'), []);
  const waiting = (open.data?.questions || 0) + (open.data?.content || 0);

  if (tracks.loading) return <Loading />;
  if (tracks.error) return <ErrorState error={tracks.error} onRetry={tracks.reload} />;

  return (
    <div className="page page--wide">
      <header className="page-head page-head--plan">
        <h1 className="page-title">{t('admin.title')}</h1>
        <ExportButton />
      </header>
      <div className="tabs" role="tablist" aria-label={t('admin.title')}>
        {TABS.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`tab-${key}`}
            aria-selected={tab === key}
            aria-controls={`panel-${key}`}
            className="tabs__tab"
            onClick={() => {
              setQuietOnly(false);
              setResetOnly(false);
              setTab(key);
            }}
          >
            {t(`admin.tabs.${key}`)}
            {key === 'reports' && waiting > 0 && <span className="segmented__count">{waiting}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="tabs__panel">
        {tab === 'overview' && (
          <Overview
            tracks={tracks.data}
            onShowQuiet={() => {
              setQuietOnly(true);
              setTab('students');
            }}
            onShowResets={() => {
              setResetOnly(true);
              setTab('students');
            }}
          />
        )}
        {tab === 'students' && <Students tracks={tracks.data} initialQuiet={quietOnly} initialReset={resetOnly} />}
        {tab === 'submissions' && <Submissions tracks={tracks.data} />}
        {tab === 'reports' && (
          <Moderation
            tracks={tracks.data}
            counts={open.data}
            canEditBank={TABS.includes('content')}
            onChange={open.refresh}
          />
        )}
        {tab === 'content' && <ContentEditor tracks={tracks.data} />}
      </div>
    </div>
  );
}
