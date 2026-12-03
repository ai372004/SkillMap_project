import { useState } from 'react';
import { api } from '../api.js';
import { useLang } from '../i18n/LanguageContext.jsx';
import { useAsync } from '../hooks.js';
import { ErrorState, FormError, Loading } from './States.jsx';
import { LevelBadge } from './Bits.jsx';

// The supervisor's content editor: level test questions, tasks, plan steps
// and resources of each track. Every save goes to the database, and the
// server answers with the track's updated content, shown right away.
const SECTIONS = ['questions', 'tasks', 'steps', 'resources'];
const DIFFICULTIES = ['easy', 'medium', 'hard'];
const LEVEL_IDS = ['beginner', 'intermediate', 'advanced'];
const OPTION_KEYS = ['a', 'b', 'c', 'd'];
const MIN_PER_DIFFICULTY = 5;

const blank = () => ({ ar: '', en: '' });

// One text in both languages, side by side.
function Pair({ label, name, value, onChange, area = false, errors }) {
  const { t } = useLang();
  const Input = area ? 'textarea' : 'input';
  return (
    <fieldset className="pair">
      <legend>{label}</legend>
      {['ar', 'en'].map((l) => (
        <label key={l} className={`field${errors.includes(`${name}.${l}`) ? ' has-error' : ''}`}>
          <span className="pair__lang">{t(`admin.content.lang.${l}`)}</span>
          <Input
            dir={l === 'ar' ? 'rtl' : 'ltr'}
            value={value[l]}
            rows={area ? 3 : undefined}
            aria-invalid={errors.includes(`${name}.${l}`)}
            onChange={(e) => onChange({ ...value, [l]: e.target.value })}
          />
        </label>
      ))}
    </fieldset>
  );
}

// Runs a save and keeps its error and the fields the server refused.
function useSave(onSaved) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (path, method, body) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api(path, { method, body });
      onSaved(res);
      return true;
    } catch (err) {
      setError(err);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, fields: error?.details?.fields || [], run, clear: () => setError(null) };
}

function FormButtons({ busy, onCancel }) {
  const { t } = useLang();
  return (
    <div className="editor-form__actions">
      <button type="submit" className="btn btn--primary btn--small" disabled={busy}>
        {t('admin.content.save')}
      </button>
      <button type="button" className="btn btn--ghost btn--small" onClick={onCancel}>
        {t('admin.content.cancel')}
      </button>
    </div>
  );
}

// ---------- Level questions ----------

const emptyQuestion = (difficulty = 'easy') => ({
  difficulty,
  q: blank(),
  options: OPTION_KEYS.map((id) => ({ id, text: blank() })),
  answer: 'a',
  explain: blank(),
});

function QuestionForm({ track, question, onSaved, onCancel }) {
  const { t } = useLang();
  const [form, setForm] = useState(() => (question ? structuredClone(question) : emptyQuestion()));
  const save = useSave(onSaved);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const submit = async (e) => {
    e.preventDefault();
    const path = question ? `/admin/content/${track}/questions/${question.id}` : `/admin/content/${track}/questions`;
    if (await save.run(path, question ? 'PUT' : 'POST', form)) onCancel();
  };
  return (
    <form className="editor-form" onSubmit={submit} noValidate>
      <h3>{question ? t('admin.content.editQuestion', { id: question.id }) : t('admin.content.newQuestion')}</h3>
      <label className="field">
        <span>{t('admin.content.difficulty')}</span>
        <select value={form.difficulty} onChange={(e) => set({ difficulty: e.target.value })}>
          {DIFFICULTIES.map((d) => (
            <option key={d} value={d}>
              {t(`difficulty.${d}`)}
            </option>
          ))}
        </select>
      </label>
      <Pair
        label={t('admin.content.question')}
        name="q"
        value={form.q}
        onChange={(q) => set({ q })}
        area
        errors={save.fields}
      />
      {form.options.map((o, i) => (
        <div key={o.id} className="editor-option">
          <label className="editor-option__right">
            <input type="radio" name="answer" checked={form.answer === o.id} onChange={() => set({ answer: o.id })} />
            {t('admin.content.correct')}
          </label>
          <Pair
            label={t('admin.content.option', { key: o.id.toUpperCase() })}
            name={`options.${o.id}`}
            value={o.text}
            onChange={(text) => set({ options: form.options.map((x, j) => (j === i ? { ...x, text } : x)) })}
            errors={save.fields}
          />
        </div>
      ))}
      <Pair
        label={t('admin.content.explain')}
        name="explain"
        value={form.explain}
        onChange={(explain) => set({ explain })}
        area
        errors={save.fields}
      />
      <FormError error={save.error} />
      <FormButtons busy={save.busy} onCancel={onCancel} />
    </form>
  );
}

