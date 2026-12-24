import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useLang } from '../i18n/LanguageContext.jsx';
import { textDir } from '../i18n/textDir.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { useAsync, useTracks } from '../hooks.js';
import { ErrorState, FormError, Loading } from '../components/States.jsx';
import NotFound from './NotFound.jsx';
import FilePicker from '../components/community/FilePicker.jsx';
import { pickedFrom, readyIds, stillUploading } from '../components/community/uploads.js';

const KINDS = ['project', 'question', 'post'];
const MAX_TAGS = 8;

// Technologies typed as chips: Enter or a comma adds one, Backspace on an
// empty box removes the last.
function TagInput({ tags, setTags, suggestions }) {
  const { t } = useLang();
  const [text, setText] = useState('');
  const add = (value) => {
    const tag = value.trim().replace(/^#/, '').slice(0, 30);
    if (tag && tags.length < MAX_TAGS && !tags.some((x) => x.toLowerCase() === tag.toLowerCase()))
      setTags([...tags, tag]);
    setText('');
  };
  const onKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ',' || e.key === '،') {
      e.preventDefault();
      add(text);
    } else if (e.key === 'Backspace' && !text && tags.length) {
      setTags(tags.slice(0, -1));
    }
  };
  return (
    <div className="tag-input">
      {tags.map((tag) => (
        <span key={tag} className="tag is-active" dir="auto">
          #{tag}
          <button type="button" onClick={() => setTags(tags.filter((x) => x !== tag))}>
            <span aria-hidden="true">×</span>
            <span className="sr-only">{t('community.removeTag', { tag })}</span>
          </button>
        </span>
      ))}
      <input
        id="post-tags"
        list="post-tag-list"
        value={text}
        disabled={tags.length >= MAX_TAGS}
        placeholder={tags.length ? '' : t('community.tagsPlaceholder')}
        onChange={(e) => (/[,،]$/.test(e.target.value) ? add(e.target.value.slice(0, -1)) : setText(e.target.value))}
        onKeyDown={onKeyDown}
        onBlur={() => text && add(text)}
      />
      <datalist id="post-tag-list">
        {suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </div>
  );
}

