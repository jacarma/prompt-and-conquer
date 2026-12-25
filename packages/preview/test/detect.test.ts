import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detect, pieceName } from '../src/detect.ts';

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
  assert.deepEqual(detect(files({ 'package.json': pkg({ test: 'node --test' }, {}), 'index.html': '' })), { kind: 'static', roots: ['.'], checks: [{ name: 'tests', run: 'npm test' }] }, 'no deps, nothing to install');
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
  assert.deepEqual(detect(files({ 'README.md': '# x' })), { kind: 'none', reason: 'No index.html, package.json or .pac/world.json at the root' });
});

test('the arch\'s pieces: the manifest\'s check and test, else package.json\'s lint, typecheck and test', () => {
  const site = { build: 'npm run build', static: 'dist' };
  const world = (c: object, more: Record<string, string> = {}) => detect(files({ '.pac/world.json': JSON.stringify(c), ...more }));
  assert.deepEqual(world({ ...site, check: ['npx biome check .', 'npx tsc --noEmit'], test: 'npx vitest run' }), {
    kind: 'static', roots: ['dist'], build: 'npm run build',
    checks: [{ name: 'biome', run: 'npx biome check .' }, { name: 'tsc', run: 'npx tsc --noEmit' }, { name: 'tests', run: 'npx vitest run' }],
  });
  assert.deepEqual(world({ ...site, check: 'ruff check .' }), { kind: 'static', roots: ['dist'], build: 'npm run build', checks: [{ name: 'ruff', run: 'ruff check .' }] });
  const pkg = JSON.stringify({ scripts: { lint: 'eslint .', typecheck: 'tsc --noEmit', test: 'vitest run' } });
  // The manifest saying nothing about pieces: package.json's count. Saying none: none.
  assert.deepEqual(world(site, { 'package.json': pkg }).kind === 'static' && (world(site, { 'package.json': pkg }) as { checks?: unknown }).checks, [
    { name: 'lint', run: 'npm run lint' }, { name: 'types', run: 'npm run typecheck' }, { name: 'tests', run: 'npm test' },
  ]);
  assert.equal((world({ ...site, check: [] }, { 'package.json': pkg }) as { checks?: unknown }).checks, undefined);
  // npm init's placeholder isn't a test.
  const init = JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } });
  assert.equal((detect(files({ 'package.json': init, 'index.html': '' })) as { checks?: unknown }).checks, undefined);
  // The older manifest still counts.
  assert.equal(detect(files({ '.pac/preview.json': JSON.stringify({ static: '.', test: 'node --test' }) })).kind, 'static');
});

test('a piece\'s name: the tool, not the runner', () => {
  assert.equal(pieceName('npx biome check .'), 'biome');
  assert.equal(pieceName('npm run lint'), 'lint');
  assert.equal(pieceName('python -m pytest'), 'pytest');
  assert.equal(pieceName('./node_modules/.bin/eslint .'), 'eslint');
});
