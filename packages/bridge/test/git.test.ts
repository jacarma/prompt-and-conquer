import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localRepo, parseLog } from '../src/git.ts';

test('git log is read into changes, with lines added plus removed', () => {
  const out = '\x1eabc1234567\x1fAñadir la lista\n\n10\t2\tindex.html\n-\t-\tlogo.png\n\x1edef7654321\x1fPrimer commit\n\n5\t0\tREADME.md\n';
  assert.deepEqual(parseLog(out), [
    { id: 'abc1234', message: 'Añadir la lista', lines: 12 },
    { id: 'def7654', message: 'Primer commit', lines: 5 },
  ]);
});

test('a bare repo: its head on main, and what changed since a commit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-git-'));
  const bare = join(dir, 'repo.git');
  const work = join(dir, 'work');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd }).toString().trim();
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  const repo = localRepo(bare, '/repo');
  assert.equal(await repo.head(), undefined, 'nothing pushed yet');
  execFileSync('git', ['clone', '-q', bare, work]);
  writeFileSync(join(work, 'a.txt'), 'uno\ndos\n');
  git(work, 'add', '.'); git(work, 'commit', '-qm', 'Primero'); git(work, 'push', '-q', 'origin', 'HEAD:main');
  const first = await repo.head();
  assert.equal(first, git(work, 'rev-parse', 'HEAD'));
  writeFileSync(join(work, 'b.txt'), 'tres\n');
  git(work, 'add', '.'); git(work, 'commit', '-qm', 'Segundo'); git(work, 'push', '-q', 'origin', 'HEAD:main');
  assert.deepEqual((await repo.changes!(first)).map((c) => [c.message, c.lines]), [['Segundo', 1]]);
  assert.equal((await repo.changes!(undefined)).length, 2);
  assert.equal(repo.url, '/repo');
});

test('links to the commits, once the project has a home (the GitHub port)', () => {
  let web: string | undefined;
  const repo = localRepo('/repo', '/repo', () => web);
  assert.equal(repo.webUrl!('a1', 'b2'), undefined);
  web = 'https://github.com/javi/pomodoro';
  assert.equal(repo.webUrl!('a1', 'b2'), 'https://github.com/javi/pomodoro/compare/a1...b2');
  assert.equal(repo.webUrl!(undefined, 'b2'), 'https://github.com/javi/pomodoro/commit/b2');
});

test('one drone\'s commits, told apart by the name its clone signs with', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-git-'));
  const bare = join(dir, 'repo.git'), work = join(dir, 'work');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  execFileSync('git', ['clone', '-q', bare, work]);
  const commit = (who: string, file: string) => {
    writeFileSync(join(work, file), who);
    execFileSync('git', ['-c', `user.name=${who}`, '-c', `user.email=${who}@pac.local`, 'add', '.'], { cwd: work });
    execFileSync('git', ['-c', `user.name=${who}`, '-c', `user.email=${who}@pac.local`, 'commit', '-qm', `De ${who}`], { cwd: work });
  };
  commit('dron-1', 'a.txt');
  const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: work }).toString().trim();
  commit('dron-2', 'b.txt');
  commit('dron-1', 'c.txt');
  execFileSync('git', ['push', '-q', 'origin', 'HEAD:main'], { cwd: work });
  const repo = localRepo(bare);
  assert.deepEqual((await repo.changes!(base, 'dron-1')).map((c) => c.message), ['De dron-1']);
  assert.deepEqual((await repo.changes!(base, 'dron-2')).map((c) => c.message), ['De dron-2']);
  assert.equal((await repo.changes!(base)).length, 2);
});
