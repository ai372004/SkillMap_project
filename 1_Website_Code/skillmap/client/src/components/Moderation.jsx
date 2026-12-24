import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useLang } from '../i18n/LanguageContext.jsx';
import { textDir } from '../i18n/textDir.js';
import { useAsync, useTimeAgo } from '../hooks.js';
import { ErrorState, FormError, Loading } from './States.jsx';
import { TrackChip, trackById } from './Bits.jsx';
import EmptyState from './EmptyState.jsx';
import Markdown from './Markdown.jsx';
import Pager from './Pager.jsx';
import QuestionCard from './QuestionCard.jsx';

// The supervisor's "Reports" tab: questions students say are wrong, reported
// posts and comments, and a look through the questions the AI writes.

// One paged list from the API (`field` names it in the answer), with its
// loading, error and empty states. `children` draws one item.
function PagedList({ url, field, empty, label, children }) {
  const [page, setPage] = useState(1);
  const list = useAsync(() => api(`${url}${url.includes('?') ? '&' : '?'}page=${page}&pageSize=10`), [url, page]);
  if (list.loading) return <Loading shape="rows" />;
  if (list.error) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (!list.data.total) return <EmptyState art="done" title={empty} />;
  const items = list.data[field];
  // An item that was decided on leaves the list; after the last one on a page, show the page before.
  const onDone = () => (items.length === 1 && page > 1 ? setPage(page - 1) : list.reload());
  return (
    <>
      <ul className="task-list">{items.map((item) => children(item, onDone))}</ul>
      <Pager page={list.data.page} pages={list.data.pages} total={list.data.total} onChange={setPage} label={label} />
    </>
  );
}

