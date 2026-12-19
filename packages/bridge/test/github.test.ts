import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Remote } from '@pac/protocol';
import { checkRepo, githubPort, isInMain, listRepos, parseRepo, pushMain } from '../src/github.ts';
import type { RepoRef } from '../src/github.ts';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd }).toString().trim();

test('GitHub repo addresses, however they were copied', () => {
  for (const u of [
    'https://github.com/ana/tienda', 'github.com/ana/tienda.git', 'https://github.com/ana/tienda/', ' https://www.github.com/ana/tienda.git ',
    'ana/tienda', 'https://github.com/ana/tienda/tree/main', 'http://github.com/ana/tienda', 'https://github.com/ana/tienda?tab=readme-ov-file#x',
    'git@github.com:ana/tienda.git', 'ssh://git@github.com/ana/tienda.git',
  ]) {
    assert.equal(parseRepo(u)?.web, 'https://github.com/ana/tienda', u);
  }
  assert.equal(parseRepo('https://github.com/ana/tienda')?.clone, 'https://github.com/ana/tienda.git');
  for (const u of ['https://gitlab.com/ana/tienda', 'git@gitlab.com:ana/tienda.git', 'https://github.com/ana', 'ana', 'https://github.com/ana/..', 'https://evil.com/github.com/ana/x', 'github.com.evil.com/ana/x']) {
    assert.equal(parseRepo(u), undefined, u);
  }
});

/** A fake GitHub API: path → status (and body). */
const fakeApi = (routes: Record<string, [number, unknown?, Record<string, string>?]>): typeof fetch => (async (url: string | URL) => {
  const path = String(url).replace('https://api.github.com/repos/ana/tienda', '');
  const [status, body, headers] = routes[path] ?? [404];
  return new Response(JSON.stringify(body ?? {}), { status, ...(headers ? { headers } : {}) });
}) as typeof fetch;

test('the token must reach the repo, be fine-grained and do no more than contents', async () => {
  const repo = parseRepo('github.com/ana/tienda')!;
  const good = { '': [200, {}], '/branches?per_page=100': [200, []] } as Record<string, [number, unknown?]>;
  assert.deepEqual(await checkRepo(repo, 't', fakeApi(good)), { ok: true });
  assert.deepEqual(await checkRepo(repo, 't', fakeApi({ ...good, '/branches?per_page=100': [200, [{ name: 'main', commit: { sha: 'abc' } }]] })), { ok: true, main: 'abc' });
  const no = async (routes: Record<string, [number, unknown?, Record<string, string>?]>, re: RegExp) => {
    const c = await checkRepo(repo, 't', fakeApi(routes));
    assert.ok(!c.ok && re.test(c.message), JSON.stringify(c));
  };
  await no({ '': [401] }, /doesn't accept the token/);
  await no({ '': [404] }, /doesn't exist/);
  await no({ ...good, '': [200, {}, { 'x-oauth-scopes': 'repo' }] }, /classic token/);
  await no({ ...good, '/actions/secrets': [200, {}] }, /secrets/);
  await no({ ...good, '/hooks': [200, []] }, /administer/);
  await no({ '': [200, {}] }, /Contents/);
  await no({ ...good, '/branches?per_page=100': [200, [{ name: 'master', commit: { sha: 'x' } }]] }, /no «main»/);
});

test('main is copied, never forced; the token never shows in errors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-gh-'));
  const world = join(dir, 'world.git'), github = join(dir, 'github.git'), work = join(dir, 'work');
  git(dir, 'init', '-q', '--bare', '-b', 'main', world);
  git(dir, 'init', '-q', '--bare', '-b', 'main', github);
  git(dir, 'clone', '-q', world, work);
  writeFileSync(join(work, 'a.txt'), '1');
  git(work, 'add', '.');
  git(work, 'commit', '-qm', 'uno');
  git(work, 'push', '-q', 'origin', 'main');
  const one = git(work, 'rev-parse', 'HEAD');
  await pushMain(world, github, 'secreto-123', one);
  assert.equal(git(dir, `--git-dir=${github}`, 'rev-parse', 'main'), one);
  assert.ok(await isInMain(world, one));

  // Someone changes GitHub meanwhile: the next copy is refused, not forced.
  const other = join(dir, 'other');
  git(dir, 'clone', '-q', github, other);
  writeFileSync(join(other, 'b.txt'), 'x');
  git(other, 'add', '.');
  git(other, 'commit', '-qm', 'en github');
  git(other, 'push', '-q', 'origin', 'main');
  writeFileSync(join(work, 'a.txt'), '2');
  git(work, 'commit', '-qam', 'dos');
  git(work, 'push', '-q', 'origin', 'main');
  const two = git(work, 'rev-parse', 'HEAD');
  await assert.rejects(pushMain(world, github, 'secreto-123', two), (e: Error) => /aren't overwritten/.test(e.message) && !e.message.includes('secreto-123'));
  assert.ok(!(await isInMain(world, git(other, 'rev-parse', 'HEAD'))));
});

test('the GitHub port copies each new main, keeps the token to itself, and closes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-gh-'));
  const world = join(dir, 'world.git'), github = join(dir, 'github.git'), work = join(dir, 'work');
  git(dir, 'init', '-q', '--bare', '-b', 'main', world);
  git(dir, 'init', '-q', '--bare', '-b', 'main', github);
  git(dir, 'clone', '-q', world, work);
  writeFileSync(join(work, 'a.txt'), '1');
  git(work, 'add', '.');
  git(work, 'commit', '-qm', 'uno');
  git(work, 'push', '-q', 'origin', 'main');
  const one = git(work, 'rev-parse', 'HEAD');
  // Opened earlier (open() checks against the real GitHub): what it left on disk.
  const file = join(dir, 'github.json');
  writeFileSync(file, JSON.stringify({ url: 'https://github.com/ana/tienda', clone: github, token: 'tok' }));
  const seen: Remote[] = [];
  const port = githubPort({ file, gitDir: world, head: async () => git(dir, `--git-dir=${world}`, 'rev-parse', 'main'), publish: (r) => seen.push(r), every: 50 });
  try {
    for (let i = 0; i < 100 && !seen.some((r) => r.state === 'ok'); i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(seen.map((r) => r.state), ['copying', 'ok']);
    assert.equal(git(dir, `--git-dir=${github}`, 'rev-parse', 'main'), one);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).pushed, one);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(await port.open('https://gitlab.com/ana/x', 'github_pat_0123456789abcdefghij'), 'That doesn\'t look like a GitHub repo (user/repo, or its address).');
    port.close();
    assert.deepEqual(seen.at(-1), { state: 'closed' });
    assert.throws(() => statSync(file));
  } finally {
    port.stop();
  }
});

test('the repos a token reaches', async () => {
  const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  assert.deepEqual(((await listRepos('t', answer([{ full_name: 'ana/tienda' }]))) as RepoRef[]).map((r) => r.web), ['https://github.com/ana/tienda']);
  assert.equal(((await listRepos('t', answer([{ full_name: 'ana/a' }, { full_name: 'ana/b' }]))) as RepoRef[]).length, 2);
  assert.match((await listRepos('t', answer([]))) as string, /doesn't reach any repo/);
  assert.match((await listRepos('t', answer({}, 401))) as string, /doesn't accept the token/);
});
