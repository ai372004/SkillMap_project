import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { fs: { allow: ['..'] } }, // the demo's tests read the sample files kept with the server
  test: {
    environment: 'jsdom',
    css: { include: /sample\/code/ }, // styles are left empty in tests, except the sample students' own
    setupFiles: ['./src/test/setup.js'],
    include: ['src/**/*.test.{js,jsx}'],
  },
});
