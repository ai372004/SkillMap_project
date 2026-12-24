import { Fragment, useRef, useState } from 'react';
import { useLang } from '../i18n/LanguageContext.jsx';
import { textDir } from '../i18n/textDir.js';
import { Rich, ScrollBox } from './Bits.jsx';

// Light Markdown for text people and the AI write: paragraphs, headings,
// lists, **bold**, `code`, ``` code blocks ```, and links. It is turned into
// React elements (never raw HTML), so nothing in the text can run as code.

const FENCE = /^\s*```\s*([\w+#.-]*)\s*$/;
const HEADING = /^(#{1,4})\s+(.+)$/;
const BULLET = /^\s*[-*•]\s+/;
const NUMBER = /^\s*\d+[.)]\s+/;
const RULE = /^\s*([-*_])\s*(\1\s*){2,}$/; // "---" between two parts
const startsBlock = (line) => [FENCE, HEADING, BULLET, NUMBER, RULE].some((re) => re.test(line));

function parse(text) {
  const lines = String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    if (fence) {
      const code = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i++]);
      i += 1;
      blocks.push({ type: 'code', lang: fence[1], text: code.join('\n') });
    } else if (!line.trim() || RULE.test(line)) {
      i += 1;
    } else if (HEADING.test(line)) {
      blocks.push({ type: 'heading', text: HEADING.exec(line)[2] });
      i += 1;
    } else if (BULLET.test(line) || NUMBER.test(line)) {
      const marker = BULLET.test(line) ? BULLET : NUMBER;
      const items = [];
      while (i < lines.length && marker.test(lines[i]) && !RULE.test(lines[i]))
        items.push(lines[i++].replace(marker, ''));
      // A numbered list goes on after a code block in the middle of it, so it keeps its own numbers.
      blocks.push(marker === BULLET ? { type: 'ul', items } : { type: 'ol', items, start: parseInt(line, 10) });
    } else {
      const para = [];
      while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) para.push(lines[i++]);
      blocks.push({ type: 'p', lines: para });
    }
  }
  return blocks;
}

// `code`, **bold**, [text](https://…) and bare https:// links.
const INLINE =
  /(`[^`\n]+`)|(\*\*(?:`[^`\n]+`|[^*`\n])+\*\*)|(\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))|(https?:\/\/[^\s<>()]*[^\s<>().,!?؛،:'"])/g;

const linkProps = { target: '_blank', rel: 'noopener noreferrer nofollow ugc' };

function inline(text) {
  const out = [];
  const re = new RegExp(INLINE.source, 'g');
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = out.length;
    if (m[1]) {
      out.push(
        <code key={key} dir="ltr">
          {m[1].slice(1, -1)}
        </code>
      );
    } else if (m[2]) {
      out.push(<strong key={key}>{inline(m[2].slice(2, -2))}</strong>);
    } else if (m[3]) {
      out.push(
        <a key={key} href={m[5]} {...linkProps}>
          <Rich text={m[4]} />
        </a>
      );
    } else {
      out.push(
        <a key={key} href={m[6]} dir="ltr" className="break" {...linkProps}>
          {m[6]}
        </a>
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function CodeBlock({ lang, text }) {
  const { t } = useLang();
  const [copied, setCopied] = useState(false);
  const codeRef = useRef(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.getSelection().selectAllChildren(codeRef.current); // blocked: the code is selected, ready for Ctrl+C
    }
  };
  return (
    <div className="md__code">
      <div className="md__code-bar">
        <span dir="ltr">{lang || 'code'}</span>
        <button type="button" className="md__copy" onClick={copy}>
          {copied ? t('common.copied') : t('common.copy')}
        </button>
      </div>
      <ScrollBox as="pre" dir="ltr">
        <code ref={codeRef}>{text}</code>
      </ScrollBox>
    </div>
  );
}

export default function Markdown({ text, className = '' }) {
  // A heading or a list of English terms inside an Arabic text stays on its side.
  const textSide = textDir(text);
  const dirOf = (part) => (textDir(part) === 'rtl' ? 'rtl' : textSide);
  return (
    <div className={`md ${className}`.trim()}>
      {parse(text).map((block, i) => {
        if (block.type === 'code') return <CodeBlock key={i} lang={block.lang} text={block.text} />;
        if (block.type === 'heading') {
          return (
            <p key={i} className="md__heading" dir={dirOf(block.text)}>
              {inline(block.text)}
            </p>
          );
        }
        if (block.type === 'ul' || block.type === 'ol') {
          const List = block.type;
          return (
            <List key={i} start={block.start} dir={dirOf(block.items.join('\n'))}>
              {block.items.map((item, j) => (
                <li key={j}>{inline(item)}</li>
              ))}
            </List>
          );
        }
        return (
          <p key={i} dir={textDir(block.lines.join('\n')) ?? textSide}>
            {block.lines.map((line, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {inline(line)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
