import { defineConfig } from 'vite';

// PAC_BRIDGE=http://127.0.0.1:8080 pnpm dev: the dev server forwards the
// bridge's endpoints, so the page and the bridge share an origin as in production.
const bridge = process.env['PAC_BRIDGE'];
const proxy = bridge ? Object.fromEntries(['/events', '/resume', '/order', '/backend.json'].map((p) => [p, { target: bridge }])) : undefined;

export default defineConfig({
  // GitHub Pages serves project sites under /<repo>/; Netlify and local dev use /.
  base: process.env['BASE_PATH'] ?? '/',
  server: { port: 5173, ...(proxy ? { proxy } : {}) },
  build: { target: 'es2022' },
});
