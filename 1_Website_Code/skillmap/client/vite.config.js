import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// Phones that stopped getting updates open the site too: an iPhone 7 stays on iOS 15 and an
// Android 5 phone on Chrome 95. The build writes the scripts and the styles in a form they read.
export const BROWSERS = ['chrome95', 'edge95', 'firefox100', 'safari15'];

// The two font files every page needs first (Arabic text and Latin letters and
// digits) are preloaded, so they arrive with the CSS instead of after it and
// the text doesn't jump when the web font replaces the fallback.
const PRELOAD_FONTS = [/readex-pro-arabic-wght-normal-.*\.woff2$/, /inter-latin-wght-normal-.*\.woff2$/];

function preloadFonts() {
  return {
    name: 'skillmap-preload-fonts',
    apply: 'build',
    transformIndexHtml(_html, ctx) {
      return Object.keys(ctx.bundle || {})
        .filter((file) => PRELOAD_FONTS.some((re) => re.test(file)))
        .map((file) => ({
          tag: 'link',
          attrs: { rel: 'preload', href: `/${file}`, as: 'font', type: 'font/woff2', crossorigin: '' },
          injectTo: 'head',
        }));
    },
  };
}

// The picture that WhatsApp, Facebook and others show with a link to any page
// of the site. They ask for its full address, which the online build knows from
// CLIENT_URL (or from Vercel or Render itself). There is no og:url: this one file serves
// every page, and with it a shared post would lead to the home page instead.
export function shareTags(env = process.env) {
  const onVercel = env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '';
  const site = [...(env.CLIENT_URL || '').split(','), onVercel, env.RENDER_EXTERNAL_URL || '']
    .map((url) => url.trim().replace(/\/+$/, ''))
    .find((url) => url.startsWith('https://'));
  const tag = (property, content) => ({ tag: 'meta', attrs: { property, content }, injectTo: 'head' });
  return [
    tag('og:image', `${site ?? ''}/share.jpg`),
    tag('og:image:width', '1200'),
    tag('og:image:height', '630'),
    tag('og:image:alt', 'أي مسار تقني يناسبك؟'),
  ];
}

const sharePicture = () => ({ name: 'skillmap-share-picture', transformIndexHtml: () => shareTags() });

export default defineConfig(({ mode }) => {
  // During development, calls to /api go to the Node server, on the port set in
  // server/.env (5000 if it isn't).
  const port = loadEnv(mode, fileURLToPath(new URL('../server', import.meta.url)), 'PORT').PORT || 5000;
  return {
    plugins: [react(), preloadFonts(), sharePicture()],
    build: {
      target: BROWSERS,
      rollupOptions: {
        output: {
          // React and the router change rarely, so they get their own file that
          // browsers keep cached across deploys of the app code.
          manualChunks(id) {
            if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id))
              return 'react';
            return undefined;
          },
        },
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': `http://localhost:${port}`,
      },
    },
  };
});