function Questions({ data, onSaved }) {
  const { t, pick } = useLang();
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState(null); // a question, 'new', or null
  const remove = useSave(onSaved);
  const used = new Set(data.answeredQuestions);
  const count = (d) => data.levelTest.filter((q) => q.difficulty === d).length;
  const list = data.levelTest.filter((q) => !filter || q.difficulty === filter);

  if (editing) {
    return (
      <QuestionForm
        track={data.track.id}
        question={editing === 'new' ? null : editing}
        onSaved={onSaved}
        onCancel={() => setEditing(null)}
      />
    );
  }
  return (
    <>
      <p className="muted">{t('admin.content.questionsLead', { min: MIN_PER_DIFFICULTY })}</p>
      <div className="editor-bar">
        <ul className="editor-counts">
          {DIFFICULTIES.map((d) => (
            <li key={d}>
              {t(`difficulty.${d}`)}: <strong>{count(d)}</strong>
            </li>
          ))}
        </ul>
        <label className="sr-only" htmlFor="q-filter">
          {t('admin.content.difficulty')}
        </label>
        <select id="q-filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">{t('admin.content.allDifficulties')}</option>
          {DIFFICULTIES.map((d) => (
            <option key={d} value={d}>
              {t(`difficulty.${d}`)}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn--primary btn--small" onClick={() => setEditing('new')}>
          {t('admin.content.addQuestion')}
        </button>
      </div>
      <FormError error={remove.error} />
      <ul className="editor-list">
        {list.map((q) => (
          <li key={q.id} className="editor-row">
            <div className="editor-row__main">
              <span className="editor-row__id" dir="ltr">
                {q.id}
              </span>
              <span className={`difficulty difficulty--${q.difficulty}`}>{t(`difficulty.${q.difficulty}`)}</span>
              {used.has(q.id) && <span className="quiet-chip">{t('admin.content.answered')}</span>}
              <p>{pick(q.q)}</p>
            </div>
            <div className="editor-row__actions">
              <button type="button" className="btn btn--ghost btn--small" onClick={() => setEditing(q)}>
                {t('admin.content.edit')}
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--small"
                disabled={used.has(q.id) || remove.busy}
                title={used.has(q.id) ? t('errors.QUESTION_IN_USE') : undefined}
                onClick={() =>
                  window.confirm(t('admin.content.confirmDelete', { id: q.id })) &&
                  remove.run(`/admin/content/${data.track.id}/questions/${q.id}`, 'DELETE')
                }
              >
                {t('admin.content.delete')}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

// ---------- Tasks ----------

const emptyTask = (level = 'beginner') => ({ level, title: blank(), description: blank(), deliverable: blank() });

function TaskForm({ track, task, onSaved, onCancel }) {
  const { t } = useLang();
  const [form, setForm] = useState(() => (task ? structuredClone(task) : emptyTask()));
  const save = useSave(onSaved);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const submit = async (e) => {
    e.preventDefault();
    const path = task ? `/admin/content/${track}/tasks/${task.id}` : `/admin/content/${track}/tasks`;
    if (await save.run(path, task ? 'PUT' : 'POST', form)) onCancel();
  };
  return (
    <form className="editor-form" onSubmit={submit} noValidate>
      <h3>{task ? t('admin.content.editTask', { id: task.id }) : t('admin.content.newTask')}</h3>
      <label className="field">
        <span>{t('admin.content.level')}</span>
        <select value={form.level} onChange={(e) => set({ level: e.target.value })}>
          {LEVEL_IDS.map((l) => (
            <option key={l} value={l}>
              {t(`levels.${l}`)}
            </option>
          ))}
        </select>
      </label>
      <Pair
        label={t('admin.content.title')}
        name="title"
        value={form.title}
        onChange={(title) => set({ title })}
        errors={save.fields}
      />
      <Pair
        label={t('admin.content.description')}
        name="description"
        value={form.description}
        onChange={(description) => set({ description })}
        area
        errors={save.fields}
      />
      <Pair
        label={t('admin.content.deliverable')}
        name="deliverable"
        value={form.deliverable}
        onChange={(deliverable) => set({ deliverable })}
        errors={save.fields}
      />
      <FormError error={save.error} />
      <FormButtons busy={save.busy} onCancel={onCancel} />
    </form>
  );
}

function Tasks({ data, onSaved }) {
  const { t, pick } = useLang();
  const [editing, setEditing] = useState(null);
  const remove = useSave(onSaved);
  if (editing) {
    return (
      <TaskForm
        track={data.track.id}
        task={editing === 'new' ? null : editing}
        onSaved={onSaved}
        onCancel={() => setEditing(null)}
      />
    );
  }
  return (
    <>
      <p className="muted">{t('admin.content.tasksLead')}</p>
      <div className="editor-bar">
        <button type="button" className="btn btn--primary btn--small" onClick={() => setEditing('new')}>
          {t('admin.content.addTask')}
        </button>
      </div>
      <FormError error={remove.error} />
      {LEVEL_IDS.map((level) => (
        <section key={level} className="editor-group" aria-label={t(`levels.${level}`)}>
          <h3>
            <LevelBadge level={level} />
          </h3>
          <ul className="editor-list">
            {data.tasks
              .filter((task) => task.level === level)
              .map((task) => {
                const sent = data.submissionsByTask[task.id] || 0;
                return (
                  <li key={task.id} className="editor-row">
                    <div className="editor-row__main">
                      <span className="editor-row__id" dir="ltr">
                        {task.id}
                      </span>
                      {sent > 0 && <span className="quiet-chip">{t('admin.content.submitted', { n: sent })}</span>}
                      <p>{pick(task.title)}</p>
                    </div>
                    <div className="editor-row__actions">
                      <button type="button" className="btn btn--ghost btn--small" onClick={() => setEditing(task)}>
                        {t('admin.content.edit')}
                      </button>
                      <button
                        type="button"
                        className="btn btn--ghost btn--small"
                        disabled={sent > 0 || remove.busy}
                        title={sent > 0 ? t('errors.TASK_IN_USE') : undefined}
                        onClick={() =>
                          window.confirm(t('admin.content.confirmDelete', { id: task.id })) &&
                          remove.run(`/admin/content/${data.track.id}/tasks/${task.id}`, 'DELETE')
                        }
                      >
                        {t('admin.content.delete')}
                      </button>
                    </div>
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </>
  );
}

// ---------- Plan steps ----------

function StepForm({ track, level, step, onSaved, onCancel }) {
  const { t } = useLang();
  const [form, setForm] = useState(() => ({ title: { ...step.title }, details: { ...step.details } }));
  const save = useSave(onSaved);
  const submit = async (e) => {
    e.preventDefault();
    if (await save.run(`/admin/content/${track}/plans/${level}/steps/${step.id}`, 'PUT', form)) onCancel();
  };
  return (
    <form className="editor-form editor-form--inline" onSubmit={submit} noValidate>
      <Pair
        label={t('admin.content.title')}
        name="title"
        value={form.title}
        onChange={(title) => setForm((f) => ({ ...f, title }))}
        errors={save.fields}
      />
      <Pair
        label={t('admin.content.details')}
        name="details"
        value={form.details}
        onChange={(details) => setForm((f) => ({ ...f, details }))}
        area
        errors={save.fields}
      />
      <FormError error={save.error} />
      <FormButtons busy={save.busy} onCancel={onCancel} />
    </form>
  );
}

function Steps({ data, onSaved }) {
  const { t, pick } = useLang();
  const [editing, setEditing] = useState(null); // "level:stepId"
  return (
    <>
      <p className="muted">{t('admin.content.stepsLead')}</p>
      {LEVEL_IDS.map((level) => (
        <section key={level} className="editor-group" aria-label={t(`levels.${level}`)}>
          <h3>
            <LevelBadge level={level} /> {pick(data.plans[level].title)}
          </h3>
          <ol className="editor-list">
            {data.plans[level].steps.map((step) =>
              editing === `${level}:${step.id}` ? (
                <li key={step.id}>
                  <StepForm
                    track={data.track.id}
                    level={level}
                    step={step}
                    onSaved={onSaved}
                    onCancel={() => setEditing(null)}
                  />
                </li>
              ) : (
                <li key={step.id} className="editor-row">
                  <div className="editor-row__main">
                    <p>
                      <strong>{pick(step.title)}</strong>
                    </p>
                    <p className="muted">{pick(step.details)}</p>
                  </div>
                  <div className="editor-row__actions">
                    <button
                      type="button"
                      className="btn btn--ghost btn--small"
                      onClick={() => setEditing(`${level}:${step.id}`)}
                    >
                      {t('admin.content.edit')}
                    </button>
                  </div>
                </li>
              )
            )}
          </ol>
        </section>
      ))}
    </>
  );
}

// ---------- Resources ----------

function Resources({ data, onSaved }) {
  const { t } = useLang();
  const [rows, setRows] = useState(() => data.resources.map((r) => ({ ...r })));
  const [saved, setSaved] = useState(false);
  const save = useSave((res) => {
    onSaved(res);
    setSaved(true);
  });
  const set = (i, patch) => {
    setSaved(false);
    setRows((list) => list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };
  const bad = (i, f) => save.fields.includes(`resources.${i}.${f}`);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.run(`/admin/content/${data.track.id}/resources`, 'PUT', { resources: rows });
      }}
      noValidate
    >
      <p className="muted">{t('admin.content.resourcesLead')}</p>
      <div className="table-wrap">
        <table className="table editor-table">
          <thead>
            <tr>
              <th scope="col">{t('admin.content.resTitle')}</th>
              <th scope="col">{t('admin.content.resUrl')}</th>
              <th scope="col">{t('admin.content.resLang')}</th>
              <th scope="col">{t('admin.content.resType')}</th>
              <th scope="col">
                <span className="sr-only">{t('admin.content.delete')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className={bad(i, 'title') ? 'has-error' : ''}>
                  <input
                    aria-label={t('admin.content.resTitle')}
                    value={r.title}
                    onChange={(e) => set(i, { title: e.target.value })}
                  />
                </td>
                <td className={bad(i, 'url') ? 'has-error' : ''}>
                  <input
                    dir="ltr"
                    aria-label={t('admin.content.resUrl')}
                    value={r.url}
                    onChange={(e) => set(i, { url: e.target.value })}
                  />
                </td>
                <td>
                  <select
                    aria-label={t('admin.content.resLang')}
                    value={r.lang}
                    onChange={(e) => set(i, { lang: e.target.value })}
                  >
                    <option value="ar">{t('admin.content.lang.ar')}</option>
                    <option value="en">{t('admin.content.lang.en')}</option>
                  </select>
                </td>
                <td>
                  <select
                    aria-label={t('admin.content.resType')}
                    value={r.type}
                    onChange={(e) => set(i, { type: e.target.value })}
                  >
                    {data.resourceTypes.map((type) => (
                      <option key={type} value={type}>
                        {t(`admin.content.types.${type}`)}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <button
                    type="button"
                    className="btn btn--ghost btn--small"
                    onClick={() => {
                      setSaved(false);
                      setRows((list) => list.filter((_, j) => j !== i));
                    }}
                  >
                    {t('admin.content.delete')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="editor-form__actions">
        <button
          type="button"
          className="btn btn--ghost btn--small"
          onClick={() => setRows((list) => [...list, { title: '', url: 'https://', lang: 'en', type: 'docs' }])}
        >
          {t('admin.content.addResource')}
        </button>
        <button type="submit" className="btn btn--primary btn--small" disabled={save.busy}>
          {t('admin.content.saveResources')}
        </button>
      </div>
      <FormError error={save.error} />
      {saved && (
        <p className="form-success" role="status">
          {t('admin.content.savedResources')}
        </p>
      )}
    </form>
  );
}

// ---------- The editor ----------

export default function ContentEditor({ tracks }) {
  const { t, pick } = useLang();
  const [trackId, setTrackId] = useState(tracks[0]?.id);
  const [section, setSection] = useState('questions');
  const editor = useAsync(() => api(`/admin/content/${trackId}`), [trackId]);
  const [fresh, setFresh] = useState(null);

  if (editor.loading) return <Loading shape="rows" />;
  if (editor.error) return <ErrorState error={editor.error} onRetry={editor.reload} />;
  const data = fresh?.track.id === trackId ? fresh : editor.data;

  return (
    <>
      <p className="muted">{t('admin.content.lead')}</p>
      <div className="filters">
        <label className="sr-only" htmlFor="content-track">
          {t('admin.colTrack')}
        </label>
        <select
          id="content-track"
          value={trackId}
          onChange={(e) => {
            setFresh(null);
            setTrackId(e.target.value);
          }}
        >
          {tracks.map((tr) => (
            <option key={tr.id} value={tr.id}>
              {pick(tr.name)}
            </option>
          ))}
        </select>
        <div className="segmented" role="group" aria-label={t('admin.tabs.content')}>
          {SECTIONS.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={section === key}
              className="segmented__item"
              onClick={() => setSection(key)}
            >
              {t(`admin.content.sections.${key}`)}
            </button>
          ))}
        </div>
      </div>
      <section className="panel" style={{ '--track-base': data.track.color }}>
        {section === 'questions' && <Questions data={data} onSaved={setFresh} />}
        {section === 'tasks' && <Tasks data={data} onSaved={setFresh} />}
        {section === 'steps' && <Steps data={data} onSaved={setFresh} />}
        {section === 'resources' && <Resources key={`${data.track.id}`} data={data} onSaved={setFresh} />}
      </section>
    </>
  );
}
