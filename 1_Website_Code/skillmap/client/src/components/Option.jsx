import { useLang } from '../i18n/LanguageContext.jsx';
import { Rich, latinProps } from './Bits.jsx';

// One answer to choose from, drawn as a card. Used by the tests and by the
// check questions of the plan.
export default function Option({ name, option, chosen, onChoose, onPointerDown, onKeyDown }) {
  const { pick } = useLang();
  const text = pick(option.text);
  return (
    <label className={`option${chosen ? ' is-chosen' : ''}`} onPointerDown={onPointerDown}>
      <input
        type="radio"
        name={name}
        value={option.id}
        checked={chosen}
        onChange={() => onChoose(option.id)}
        onKeyDown={onKeyDown}
      />
      <span className="option__mark" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="12" height="12" focusable="false">
          <path d="M3.5 8.5l3 3 6-7" />
        </svg>
      </span>
      <span className="option__text">
        <span {...latinProps(text)}>
          <Rich text={text} />
        </span>
      </span>
    </label>
  );
}
