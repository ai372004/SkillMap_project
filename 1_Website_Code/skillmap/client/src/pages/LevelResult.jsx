import { useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useLang } from '../i18n/LanguageContext.jsx';
import { textDir } from '../i18n/textDir.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { failureOf, useArrival, useAsync, useTracks } from '../hooks.js';
import { ErrorState, FormError, Loading } from '../components/States.jsx';
import { LevelBadge, Meter, Rich, latinProps, trackById } from '../components/Bits.jsx';
import CountUp from '../components/CountUp.jsx';
import NotFound from './NotFound.jsx';

// "This question is wrong": sent to the supervisor, who can take the question
// out of the score. Afterwards it shows what became of the report.
function QuestionReport({ resultId, questionId, report, onReported }) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (report) {
    return (
      <p className={`question-report question-report--${report.status}`} role="status">
        {t(`levelResult.report.${report.status}`)}
        {report.reply && (
          <>
            {' '}
            <span dir={textDir(report.reply)}>«{report.reply}»</span>
          </>
        )}
      </p>
    );
  }
  if (!open) {
    return (
      <button type="button" className="link-button question-report__open" onClick={() => setOpen(true)}>
        {t('levelResult.report.ask')}
      </button>
    );
  }
  const send = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const d = await api('/me/question-reports', { method: 'POST', body: { resultId, questionId, note } });
      onReported(d.report);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <form className="report" onSubmit={send}>
      <label htmlFor={`report-${questionId}`}>{t('levelResult.report.why')}</label>
      <textarea
        id={`report-${questionId}`}
        rows={2}
        maxLength={500}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        dir={textDir(note)}
      />
      <FormError error={error} />
      <div className="composer__buttons">
        <button type="button" className="btn btn--small btn--ghost" onClick={() => setOpen(false)}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="btn btn--small btn--primary" disabled={busy}>
          {t('report.send')}
        </button>
      </div>
    </form>
  );
}

// The topics the student got wrong, each a step of the plans. The ones of their
// level and below are where their plan starts; the rest come in later levels.
const LEVEL_ORDER = ['beginner', 'intermediate', 'advanced'];

