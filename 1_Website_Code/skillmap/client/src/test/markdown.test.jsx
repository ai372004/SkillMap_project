// Text people and the AI write is shown with light Markdown, never as HTML.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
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

  it('keeps code inside bold text and links, and the numbers of a list with code in the middle', () => {
    const { container } = show(
      '1. Use **`flex-wrap: wrap` on the parent**:\n\n```css\n.a { flex-wrap: wrap; }\n```\n\n2. Read [`gap`](https://developer.mozilla.org/gap)\n3. Try it\n\n---\n\nDone'
    );
    expect(container.querySelector('strong')).toHaveTextContent(/^flex-wrap: wrap on the parent$/);
    expect(container.querySelector('strong code')).toHaveTextContent('flex-wrap: wrap');
    expect(screen.getByRole('link', { name: 'gap' }).querySelector('code')).toBeInTheDocument();
    expect([...container.querySelectorAll('ol')].map((ol) => ol.start)).toEqual([1, 2]);
    expect(container.textContent).not.toContain('---');
  });

  it('copies code, or selects it where the browser blocks copying', async () => {
    const writeText = vi.fn().mockResolvedValueOnce().mockRejectedValueOnce(new Error('blocked'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    show('```js\nconst a = 1;\nconst b = 2;\n```');
    fireEvent.click(screen.getByRole('button', { name: 'نسخ' }));
    expect(await screen.findByRole('button', { name: 'تم النسخ' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith('const a = 1;\nconst b = 2;');
    expect(String(window.getSelection())).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'تم النسخ' }));
    await waitFor(() => expect(String(window.getSelection())).toBe('const a = 1;\nconst b = 2;'));
    vi.unstubAllGlobals();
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