function QuestionReport({ report, track, canEditBank, onDone }) {
  const { t } = useLang();
  const timeAgo = useTimeAgo();
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const decide = async (accepted) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/admin/question-reports/${report.id}`, { method: 'PATCH', body: { accepted, reply } });
      onDone();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <li className="task" style={{ '--track-base': track?.color }}>
      <p className="review-meta">
        <TrackChip track={track} />
        <span>
          {t('admin.student')}: {report.student}
        </span>
        <span>{t(`reports.source.${report.source}`)}</span>
        <span>{timeAgo(report.createdAt)}</span>
      </p>
      {report.note && (
        <blockquote className="report-note" dir={textDir(report.note)}>
          {report.note}
        </blockquote>
      )}
      <QuestionCard question={report.question} chosen={report.chosen} />
      <div className="field">
        <label htmlFor={`reply-${report.id}`}>
          {t('reports.reply')} ({t('common.optional')})
        </label>
        <input
          id={`reply-${report.id}`}
          maxLength={500}
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          dir={textDir(reply)}
        />
      </div>
      <FormError error={error} />
      <p className="field__hint">
        {t('reports.acceptHint')}
        {report.source === 'bank' && canEditBank && ` ${t('reports.acceptBankHint')}`}
      </p>
      <div className="row-actions">
        <button type="button" className="btn btn--small btn--primary" disabled={busy} onClick={() => decide(true)}>
          {t('reports.accept')}
        </button>
        <button type="button" className="btn btn--small btn--ghost" disabled={busy} onClick={() => decide(false)}>
          {t('reports.reject')}
        </button>
      </div>
    </li>
  );
}

function ContentReport({ item, onDone }) {
  const { t, tn } = useLang();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const { postId, commentId } = item;

  const act = async (run) => {
    setBusy(true);
    setError(null);
    try {
      await run();
      onDone();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  const keep = () => act(() => api('/admin/content-reports/keep', { method: 'POST', body: { postId, commentId } }));
  const remove = () => {
    if (!window.confirm(t(commentId ? 'community.confirmDeleteComment' : 'community.confirmDeletePost'))) return;
    act(() => api(commentId ? `/community/comments/${commentId}` : `/community/posts/${postId}`, { method: 'DELETE' }));
  };

  return (
    <li className="task">
      <div className="task__head">
        <h2 className="task__title" dir={textDir(item.title)}>
          <Link to={`/community/${postId}${commentId ? `#comment-${commentId}` : ''}`}>{item.title}</Link>
        </h2>
        <span className="status status--needs_revision">{tn('reports.count', item.count)}</span>
      </div>
      <p className="review-meta">
        <span>{t(commentId ? 'reports.commentBy' : 'reports.postBy', { name: item.author })}</span>
      </p>
      {item.body && <Markdown text={item.body} className="report-body" />}
      <ul className="report-reasons">
        {item.reports.map((r, i) => (
          <li key={i}>
            <strong>{t(`report.reasons.${r.reason}`)}</strong>
            {r.note && (
              <>
                : <span dir={textDir(r.note)}>{r.note}</span>
              </>
            )}
          </li>
        ))}
      </ul>
      <FormError error={error} />
      <div className="row-actions">
        <button type="button" className="btn btn--small btn--ghost" disabled={busy} onClick={keep}>
          {t('reports.keep')}
        </button>
        <button type="button" className="btn btn--small btn--danger" disabled={busy} onClick={remove}>
          {t(commentId ? 'reports.removeComment' : 'reports.removePost')}
        </button>
      </div>
    </li>
  );
}

const VIEWS = ['questions', 'content', 'ai'];

export default function Moderation({ tracks, counts, canEditBank, onChange }) {
  const { t, pick } = useLang();
  const [view, setView] = useState('questions');
  const [track, setTrack] = useState('');

  return (
    <>
      <div className="segmented reports__views" role="group" aria-label={t('admin.tabs.reports')}>
        {VIEWS.map((v) => (
          <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
            {t(`reports.views.${v}`)}
            {counts?.[v] > 0 && <span className="segmented__count">{counts[v]}</span>}
          </button>
        ))}
      </div>
      <p className="muted">{t(`reports.about.${view}`)}</p>

      {view === 'questions' && (
        <PagedList
          key="questions"
          url="/admin/question-reports"
          field="reports"
          empty={t('reports.noQuestions')}
          label={t('reports.views.questions')}
        >
          {(r, onDone) => (
            <QuestionReport
              key={r.id}
              report={r}
              track={trackById(tracks, r.question.track)}
              canEditBank={canEditBank}
              onDone={() => {
                onDone();
                onChange();
              }}
            />
          )}
        </PagedList>
      )}
      {view === 'content' && (
        <PagedList
          key="content"
          url="/admin/content-reports"
          field="items"
          empty={t('reports.noContent')}
          label={t('reports.views.content')}
        >
          {(item, onDone) => (
            <ContentReport
              key={`${item.postId}-${item.commentId}`}
              item={item}
              onDone={() => {
                onDone();
                onChange();
              }}
            />
          )}
        </PagedList>
      )}
      {view === 'ai' && (
        <>
          <div className="filters">
            <label className="sr-only" htmlFor="ai-track">
              {t('admin.colTrack')}
            </label>
            <select id="ai-track" value={track} onChange={(e) => setTrack(e.target.value)}>
              <option value="">{t('admin.allTracks')}</option>
              {tracks.map((tr) => (
                <option key={tr.id} value={tr.id}>
                  {pick(tr.name)}
                </option>
              ))}
            </select>
          </div>
          <PagedList
            key={`ai-${track}`}
            url={`/admin/ai-questions${track ? `?track=${track}` : ''}`}
            field="questions"
            empty={t('reports.noAi')}
            label={t('reports.views.ai')}
          >
            {(q) => (
              <li key={q.id} className="task" style={{ '--track-base': trackById(tracks, q.track)?.color }}>
                <p className="review-meta">
                  <TrackChip track={trackById(tracks, q.track)} />
                  {q.voided && <span className="status status--needs_revision">{t('levelResult.voided')}</span>}
                </p>
                <QuestionCard question={q} chosen={q.chosen} />
              </li>
            )}
          </PagedList>
        </>
      )}
    </>
  );
}
