import { spawn } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Remote } from '@pac/protocol';
import { tr } from './lang.ts';

/**
 * The GitHub port: the world's repo gets a remote. The player makes an empty
 * repo and a fine-grained token for that one repo (Contents only); from then
 * on each new main is copied there, never forced.
 *
 * The bridge does the copying, not the agent's container: the token is never
 * where agent-written code runs. It is kept in the world's data (mode 600).
 */

export interface RepoRef { owner: string; name: string; web: string; clone: string }

/**
 * A GitHub repo however it was copied: «owner/name», its page (any page of
 * it: …/tree/main, …?tab=readme), its clone URL, or its SSH address. Other hosts, no.
 */
export function parseRepo(input: string): RepoRef | undefined {
  const s = input.trim().replace(/[?#].*$/, '');
  const m = /^(?:(?:(?:https?|ssh|git):\/\/)?(?:git@)?(?:www\.)?github\.com[/:])?([A-Za-z0-9-]{1,39})\/([\w.-]{1,100}?)(?:\.git)?(?:\/.*)?$/.exec(s);
  if (!m || m[2] === '.' || m[2] === '..') return undefined;
  const [, owner, name] = m as unknown as [string, string, string];
  return { owner, name, web: `https://github.com/${owner}/${name}`, clone: `https://github.com/${owner}/${name}.git` };
}

type Check = { ok: true; main?: string } | { ok: false; message: string };

/** The repos a token reaches (the first 100), or what to tell the player. */
export async function listRepos(token: string, get: typeof fetch = fetch): Promise<RepoRef[] | string> {
  let r: Response;
  try {
    r = await get('https://api.github.com/user/repos?per_page=100&sort=updated', {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'prompt-and-conquer' },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return tr('Couldn\'t talk to GitHub. Is there a connection?');
  }
  if (r.status === 401) return tr('GitHub doesn\'t accept the token: expired, or copied wrong?');
  if (!r.ok) return tr('GitHub answered {status}.', { status: r.status });
  const repos = ((await r.json()) as { full_name?: unknown }[])
    .map((x) => (typeof x.full_name === 'string' ? parseRepo(x.full_name) : undefined))
    .filter((x): x is RepoRef => !!x);
  return repos.length ? repos : tr('The token doesn\'t reach any repo: under «Repository access», choose «Only select repositories» and the repo.');
}

/**
 * Whether `token` is right for `repo`: it reaches it, it is fine-grained (a
 * classic token opens every repo of its owner), and it can't do more than
 * contents (no secrets, no admin). `main`: what GitHub's main is, if any.
 */
export async function checkRepo(repo: RepoRef, token: string, get: typeof fetch = fetch): Promise<Check> {
  const api = (path: string) => get(`https://api.github.com/repos/${repo.owner}/${repo.name}${path}`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'prompt-and-conquer' },
    signal: AbortSignal.timeout(15_000),
  });
  let r: Response;
  try {
    r = await api('');
  } catch {
    return { ok: false, message: tr('Couldn\'t talk to GitHub. Is there a connection?') };
  }
  if (r.status === 401) return { ok: false, message: tr('GitHub doesn\'t accept the token: expired, or copied wrong?') };
  if (r.status === 404 || r.status === 403) return { ok: false, message: tr('That repo doesn\'t exist, or the token has no access to it.') };
  if (!r.ok) return { ok: false, message: tr('GitHub answered {status}.', { status: r.status }) };
  if (r.headers.get('x-oauth-scopes') !== null) {
    return { ok: false, message: tr('It\'s a classic token: it opens all your repos. Create a «fine-grained» one just for this repo, with «Contents» permission.') };
  }
  for (const [path, what] of [['/actions/secrets', tr('read the secrets')], ['/hooks', tr('administer')]] as const) {
    const x = await api(path).catch(() => undefined);
    if (x?.ok) return { ok: false, message: tr('The token can {what} of the repo: give it only the «Contents» permission.', { what }) };
  }
  const b = await api('/branches?per_page=100').catch(() => undefined);
  if (!b?.ok) return { ok: false, message: tr('The token can\'t read the repo\'s contents: give it the «Contents» permission (read and write).') };
  const branches = (await b.json()) as { name?: string; commit?: { sha?: string } }[];
  const main = branches.find((x) => x.name === 'main')?.commit?.sha;
  if (branches.length && !main) return { ok: false, message: tr('The repo already has branches, but no «main»: use an empty repo.') };
  return main ? { ok: true, main } : { ok: true };
}

const run = (args: string[], env: Record<string, string> = {}) => new Promise<string>((ok, ko) => {
  const p = spawn('git', args, { env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env } });
  let out = '', err = '';
  p.stdout.on('data', (d: Buffer) => (out += d.toString()));
  p.stderr.on('data', (d: Buffer) => (err += d.toString()));
  p.on('error', ko);
  p.on('close', (code) => (code === 0 ? ok(out.trim()) : ko(new Error(err.trim() || `git ${args.at(-3) ?? ''}: ${code}`))));
});