function EditorForm({ initial, editingId }) {
  const { t, pick } = useLang();
  const navigate = useNavigate();
  const tracks = useTracks();
  const tags = useAsync(() => api('/community/tags'), []);
  const [form, setForm] = useState(initial);
  const [files, setFiles] = useState(initial.files);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (name) => (e) => setForm((f) => ({ ...f, [name]: e.target.value }));
  const bad = new Set(error?.details?.fields || []);

  const suggestions = [
    ...new Set([...(tags.data?.tags || []).map((x) => x.tag), ...(tracks.data || []).flatMap((tr) => tr.tools || [])]),
  ];

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = {
      kind: form.kind,
      title: form.title,
      body: form.body,
      track: form.track || null,
      tags: form.tags,
      projectUrl: form.kind === 'project' ? form.projectUrl : '',
      repoUrl: form.kind === 'project' ? form.repoUrl : '',
      attachments: readyIds(files),
    };
    try {
      const d = editingId
        ? await api(`/community/posts/${editingId}`, { method: 'PATCH', body })
        : await api('/community/posts', { method: 'POST', body });
      navigate(`/community/${d.post.id}`, { replace: !!editingId });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const fieldClass = (name) => `field${bad.has(name) ? ' has-error' : ''}`;

  return (
    <form className="form post-form" onSubmit={submit} noValidate>
      <fieldset className="kind-picker">
        <legend>{t('community.kindLegend')}</legend>
        {KINDS.map((k) => (
          <label key={k} className={`kind-picker__option${form.kind === k ? ' is-on' : ''}`}>
            <input type="radio" name="kind" value={k} checked={form.kind === k} onChange={set('kind')} />
            <span className="kind-picker__name">{t(`community.kinds.${k}`)}</span>
            <span className="kind-picker__hint">{t(`community.kindHints.${k}`)}</span>
          </label>
        ))}
      </fieldset>

      <div className={fieldClass('title')}>
        <label htmlFor="post-title">{t(`community.titleLabel.${form.kind}`)}</label>
        <input
          id="post-title"
          maxLength={120}
          value={form.title}
          onChange={set('title')}
          required
          dir={textDir(form.title)}
        />
      </div>

      <div className={fieldClass('body')}>
        <label htmlFor="post-body">{t(`community.bodyLabel.${form.kind}`)}</label>
        <textarea
          id="post-body"
          rows={8}
          maxLength={5000}
          value={form.body}
          onChange={set('body')}
          dir={textDir(form.body)}
        />
        <p className="field__hint">{t('community.markdownHint')}</p>
      </div>

      {form.kind === 'project' && (
        <div className="form__row">
          <div className={fieldClass('projectUrl')}>
            <label htmlFor="post-live">
              {t('community.liveSite')} ({t('common.optional')})
            </label>
            <input
              id="post-live"
              type="url"
              dir="ltr"
              inputMode="url"
              placeholder="https://"
              value={form.projectUrl}
              onChange={set('projectUrl')}
            />
          </div>
          <div className={fieldClass('repoUrl')}>
            <label htmlFor="post-repo">
              {t('community.code')} ({t('common.optional')})
            </label>
            <input
              id="post-repo"
              type="url"
              dir="ltr"
              inputMode="url"
              placeholder="https://github.com/…"
              value={form.repoUrl}
              onChange={set('repoUrl')}
            />
          </div>
        </div>
      )}

      <div className={fieldClass('tags')}>
        <label htmlFor="post-tags">{t('community.tagsLabel')}</label>
        <TagInput
          tags={form.tags}
          setTags={(next) => setForm((f) => ({ ...f, tags: next }))}
          suggestions={suggestions}
        />
      </div>

      <div className="field">
        <label htmlFor="post-track">
          {t('community.trackLabel')} ({t('common.optional')})
        </label>
        <select id="post-track" value={form.track} onChange={set('track')}>
          <option value="">{t('community.noTrack')}</option>
          {(tracks.data || []).map((tr) => (
            <option key={tr.id} value={tr.id}>
              {pick(tr.name)}
            </option>
          ))}
        </select>
      </div>

      <div className="field">
        <span className="field__label">{t('community.filesLabel')}</span>
        <FilePicker items={files} setItems={setFiles} max={6} />
        <p className="field__hint">{t('community.filesHint')}</p>
      </div>

      <FormError error={error} />
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={busy || stillUploading(files)}>
          {editingId ? t('community.saveChanges') : t('community.publish')}
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => navigate(-1)}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}

// A new post (/community/new, ?kind= picks the type) or a change to one (/community/:id/edit).
export default function CommunityEditor() {
  const { id } = useParams();
  const { t } = useLang();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const existing = useAsync(() => (id ? api(`/community/posts/${id}`) : Promise.resolve(null)), [id]);

  if (existing.loading) return <Loading />;
  if (['UNKNOWN_POST', 'INVALID_ID'].includes(existing.error?.code)) {
    return <NotFound title={t('community.postGone')} to="/community" back={t('community.back')} />;
  }
  if (existing.error) return <ErrorState error={existing.error} onRetry={existing.reload} />;

  const post = existing.data?.post;
  const startKind = KINDS.includes(params.get('kind')) ? params.get('kind') : 'project';
  const initial = post
    ? {
        kind: post.kind,
        title: post.title,
        body: post.body,
        track: post.track || '',
        tags: post.tags,
        projectUrl: post.projectUrl || '',
        repoUrl: post.repoUrl || '',
        files: post.attachments.map(pickedFrom),
      }
    : {
        kind: startKind,
        title: '',
        body: '',
        track: user.chosenTrack || '',
        tags: [],
        projectUrl: '',
        repoUrl: '',
        files: [],
      };

  if (post && post.author.id !== user.id) {
    return <NotFound title={t('errors.NOT_YOURS')} to={`/community/${post.id}`} back={t('common.back')} />;
  }

  return (
    <div className="page page--narrow">
      <header className="page-head">
        <h1 className="page-title">{post ? t('community.editTitle') : t('community.newTitle')}</h1>
        <p className="page-lead">{t('community.newLead')}</p>
      </header>
      <EditorForm key={id || 'new'} initial={initial} editingId={post?.id ?? null} />
    </div>
  );
}
