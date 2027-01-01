// @vitest-environment node
// The built site opens on phones that stopped getting updates (BROWSERS in vite.config.js).
import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import { build } from 'vite';
import { shareTags } from '../../vite.config.js';

it('writes the phone rules of the styles in the form that older phones read', async () => {
  const { output } = await build({ logLevel: 'silent', build: { write: false } });
  const css = output.find((file) => file.fileName.endsWith('.css')).source;
  expect(css).toContain('(max-width:560px)');
  expect(css).not.toMatch(/\((width|height)\s*[<>]/);
}, 30_000);

it('gives a shared link its picture by the full address of the site', () => {
  const read = (env) => Object.fromEntries(shareTags(env).map(({ attrs }) => [attrs.property, attrs.content]));
  const online = read({ CLIENT_URL: 'http://localhost:5173, https://skillmap.example.com/' });
  expect(online['og:image']).toBe('https://skillmap.example.com/share.jpg');
  expect(online).not.toHaveProperty('og:url'); // a shared post must not lead to the home page
  expect(read({ RENDER_EXTERNAL_URL: 'https://a.onrender.com' })['og:image']).toBe('https://a.onrender.com/share.jpg');
  expect(read({ VERCEL_PROJECT_PRODUCTION_URL: 'a.vercel.app' })['og:image']).toBe('https://a.vercel.app/share.jpg');
  expect(read({})['og:image']).toBe('/share.jpg');
  expect(existsSync(new URL('../../public/share.jpg', import.meta.url))).toBe(true);
});
