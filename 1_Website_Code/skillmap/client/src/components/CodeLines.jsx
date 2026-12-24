import { ScrollBox } from './Bits.jsx';

// Code with its line numbers. `first` is the number of the first line, for a
// part taken from the middle of a file.
export default function CodeLines({ code, first = 1 }) {
  return (
    <ScrollBox as="pre" dir="ltr">
      <code>
        {code.split('\n').map((line, i) => (
          <span key={i} className="code-view__line">
            <span className="code-view__no" aria-hidden="true">
              {first + i}
            </span>
            {line}
            {'\n'}
          </span>
        ))}
      </code>
    </ScrollBox>
  );
}
