import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

// PAC_BRIDGE=http://127.0.0.1:8080 pnpm dev: the dev server forwards the
// bridge's endpoints, so the page and the bridge share an origin as in production.
const bridge = process.env['PAC_BRIDGE'];
const proxy = bridge ? Object.fromEntries(['/events', '/resume', '/order', '/backend.json'].map((p) => [p, { target: bridge }])) : undefined;

// In development, a long press on the land reports the triangle under it here (world3d.ts), one JSON
// line per report, for whoever is tuning the terrain to read. Dev server only.
const reports = resolve(process.env['PAC_TERRAIN_REPORTS'] ?? '.reports/terrain.jsonl');
const terrainReports: Plugin = {
  name: 'terrain-reports',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/__terrain-report', (req, res) => {
      if (req.method !== 'POST') { res.statusCode = 405; res.end(); return; }
      let body = '';
      req.on('data', (c: Buffer) => { body += c; if (body.length > 64_000) req.destroy(); });
      req.on('end', () => {
        try {
          const line = JSON.stringify(JSON.parse(body));
          mkdirSync(dirname(reports), { recursive: true });
          appendFileSync(reports, line + '\n');
          res.statusCode = 204;
        } catch { res.statusCode = 400; }
        res.end();
      });
    });
  },
};

export default defineConfig({
  plugins: [terrainReports],
  // GitHub Pages serves project sites under /<repo>/; Netlify and local dev use /.
  base: process.env['BASE_PATH'] ?? '/',
  server: { port: 5173, ...(proxy ? { proxy } : {}) },
  build: { target: 'es2022' },
});
