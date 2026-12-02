import { defineConfig } from 'vite';

export default defineConfig({
  // GitHub Pages serves project sites under /<repo>/; Netlify and local dev use /.
  base: process.env['BASE_PATH'] ?? '/',
  server: { port: 5173 },
  build: { target: 'es2022' },
});