function WeakTopics({ topics, level, toPlan }) {
  const { t, pick } = useLang();
  const isLater = (topic) => LEVEL_ORDER.indexOf(topic.level) > LEVEL_ORDER.indexOf(level);
  const now = topics.filter((topic) => !isLater(topic));
  const later = topics.filter(isLater);
  if (!topics.length) return null;
  return (
    <section aria-labelledby="topics-title">
      <h2 id="topics-title" className="section__title section__title--sm">
        {t('levelResult.topics')}
      </h2>
      {now.length > 0 && (
        <>
          {toPlan && <p className="muted">{t('levelResult.topicsLead')}</p>}
          <ul className="weak-topics">
            {now.map((topic) => (
              <li key={`${topic.level}:${topic.step}`}>
                <span className="weak-topics__title">{pick(topic.title)}</span>
                <LevelBadge level={topic.level} />
                <span className="step-note step-note--weak">
                  {t('plan.testWrong', { n: topic.wrong, total: topic.total })}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {later.length > 0 && (
        <p className="muted">
          {t('levelResult.topicsLater', {
            list: later.map((topic) => pick(topic.title)).join(t('common.listSeparator')),
          })}
        </p>
      )}
    </section>
  );
}

export default function LevelResult() {
  const { track: trackId } = useParams();
  const { t, pick, formatDate } = useLang();
  const { user } = useAuth();
  const location = useLocation();
  // A reply about an earlier attempt links to that attempt; otherwise it is the latest one.
  const [params] = useSearchParams();
  const attempt = params.get('attempt');
  // Right after the test the result is already here; the saved review (which
  // also works on any later visit) follows and takes its place.
  const fresh = !attempt && location.state?.result?.track === trackId ? location.state : null;
  const saved = useAsync(
    () => api(`/me/level-results/${trackId}/review${attempt ? `?attempt=${encodeURIComponent(attempt)}` : ''}`),
    [trackId, attempt]
  );
  useArrival(saved.refresh);
  const tracks = useTracks();

  if ((saved.loading && !fresh) || tracks.loading) return <Loading />;
  const track = trackById(tracks.data, trackId);
  if (tracks.data && !track) return <NotFound title={t('errors.UNKNOWN_TRACK')} />;
  const failure = failureOf(tracks, fresh ? {} : saved);
  if (failure) return <ErrorState {...failure} />;

  const result = saved.data?.result ?? fresh?.result;
  const questions = saved.data?.result
    ? saved.data.review
    : (fresh?.review ?? []).map((r) => ({ ...fresh.questions.find((q) => q.id === r.id), ...r }));
  const reports = saved.data?.reports ?? {};
  const voided = questions.filter((q) => q.voided).length;
  const onReported = (report) =>
    saved.setData((d) => ({ ...d, reports: { ...d.reports, [report.questionId]: report } }));
  if (!result) {
    return (
      <div className="page page--narrow">
        <h1 className="page-title">{t('levelResult.title', { track: pick(track.name) })}</h1>
        <p>{t('levelResult.none')}</p>
        <Link to={`/level-test/${trackId}`} className="btn btn--primary">
          {t('dashboard.startLevel')}
        </Link>
      </div>
    );
  }

  const isEarlier = saved.data?.latest === false;
  const isChosen = user.chosenTrack === trackId;
  const retakeLocked = result.retakeAt && new Date(result.retakeAt) > new Date();

  return (
    <div className="page page--narrow" style={{ '--track-base': track.color }}>
      <header className="page-head">
        <h1 className="page-title">{t('levelResult.title', { track: pick(track.name) })}</h1>
        {isEarlier && (
          <p className="page-lead">
            {t('levelResult.earlier', { date: formatDate(result.createdAt) })}{' '}
            <Link to={`/level-result/${trackId}`} className="text-link">
              {t('levelResult.openLatest')}
            </Link>
          </p>
        )}
      </header>

      <section className="result-hero result-hero--reveal">
        <LevelBadge level={result.level} />
        <p className="result-hero__score result-hero__score--big">
          <CountUp value={result.percent} format={(n) => t('common.percent', { n })} delay={200} />
        </p>
        <Meter value={result.percent} color={track.color} reveal delay={200} />
        <p className="result-hero__text">
          {t('levelResult.correct', { c: result.correctCount, t: result.total })}
          <br />
          {t('levelResult.weighted', { s: result.weightedScore, m: result.maxScore })}
        </p>
        {voided > 0 && <p className="ai-badge">{t('levelResult.voidedNote', { n: voided })}</p>}
      </section>

      {result.byDifficulty && (
        <section aria-labelledby="diff-title">
          <h2 id="diff-title" className="section__title section__title--sm">
            {t('levelResult.byDifficulty')}
          </h2>
          <dl className="counts">
            {['easy', 'medium', 'hard'].map((d) => (
              <div key={d}>
                <dt>{t(`difficulty.${d}`)}</dt>
                <dd>
                  {result.byDifficulty[d]?.correct ?? 0}/{result.byDifficulty[d]?.total ?? 0}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <WeakTopics topics={saved.data?.topics ?? []} level={result.level} toPlan={!isEarlier && isChosen} />

      {!isEarlier && (
        <div className="page-actions">
          {isChosen && (
            <Link to="/plan" className="btn btn--primary">
              {t('levelResult.openPlan')}
            </Link>
          )}
          {retakeLocked ? (
            <p className="muted">{t('levelResult.retakeOn', { date: formatDate(result.retakeAt) })}</p>
          ) : (
            <Link to={`/level-test/${trackId}`} className="btn btn--ghost">
              {t('levelResult.retake')}
            </Link>
          )}
        </div>
      )}

      <section aria-labelledby="review-title" className="review">
        <h2 id="review-title" className="section__title section__title--sm">
          {t('levelResult.review')}
        </h2>
        <ol className="review__list">
          {questions.map((q) => {
            const optionText = (id) => pick(q.options.find((o) => o.id === id)?.text);
            return (
              <li
                key={q.id}
                className={`review__item ${q.voided ? 'is-voided' : q.isCorrect ? 'is-right' : 'is-wrong'}`}
              >
                <details>
                  <summary>
                    <span className="review__mark" aria-hidden="true">
                      {q.voided ? '–' : q.isCorrect ? '✓' : '✗'}
                    </span>
                    <span>
                      <Rich text={pick(q.q)} />
                      {q.voided && <span className="review__voided">{t('levelResult.voided')}</span>}
                    </span>
                  </summary>
                  <dl>
                    <div>
                      <dt>{t('levelResult.yourAnswer')}</dt>
                      <dd>
                        <span {...latinProps(optionText(q.chosen))}>
                          <Rich text={optionText(q.chosen)} />
                        </span>
                      </dd>
                    </div>
                    {(!q.isCorrect || q.changed) && (
                      <div>
                        <dt>{t('levelResult.rightAnswer')}</dt>
                        <dd>
                          <span {...latinProps(optionText(q.correct))}>
                            <Rich text={optionText(q.correct)} />
                          </span>
                        </dd>
                      </div>
                    )}
                  </dl>
                  <p className="review__explain">
                    <Rich text={pick(q.explain)} />
                  </p>
                  {q.changed && <p className="muted">{t('levelResult.changed')}</p>}
                  {saved.data?.result && (
                    <QuestionReport
                      resultId={result.id}
                      questionId={q.id}
                      report={reports[q.id]}
                      onReported={onReported}
                    />
                  )}
                </details>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
