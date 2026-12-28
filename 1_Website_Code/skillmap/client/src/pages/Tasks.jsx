import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../api.js';
import { useLang } from '../i18n/LanguageContext.jsx';
import { textDir } from '../i18n/textDir.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { useArrival, useAsync } from '../hooks.js';
import EmptyState from '../components/EmptyState.jsx';
import { ErrorState, FormError, Loading } from '../components/States.jsx';
import { LevelBadge, Rich, StatusPill } from '../components/Bits.jsx';
import AiWorking from '../components/AiWorking.jsx';
import CodeExplain from '../components/CodeExplain.jsx';
import CodeReview from '../components/CodeReview.jsx';
import { markRepliesSeen } from '../notifications.js';

const LEVEL_ORDER = ['beginner', 'intermediate', 'advanced'];

// Code files a student can send with a task (the server checks the same rules).
const CODE_EXTENSIONS =
  'html htm css scss js jsx mjs ts tsx vue json py ipynb java kt c cpp h cs php rb go swift dart sql md txt xml svg yml yaml sh'.split(
    ' '
  );
const MAX_CODE_FILES = 8;
const MAX_FILE_CHARS = 100_000;
const MAX_CODE_CHARS = 150_000;
const PASTE_NAME = { frontend: 'index.html', backend: 'server.js', data: 'analysis.sql', uiux: 'notes.md' };

const isGithub = (link) => /^https?:\/\/(www\.)?github\.com\/[^/]+\/[^/]+/.test(link || '');

