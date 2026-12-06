import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localRepo, parseLog, webOf } from '../src/git.ts';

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

test('the web page of the project\'s home, for links to its commits', () => {
  assert.equal(webOf('https://github.com/javi/pomodoro.git'), 'https://github.com/javi/pomodoro');
  assert.equal(webOf('https://x-access-token@gitlab.com/javi/pomodoro'), 'https://gitlab.com/javi/pomodoro', 'never the credentials');
  assert.equal(webOf('https://evil.example/javi/pomodoro.git'), undefined);
  assert.equal(webOf(undefined), undefined);
  const repo = localRepo('/repo', '/repo', 'https://github.com/javi/pomodoro');
  assert.equal(repo.webUrl!('a1', 'b2'), 'https://github.com/javi/pomodoro/compare/a1...b2');
});