/** Whether `sha` is already in the local repo's main (so copying main onto it is not forcing). */
export async function isInMain(gitDir: string, sha: string): Promise<boolean> {
  try {
    await run(['-c', 'safe.directory=*', `--git-dir=${gitDir}`, 'merge-base', '--is-ancestor', sha, 'refs/heads/main']);
    return true;
  } catch {
    return false;
  }
}

/** Copies `sha` to the remote's main. Never forced: if GitHub moved on, git refuses. */
export async function pushMain(gitDir: string, clone: string, token: string, sha: string): Promise<void> {
  // The token goes in the environment, read by the helper when git asks: not in the arguments.
  const helper = '!f() { test "$1" = get || exit 0; echo username=x-access-token; echo "password=$PAC_GH_TOKEN"; }; f';
  try {
    await run(['-c', 'safe.directory=*', '-c', 'credential.helper=', '-c', `credential.helper=${helper}`, `--git-dir=${gitDir}`, 'push', '--quiet', clone, `${sha}:refs/heads/main`], { PAC_GH_TOKEN: token });
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).split(token).join('…');
    if (/non-fast-forward|fetch first|rejected/.test(msg)) throw new Error(tr('GitHub has changes that aren\'t here: they aren\'t overwritten. Bring them into the game or undo them on GitHub.'));
    if (/workflow/.test(msg)) throw new Error(tr('GitHub won\'t take changes to .github/workflows with this token (on purpose: the agent doesn\'t write workflows).'));
    throw new Error(msg.split('\n').slice(-3).join(' ').slice(0, 300));
  }
}

interface Saved { url: string; clone: string; token: string; pushed?: string }

/** Opening the port: done (undefined), an error message, or the repos to choose from (the token reaches several). */
export type OpenResult = undefined | string | { choose: string[] };

export interface GithubPort {
  /**
   * Opens it with this repo and token, after checking them. With no repo
   * (`url` empty), the one the token reaches; if it reaches several, they
   * come back to choose from (owner/name).
   */
  open(url: string, token: string): Promise<OpenResult>;
  close(): void;
  stop(): void;
}

/**
 * Keeps the world's main copied to GitHub. `publish` gets every state change;
 * `head` says what main is now.
 */
export function githubPort(opts: {
  file: string;
  gitDir: string;
  head: () => Promise<string | undefined>;
  publish: (r: Remote) => void;
  every?: number;
  fetch?: typeof fetch;
}): GithubPort {
  let saved: Saved | undefined = existsSync(opts.file) ? (JSON.parse(readFileSync(opts.file, 'utf8')) as Saved) : undefined;
  let busy = false, stopped = false;
  let failed: { sha: string; at: number } | undefined;
  const save = () => {
    if (!saved) return void rmSync(opts.file, { force: true });
    writeFileSync(opts.file, JSON.stringify(saved), { mode: 0o600 });
    chmodSync(opts.file, 0o600);
  };

  async function tick(): Promise<void> {
    const s = saved;
    if (!s || busy) return;
    const head = await opts.head();
    // A failure is retried with the next commit, or after a minute.
    if (!head || head === s.pushed || (failed?.sha === head && Date.now() - failed.at < 60_000)) return;
    busy = true;
    opts.publish({ state: 'copying', url: s.url, sha: head });
    try {
      await pushMain(opts.gitDir, s.clone, s.token, head);
      if (saved !== s) return;
      s.pushed = head;
      failed = undefined;
      save();
      opts.publish({ state: 'ok', url: s.url, sha: head });
    } catch (e) {
      failed = { sha: head, at: Date.now() };
      if (saved === s) opts.publish({ state: 'failed', url: s.url, sha: head, error: e instanceof Error ? e.message : String(e) });
    } finally {
      busy = false;
    }
  }
  const loop = () => {
    if (stopped) return;
    void tick().finally(() => setTimeout(loop, opts.every ?? 5_000));
  };
  loop();

  return {
    async open(url, token) {
      const t = token.trim();
      if (!/^[\w-]{20,255}$/.test(t)) return tr('That doesn\'t look like a GitHub token.');
      // No repo chosen: the token knows (a fine-grained token for one repo reaches only that one).
      let repo: RepoRef | undefined;
      if (url.trim()) {
        repo = parseRepo(url);
        if (!repo) return tr('That doesn\'t look like a GitHub repo (user/repo, or its address).');
      } else {
        const all = await listRepos(t, opts.fetch);
        if (typeof all === 'string') return all;
        if (all.length > 1) return { choose: all.map((r) => `${r.owner}/${r.name}`) };
        repo = all[0]!;
      }
      const c = await checkRepo(repo, t, opts.fetch);
      if (!c.ok) return c.message;
      if (c.main && !(await isInMain(opts.gitDir, c.main))) {
        return tr('The GitHub repo has a history this world doesn\'t have: use an empty repo.');
      }
      saved = { url: repo.web, clone: repo.clone, token: t, ...(c.main ? { pushed: c.main } : {}) };
      failed = undefined;
      save();
      opts.publish({ state: 'ok', url: repo.web, ...(c.main ? { sha: c.main } : {}) });
      void tick();
      return undefined;
    },
    close() {
      saved = undefined;
      save();
      opts.publish({ state: 'closed' });
    },
    stop() { stopped = true; },
  };
}
