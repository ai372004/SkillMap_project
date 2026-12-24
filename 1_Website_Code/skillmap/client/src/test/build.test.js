// @vitest-environment node
// The built site opens on phones that stopped getting updates (BROWSERS in vite.config.js).
import { expect, it } from 'vitest';
import { build } from 'vite';

it('writes the phone rules of the styles in the form that older phones read', async () => {
  const { output } = await build({ logLevel: 'silent', build: { write: false } });
  const css = output.find((file) => file.fileName.endsWith('.css')).source;
  expect(css).toContain('(max-width:560px)');
  expect(css).not.toMatch(/\((width|height)\s*[<>]/);
}, 30_000);
