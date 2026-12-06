import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detect } from '../src/detect.ts';

const files = (map: Record<string, string>) => ({ has: (p: string) => p in map, read: (p: string) => map[p] });

test('a page as it is: its files', () => {
  assert.deepEqual(detect(files({ 'index.html': '<h1>hola</h1>' })), { kind: 'static', roots: ['.'] });
});

test('node projects: a start script is a server; a build, the files it leaves', () => {
  const pkg = (scripts: object, deps: object = { vite: '7' }) => JSON.stringify({ scripts, devDependencies: deps });
  assert.deepEqual(detect(files({ 'package.json': pkg({ start: 'node server.js', build: 'tsc' }), 'package-lock.json': '{}' })), {
    kind: 'server', start: 'npm run start', install: 'npm ci --no-audit --no-fund', build: 'npm run build',
  });
  assert.deepEqual(detect(files({ 'package.json': pkg({ build: 'vite build' }) })), {
    kind: 'static', roots: ['dist', 'build', 'out'], install: 'npm install --no-audit --no-fund', build: 'npm run build',
  });
  assert.deepEqual(detect(files({ 'package.json': pkg({ test: 'node --test' }, {}), 'index.html': '' })), { kind: 'static', roots: ['.'] }, 'no deps, nothing to install');
  assert.equal(detect(files({ 'package.json': pkg({ test: 'x' }) })).kind, 'none');
  assert.equal(detect(files({ 'package.json': 'nope' })).kind, 'none');
});

test('what the agent says in .pac/preview.json wins, within the checkout', () => {
  const pac = (c: object) => files({ '.pac/preview.json': JSON.stringify(c), 'index.html': '' });
  assert.deepEqual(detect(pac({ install: 'pip install -r requirements.txt', start: 'python3 app.py' })), { kind: 'server', start: 'python3 app.py', install: 'pip install -r requirements.txt' });
  assert.deepEqual(detect(pac({ static: 'site' })), { kind: 'static', roots: ['site'] });
  assert.equal(detect(pac({ static: '../../etc' })).kind, 'none', 'no way out of the checkout');
  assert.equal(detect(pac({ static: '/etc' })).kind, 'none');
  assert.equal(detect(pac({})).kind, 'none');
});

test('nothing to run', () => {
  assert.deepEqual(detect(files({ 'README.md': '# x' })), { kind: 'none', reason: 'No hay index.html, package.json ni .pac/preview.json en la raíz' });
});
