// Text people and the AI write is shown with light Markdown, never as HTML.
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import Markdown from '../components/Markdown.jsx';
import { textDir } from '../i18n/textDir.js';

const show = (text) =>
  render(
    <LanguageProvider>
      <Markdown text={text} />
    </LanguageProvider>
  );

describe('Markdown', () => {
  afterEach(cleanup);

  it('shows code blocks, inline code, bold, lists and links', () => {
    const { container } = show(
      'Use **flex-wrap** and `gap`:\n\n```css\n.cards {\n  flex-wrap: wrap;\n}\n```\n\n- one\n- two\n\nSee https://developer.mozilla.org/en-US/docs/Web/CSS.'
    );
    expect(container.querySelector('strong')).toHaveTextContent('flex-wrap');
    expect(container.querySelector('p code')).toHaveTextContent('gap');
    expect(container.querySelector('pre code').textContent).toBe('.cards {\n  flex-wrap: wrap;\n}');
    expect(container.querySelectorAll('li')).toHaveLength(2);
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', 'https://developer.mozilla.org/en-US/docs/Web/CSS');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('never turns text into HTML or script links', () => {
    const { container } = show('<img src=x onerror="alert(1)"> [click](javascript:alert(1))');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">');
  });

  it('lays Arabic out from the right, also when it starts with an English term', () => {
    const { container } = show(
      'الفرق باختصار:\n\n- **Flexbox** يرتّب العناصر في صف أو عمود.\n- **Grid** في الاثنين معًا.\n\n## CSS\n\n- `gap`\n- `order`\n\nTypeError: x is undefined'
    );
    const dirs = (selector) => [...container.querySelectorAll(selector)].map((el) => el.getAttribute('dir'));
    expect(dirs('ul')).toEqual(['rtl', 'rtl']);
    expect(dirs('.md__heading')).toEqual(['rtl']);
    expect(dirs('p:not(.md__heading)')).toEqual(['rtl', 'ltr']); // an error message in English keeps its own side

    expect(textDir('React Router مش شغال معايا')).toBe('rtl');
    expect(textDir('Hi عمر, your plan is ready')).toBe('ltr');
    expect(textDir('`npm test` بيقف عند أول اختبار')).toBe('rtl');
    expect(textDir('')).toBeUndefined(); // an empty box follows the page
    expect(textDir('123')).toBeUndefined();
  });
});