// Reads the chosen files as text and keeps the ones the server accepts.
function CodeFiles({ id, files, setFiles }) {
  const { t, tn } = useLang();
  const [problem, setProblem] = useState('');

  const pick = async (event) => {
    const chosen = [...event.target.files];
    event.target.value = '';
    setProblem('');
    const next = [...files];
    for (const file of chosen) {
      const ext = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : '';
      if (!CODE_EXTENSIONS.includes(ext) || file.size > MAX_FILE_CHARS * 4) {
        setProblem(t('tasks.codeFileBad', { name: file.name }));
        continue;
      }
      const content = await file.text();
      if (!content.trim() || content.length > MAX_FILE_CHARS || content.includes('\u0000')) {
        setProblem(t(content.trim() ? 'tasks.codeFileBad' : 'tasks.codeFileEmpty', { name: file.name }));
        continue;
      }
      // Choosing a file again puts its new version in its place.
      const same = next.findIndex((f) => f.name === file.name);
      if (same >= 0) next[same] = { name: file.name, content };
      else if (next.length < MAX_CODE_FILES) next.push({ name: file.name, content });
      else {
        setProblem(t('errors.CODE_TOO_MANY'));
        break;
      }
    }
    if (next.reduce((sum, f) => sum + f.content.length, 0) > MAX_CODE_CHARS) {
      setProblem(t('errors.CODE_TOO_LARGE'));
      return;
    }
    setFiles(next);
  };

  return (
    <div className="code-files">
      <label htmlFor={id} className="btn btn--small btn--ghost">
        {t('tasks.addCode')}
      </label>
      <input
        id={id}
        type="file"
        multiple
        className="sr-only"
        accept={CODE_EXTENSIONS.map((e) => `.${e}`).join(',')}
        onChange={pick}
      />
      {files.length > 0 && (
        <ul className="code-files__list">
          {files.map((f) => (
            <li key={f.name}>
              <code dir="ltr">{f.name}</code>
              <span className="muted">{tn('tasks.lines', f.content.split('\n').length)}</span>
              <button
                type="button"
                className="link-button link-button--danger"
                onClick={() => setFiles(files.filter((x) => x !== f))}
              >
                {t('community.delete')}
                <span className="sr-only"> {f.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {problem && (
        <p className="form-error" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

// `ai` is false on a server without the AI: nothing here speaks of its review then.
function TaskItem({ task, trackId, ai, recommended, onSaved, onExplained, startOpen }) {
  const { t, pick, lang } = useLang();
  const sub = task.submission;
  const [open, setOpen] = useState(startOpen || false);
  const [link, setLink] = useState(sub?.link || '');
  const [notes, setNotes] = useState(sub?.notes || '');
  const [files, setFiles] = useState([]);
  // Uploaded code stays with the task until it is replaced or removed here.
  const [dropCode, setDropCode] = useState(false);
  const keptCode = !dropCode && sub?.codeSource === 'upload' ? sub.files : [];
  const [pasting, setPasting] = useState(false);
  const [pasteName, setPasteName] = useState(PASTE_NAME[trackId] || 'code.txt');
  const [pasteCode, setPasteCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState(null);
  const askedRef = useRef(0);

  // Code to read, in files or in a GitHub repository, that has no review yet.
  const canReview = (s) => !!s && !s.review && (s.files?.length > 0 || isGithub(s.link));

  // Asks the AI to read the code that was sent (it takes a few seconds).
  const review = async (submission) => {
    // Sending new code asks again; what comes back about the old code is left out.
    const turn = (askedRef.current += 1);
    const isLatest = () => turn === askedRef.current;
    setReviewing(true);
    setReviewError(null);
    try {
      const d = await api(`/submissions/${submission.id}/ai-review`, { method: 'POST', body: { lang } });
      if (isLatest()) onSaved(task.id, d.submission ?? { ...submission, review: d.review });
    } catch (err) {
      if (isLatest()) setReviewError(err);
    } finally {
      if (isLatest()) setReviewing(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(false);
    const code =
      pasting && pasteCode.trim() ? [...files, { name: pasteName.trim() || 'code.txt', content: pasteCode }] : files;
    try {
      const d = await api(`/tasks/${task.id}/submissions`, {
        method: 'POST',
        body: { link, notes, files: code.length || dropCode ? code : undefined },
      });
      onSaved(task.id, d.submission);
      setDone(true);
      setFiles([]);
      setDropCode(false);
      setPasteCode('');
      setOpen(false);
      if (d.ai !== false && canReview(d.submission)) review(d.submission);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li id={task.id} className={`task${recommended ? ' is-recommended' : ''}`}>
      <p className="task__num">{t('tasks.number', { n: task.id.split('-t')[1] })}</p>
      <div className="task__head">
        <h3 className="task__title">
          <Rich text={pick(task.title)} />
        </h3>
        <div className="task__pills">
          {sub && sub.seenByStudent === false && <span className="new-reply">{t('tasks.newReply')}</span>}
          <StatusPill status={sub?.status} />
        </div>
      </div>
      {recommended && <p className="task__flag">{t('tasks.recommended')}</p>}
      <p>
        <Rich text={pick(task.description)} />
      </p>
      <p className="task__deliverable">
        <strong>{t('tasks.deliverable')}:</strong> <Rich text={pick(task.deliverable)} />
      </p>

      {sub?.feedback && (
        <div className={`feedback feedback--${sub.status}`}>
          <strong>{t('tasks.feedback')}</strong>
          <p dir={textDir(sub.feedback)}>{sub.feedback}</p>
        </div>
      )}

      {sub?.files?.length > 0 && (
        <p className="task__code">
          {t(sub.codeSource === 'github' ? 'tasks.codeFromGithub' : 'tasks.codeSent')}{' '}
          {sub.files.map((f) => (
            <code key={f.name} dir="ltr">
              {f.name}
            </code>
          ))}
        </p>
      )}
      {done && !open && (
        <p className="form-success" role="status">
          {t('tasks.submitted')}
        </p>
      )}
      {sub?.review && <CodeReview review={sub.review} />}
      {sub?.review && sub.files.length > 0 && (
        <CodeExplain submission={sub} onChange={(submission) => onExplained(task.id, submission)} />
      )}
      {reviewing && <AiWorking>{t('tasks.reviewing')}</AiWorking>}
      {ai && canReview(sub) && !reviewing && (
        <div className="task__ai">
          {reviewError?.code === 'AI_DISABLED' ? (
            <p className="muted">{t('tasks.reviewOff')}</p>
          ) : (
            <>
              <FormError error={reviewError} />
              <button type="button" className="btn btn--small btn--primary" onClick={() => review(sub)}>
                {t('tasks.getReview')}
              </button>
            </>
          )}
        </div>
      )}

      {!open && (
        <button type="button" className="btn btn--small btn--ghost" onClick={() => setOpen(true)}>
          {sub ? t('tasks.resubmit') : t('tasks.submit')}
        </button>
      )}

      {open && (
        <form className="form task__form" onSubmit={submit} noValidate>
          <p className="field__hint">{t(ai ? 'tasks.howToSend' : 'tasks.howToSendNoAi')}</p>
          <div className="field">
            <label htmlFor={`${task.id}-link`}>{t('tasks.link')}</label>
            <input
              id={`${task.id}-link`}
              type="url"
              dir="ltr"
              inputMode="url"
              placeholder={t('tasks.linkPlaceholder')}
              value={link}
              onChange={(e) => setLink(e.target.value)}
            />
          </div>
          <fieldset className="field code-box">
            <legend>{t('tasks.codeLabel')}</legend>
            <p className="field__hint">{t(ai ? 'tasks.codeHint' : 'tasks.codeHintNoAi')}</p>
            {keptCode.length > 0 && (
              <p className="code-box__kept">
                {t(files.length || pasteCode.trim() ? 'tasks.codeReplaced' : 'tasks.codeKept')}{' '}
                {keptCode.map((f) => (
                  <code key={f.name} dir="ltr">
                    {f.name}
                  </code>
                ))}{' '}
                <button type="button" className="link-button link-button--danger" onClick={() => setDropCode(true)}>
                  {t('tasks.removeCode')}
                </button>
              </p>
            )}
            <CodeFiles id={`${task.id}-files`} files={files} setFiles={setFiles} />
            <button type="button" className="link-button" aria-expanded={pasting} onClick={() => setPasting(!pasting)}>
              {pasting ? t('tasks.hidePaste') : t('tasks.pasteCode')}
            </button>
            {pasting && (
              <div className="code-box__paste">
                <label htmlFor={`${task.id}-paste-name`}>{t('tasks.fileName')}</label>
                <input
                  id={`${task.id}-paste-name`}
                  dir="ltr"
                  value={pasteName}
                  onChange={(e) => setPasteName(e.target.value)}
                />
                <label htmlFor={`${task.id}-paste`}>{t('tasks.pasteLabel')}</label>
                <textarea
                  id={`${task.id}-paste`}
                  rows={8}
                  dir="ltr"
                  className="code-input"
                  spellCheck={false}
                  value={pasteCode}
                  onChange={(e) => setPasteCode(e.target.value)}
                />
              </div>
            )}
          </fieldset>
          <div className="field">
            <label htmlFor={`${task.id}-notes`}>
              {t('tasks.notes')} ({t('common.optional')})
            </label>
            <textarea
              id={`${task.id}-notes`}
              rows={3}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <FormError error={error} />
          <button type="submit" className="btn btn--primary" disabled={busy}>
            {sub ? t('tasks.resubmit') : t('tasks.submit')}
          </button>
        </form>
      )}
    </li>
  );
}

export default function Tasks() {
  const { t, pick } = useLang();
  const { user } = useAuth();
  const { hash, key } = useLocation();
  const trackId = user.chosenTrack;
  const data = useAsync(async () => {
    if (!trackId) return null;
    const [tasks, progress] = await Promise.all([api(`/tracks/${trackId}/tasks`), api('/me/progress')]);
    return { ...tasks, level: progress.levelResults[trackId]?.level || null };
  }, [trackId]);

  // A notification about a reviewed task can come while the tasks are open.
  useArrival(data.refresh);

  const loaded = !!data.data;
  useEffect(() => {
    if (hash && loaded) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [hash, key, loaded]);

  // Opening the tasks counts as reading the replies. The "new reply" labels stay
  // visible for this visit because they come from the data loaded above.
  const hasUnseen = !!data.data?.tasks?.some((task) => task.submission?.seenByStudent === false);
  useEffect(() => {
    if (hasUnseen) markRepliesSeen();
  }, [hasUnseen]);

  if (!trackId) {
    return (
      <div className="page page--narrow">
        <h1 className="page-title">{t('tasks.title')}</h1>
        <EmptyState art="start" text={t('tasks.noTrack')}>
          <Link to="/track-quiz" className="btn btn--primary">
            {t('dashboard.startQuiz')}
          </Link>
        </EmptyState>
      </div>
    );
  }
  if (data.loading) return <Loading />;
  if (data.error) return <ErrorState error={data.error} onRetry={data.reload} />;

  const { track, tasks, level, ai = true } = data.data;

  const onSaved = (taskId, submission) =>
    data.setData((d) => ({ ...d, tasks: d.tasks.map((x) => (x.id === taskId ? { ...x, submission } : x)) }));

  // Takes only the questions or the marks, and only if they are about the code
  // that is there now: the task may have been sent again meanwhile.
  const onExplained = (taskId, { codeVersion, explanation }) =>
    data.setData((d) => ({
      ...d,
      tasks: d.tasks.map((x) =>
        x.id === taskId && x.submission?.codeVersion === codeVersion
          ? { ...x, submission: { ...x.submission, explanation } }
          : x
      ),
    }));

  return (
    <div className="page" style={{ '--track-base': track.color }}>
      <header className="page-head">
        <h1 className="page-title">
          {t('tasks.title')}: {pick(track.short)}
        </h1>
        <p className="page-lead">{t(ai ? 'tasks.lead' : 'tasks.leadNoAi')}</p>
      </header>

      {LEVEL_ORDER.map((lv) => (
        <section key={lv} className="task-group" aria-labelledby={`lv-${lv}`}>
          <h2 id={`lv-${lv}`} className="task-group__title">
            <LevelBadge level={lv} />
          </h2>
          <ul className="task-list">
            {tasks
              .filter((task) => task.level === lv)
              .map((task) => (
                <TaskItem
                  key={task.id}
                  task={task}
                  trackId={trackId}
                  ai={ai}
                  recommended={task.level === level}
                  onSaved={onSaved}
                  onExplained={onExplained}
                  startOpen={hash === `#${task.id}`}
                />
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
