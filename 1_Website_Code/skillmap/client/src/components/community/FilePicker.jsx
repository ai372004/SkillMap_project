import { useId } from 'react';
import { api, apiUpload } from '../../api.js';
import { IMAGE_TYPES, prepareImage } from '../../images.js';
import { useLang } from '../../i18n/LanguageContext.jsx';
import { useErrorText } from '../../hooks.js';
import { FileIcon } from './parts.jsx';

// Files people can share besides images (the server checks the same list).
const FILE_EXTENSIONS =
  '.pdf,.zip,.txt,.md,.html,.htm,.css,.js,.jsx,.ts,.tsx,.json,.py,.java,.c,.cpp,.h,.cs,.php,.sql,.csv,.ipynb,.docx,.pptx,.xlsx,.fig';

/**
 * Picks images and files and uploads each one at once (photos are made
 * smaller first). The parent keeps the list: `items` and `setItems`.
 */
export default function FilePicker({ items, setItems, max }) {
  const { t } = useLang();
  const errorText = useErrorText();
  const inputId = useId();
  const full = items.length >= max;

  const upload = async (file) => {
    const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const image = IMAGE_TYPES.includes(file.type);
    const preview = image ? URL.createObjectURL(file) : null;
    setItems((list) => [
      ...list,
      { key, name: file.name, kind: image ? 'image' : 'file', status: 'uploading', preview },
    ]);
    try {
      // If the photo can't be made smaller here, the original is uploaded.
      const ready = image
        ? await prepareImage(file).catch(() => ({ blob: file, name: file.name }))
        : { blob: file, name: file.name };
      const attachment = await apiUpload(ready.blob, {
        name: ready.name,
        width: ready.width,
        height: ready.height,
        image,
      });
      setItems((list) => list.map((x) => (x.key === key ? { ...x, status: 'ready', attachment } : x)));
    } catch (error) {
      setItems((list) => list.map((x) => (x.key === key ? { ...x, status: 'error', error } : x)));
    }
  };

  const pick = (event) => {
    const chosen = [...event.target.files].slice(0, Math.max(0, max - items.length));
    event.target.value = '';
    chosen.forEach(upload);
  };

  const remove = (item) => {
    setItems((list) => list.filter((x) => x.key !== item.key));
    if (item.preview?.startsWith('blob:')) URL.revokeObjectURL(item.preview);
    // An upload that was never published is deleted now; a published one when the post is saved.
    if (item.attachment && !item.published) {
      api(`/community/uploads/${item.attachment.id}`, { method: 'DELETE' }).catch(() => {});
    }
  };

  return (
    <div className="picker">
      <label htmlFor={inputId} className={`btn btn--small btn--ghost picker__add${full ? ' is-disabled' : ''}`}>
        <ClipIcon />
        {t('community.addFiles', { n: max })}
      </label>
      <input
        id={inputId}
        type="file"
        className="sr-only"
        multiple
        disabled={full}
        accept={`${IMAGE_TYPES.join(',')},${FILE_EXTENSIONS}`}
        onChange={pick}
      />
      {items.length > 0 && (
        <ul className="picker__list">
          {items.map((item) => (
            <li key={item.key} className={`picker__item is-${item.status}`}>
              {item.preview ? <img src={item.preview} alt="" /> : <FileIcon />}
              <span className="picker__name" dir="auto">
                {item.name}
              </span>
              <span className="picker__status" role={item.status === 'error' ? 'alert' : undefined}>
                {item.status === 'uploading' && t('community.uploading')}
                {item.status === 'error' && errorText(item.error)}
              </span>
              <button type="button" className="picker__remove" onClick={() => remove(item)}>
                <span aria-hidden="true">×</span>
                <span className="sr-only">{t('community.removeFile', { name: item.name })}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ClipIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path
        d="M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
