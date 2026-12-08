import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_RULES, commitRules, ensureRepo, parseRules, readRules, readRulesFile, renderBlock, withRules } from '../src/rules.ts';

test('choices are cleaned: unknown values fall back, free words stay one safe line', () => {
  const r = readRules({ arch: 'hexagonal', langs: ['python', 'cobol', 'typescript'], styles: 'eslint', tests: 'si', libs: 'Vue\n--> <script>`x`' });
  assert.deepEqual(r, { arch: 'modulos', langs: ['typescript', 'python'], styles: [], tests: 'si', libs: 'Vue -- script x' });
});

test('the block keeps the choices: written, then read back the same', () => {
  const r = { ...DEFAULT_RULES, langs: ['typescript' as const], styles: ['eslint' as const, 'prettier' as const], libs: 'Preact; sin jQuery' };
  const text = withRules('', r);
  assert.match(text, /^# Normas del proyecto/);
  assert.match(text, /escaparate/);
  assert.match(text, /Estilo: ESLint y Prettier/);
  assert.deepEqual(parseRules(text), r);
  assert.match(renderBlock(r, 'en'), /storefront[\s\S]*ESLint and Prettier/);
});

test('saving the form never touches what the player wrote outside the block', () => {
  const mine = '# Mis normas\n\nNada de clases.\n';
  const once = withRules(mine, DEFAULT_RULES);
  assert.ok(once.startsWith(mine.trimEnd()));
  const twice = withRules(`${once}\nY comentarios en inglés.\n`, { ...DEFAULT_RULES, arch: 'capas' });
  assert.match(twice, /Nada de clases\.[\s\S]*por capas[\s\S]*comentarios en inglés/);
  assert.equal(twice.match(/pac:normas \{/g)?.length, 1);
  assert.equal(parseRules(twice)?.arch, 'capas');
  assert.equal(parseRules(mine), undefined);
});

test('a commit on the bare repo as «jugador»: on an empty repo, on top of others, and none if nothing changed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-rules-'));
  const bare = join(dir, 'w', 'mundo-3');
  await ensureRepo(bare);
  assert.deepEqual(await readRulesFile(bare), { text: undefined, main: false });
  const first = await commitRules(bare, 'uno\n', 'Normas');
  assert.ok(first);
  assert.deepEqual(await readRulesFile(bare), { text: 'uno\n', main: true });
  // Someone else's work arrives; the rules go on top, keeping it.
  const work = join(dir, 'work');
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=dron-1', '-c', 'user.email=d@d', ...args], { cwd: work }).toString().trim();
  execFileSync('git', ['clone', '-q', bare, work]);
  writeFileSync(join(work, 'index.html'), '<h1>hola</h1>\n');
  git('add', '.'); git('commit', '-qm', 'Portada'); git('push', '-q', 'origin', 'HEAD:main');
  assert.ok(await commitRules(bare, 'dos\n', 'Normas, otra vez'));
  assert.equal(await commitRules(bare, 'dos\n', 'Igual'), undefined);
  git('pull', '-q', '--rebase', 'origin', 'main');
  assert.equal(readFileSync(join(work, 'AGENTS.md'), 'utf8'), 'dos\n');
  assert.equal(readFileSync(join(work, 'index.html'), 'utf8'), '<h1>hola</h1>\n');
  assert.equal(git('log', '-1', '--format=%an'), 'jugador');
});
