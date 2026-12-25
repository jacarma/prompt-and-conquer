import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createServer, request } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { connect } from 'node:net';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { detect } from './detect.ts';
import type { Plan } from './detect.ts';

/** One of the arch's pieces, as the game shows it (protocol's ArchPiece). */
interface ArchPiece { name: string; state: 'waiting' | 'running' | 'ok' | 'failed' | 'skipped'; ms?: number }

/**
 * The port's supervisor. Watches main in the project repo; for each new
 * commit, checks it out, installs, passes it through the arch (the
 * manifest's checks and tests, one by one), builds and starts it, and only
 * then swaps it in: the last good version keeps serving until a new one
 * passes and works.
 *
 *   :3000  the product (what the player visits, through Caddy)
 *   :9000  GET /status (for the bridge), POST /enable and /disable (open and close the port)
 *
 * It runs agent-written code (install scripts, builds, servers): only ever
 * inside its sandbox container, with no secrets and egress through the proxy.
 */

const env = process.env;
const REPO = env['PREVIEW_REPO'] ?? '/repo';
const WORK = env['PREVIEW_WORK'] ?? '/srv';
const CACHE = env['PREVIEW_CACHE'] ?? '/cache';
const PORT = Number(env['PORT'] ?? 3000);
const STATUS_PORT = Number(env['STATUS_PORT'] ?? 9000);
const POLL_MS = Number(env['PREVIEW_POLL_MS'] ?? 3000);
const STEP_TIMEOUT_MS = 5 * 60_000;
const START_TIMEOUT_MS = 90_000;

type State = 'off' | 'building' | 'ready' | 'failed' | 'unsupported';
interface Status { state: State; sha?: string; kind?: 'static' | 'server'; error?: string; log: string[]; shownSha?: string; arch?: ArchPiece[] }

interface Live { sha: string; plan: Plan; dir: string; root?: string; child?: ChildProcess; port?: number }

const enabledFile = join(CACHE, 'enabled');
let enabled = env['PREVIEW_ENABLED'] === '1' || existsSync(enabledFile);
let status: Status = { state: enabled ? 'building' : 'off', log: [] };
let live: Live | undefined;
let target: string | undefined;
let building = false;
let nextPort = 3001;

const log: string[] = [];
const note = (line: string) => {
  for (const l of line.split('\n')) if (l.trim()) log.push(l.slice(0, 300));
  log.splice(0, Math.max(0, log.length - 200));
};
const setStatus = (s: Omit<Status, 'log' | 'shownSha'>) => {
  // Closed while a build was running: it doesn't reopen the port.
  if (!enabled && s.state !== 'off') return;
  status = { ...s, log: log.slice(-30), ...(live ? { shownSha: live.sha } : {}) };
  console.log(`[preview] ${s.state}${s.sha ? ` ${s.sha.slice(0, 7)}` : ''}${s.error ? `: ${s.error}` : ''}`);
};

/** Runs a shell command in `cwd`, logging its output; rejects on failure or timeout. */
function sh(cmd: string, cwd: string, timeoutMs = STEP_TIMEOUT_MS): Promise<void> {
  note(`$ ${cmd}`);
  return new Promise((ok, ko) => {
    const p = spawn('sh', ['-c', cmd], { cwd, env: { ...env, CI: '1', npm_config_cache: join(CACHE, 'npm') } });
    p.stdout.on('data', (d: Buffer) => note(d.toString()));
    p.stderr.on('data', (d: Buffer) => note(d.toString()));
    const t = setTimeout(() => { p.kill('SIGKILL'); ko(new Error(`«${cmd}» took more than ${timeoutMs / 60_000} min`)); }, timeoutMs);
    p.on('close', (code) => { clearTimeout(t); if (code === 0) ok(); else ko(new Error(`«${cmd}» ended with an error (${code})`)); });
  });
}

const git = (args: string[]) => new Promise<string>((ok, ko) => {
  const p = spawn('git', ['-c', 'safe.directory=*', `--git-dir=${REPO}`, ...args]);
  let out = '';
  p.stdout.on('data', (d: Buffer) => (out += d.toString()));
  p.on('close', (code) => (code === 0 ? ok(out.trim()) : ko(new Error(`git ${args[0]}: ${code}`))));
});

/** A fresh checkout of `sha`, outside the repo (git archive: no .git, no hooks). */
async function checkout(sha: string): Promise<string> {
  const dir = join(WORK, sha.slice(0, 12));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  await sh(`git -c safe.directory='*' --git-dir='${REPO}' archive '${sha}' | tar -x -C '${dir}'`, WORK, 60_000);
  return dir;
}

/** Waits until something answers on `port`. */
async function answers(port: number, child: ChildProcess): Promise<void> {
  const until = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`the server stopped while starting (${child.exitCode})`);
    const up = await new Promise<boolean>((r) => {
      const s = connect(port, '127.0.0.1', () => { s.end(); r(true); });
      s.on('error', () => r(false));
    });
    if (up) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`nothing answers on port ${port} after ${START_TIMEOUT_MS / 1000} s (does it use the PORT variable?)`);
}

async function build(sha: string): Promise<void> {
  target = sha;
  building = true;
  log.length = 0;
  setStatus({ state: 'building', sha });
  let child: ChildProcess | undefined;
  let arch: ArchPiece[] = [];
  try {
    const dir = await checkout(sha);
    const plan = detect({ has: (p) => existsSync(join(dir, p)), read: (p) => (existsSync(join(dir, p)) ? readFileSync(join(dir, p), 'utf8') : undefined) });
    if (plan.kind === 'none') {
      setStatus({ state: 'unsupported', sha, error: plan.reason });
      return;
    }
    if (plan.install) await sh(plan.install, dir);
    // The arch: each piece in turn; the first that fails stops the version.
    const pieces = plan.checks ?? [];
    arch = pieces.map((p) => ({ name: p.name, state: 'waiting' }));
    for (const [i, piece] of pieces.entries()) {
      if (target !== sha) throw new Error('overtaken by a newer commit');
      arch[i] = { name: piece.name, state: 'running' };
      setStatus({ state: 'building', sha, arch: [...arch] });
      const t0 = Date.now();
      try {
        await sh(piece.run, dir);
        arch[i] = { name: piece.name, state: 'ok', ms: Date.now() - t0 };
      } catch (e) {
        arch[i] = { name: piece.name, state: 'failed', ms: Date.now() - t0 };
        for (let j = i + 1; j < arch.length; j++) arch[j] = { name: arch[j]!.name, state: 'skipped' };
        throw new Error(`«${piece.name}» didn't pass at the arch${e instanceof Error ? `: ${e.message}` : ''}`);
      }
    }
    if (arch.length) setStatus({ state: 'building', sha, arch: [...arch] });
    if (plan.build) await sh(plan.build, dir);
    const next: Live = { sha, plan, dir };
    if (plan.kind === 'static') {
      const root = plan.roots.find((r) => existsSync(join(dir, r, 'index.html')));
      if (!root) throw new Error(`no index.html in ${plan.roots.join(', ')}`);
      next.root = resolve(dir, root);
    } else {
      // A port of its own, so the version being replaced keeps serving meanwhile.
      const port = nextPort;
      nextPort = nextPort === 3001 ? 3002 : 3001;
      note(`$ ${plan.start}   (PORT=${port})`);
      child = spawn('sh', ['-c', plan.start], { cwd: dir, env: { ...env, PORT: String(port), HOST: '0.0.0.0', NODE_ENV: 'production' }, detached: true });
      child.stdout?.on('data', (d: Buffer) => note(d.toString()));
      child.stderr?.on('data', (d: Buffer) => note(d.toString()));
      await answers(port, child);
      next.child = child;
      next.port = port;
    }
    if (target !== sha) throw new Error('overtaken by a newer commit');
    const old = live;
    live = next;
    if (old?.child?.pid) try { process.kill(-old.child.pid, 'SIGTERM'); } catch { /* already gone */ }
    if (old && old.dir !== next.dir) rmSync(old.dir, { recursive: true, force: true });
    setStatus({ state: 'ready', sha, kind: plan.kind, ...(arch.length ? { arch } : {}) });
  } catch (e) {
    if (child?.pid) try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    const error = e instanceof Error ? e.message : String(e);
    note(error);
    // A newer commit took over: its own build reports.
    if (target === sha) setStatus({ state: 'failed', sha, error, ...(arch.length ? { arch } : {}) });
  } finally {
    building = false;
  }
}

/** Stops serving the version that is up, and forgets it. */
function dropLive(): void {
  const old = live;
  live = undefined;
  if (old?.child?.pid) try { process.kill(-old.child.pid, 'SIGTERM'); } catch { /* already gone */ }
  if (old) rmSync(old.dir, { recursive: true, force: true });
}

async function poll(): Promise<void> {
  if (!enabled) return;
  const sha = await git(['rev-parse', '--verify', '--quiet', 'refs/heads/main']).catch(() => '');
  if (!sha) {
    // Another world, still empty: what was up belonged to the one before.
    if (live) { target = undefined; dropLive(); }
    if (status.state !== 'unsupported') setStatus({ state: 'unsupported', error: 'The project has nothing on main yet' });
    return;
  }
  if (sha !== target && !building) await build(sha);
}

// --- The product, on :3000 -------------------------------------------------

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.glb': 'model/gltf-binary',
};

const page = (res: ServerResponse, status: number, title: string, text: string) =>
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    .end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font:16px system-ui;margin:2em;max-width:36em"><h1 style="font-size:1.3em">${title}</h1><p>${text}</p>`);

async function serveStatic(root: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  let file = normalize(join(root, path));
  if (file !== root && !file.startsWith(root + sep)) return void res.writeHead(403).end();
  try {
    if (statSync(file).isDirectory()) {
      if (!path.endsWith('/')) return void res.writeHead(301, { location: `${path}/` }).end();
      file = join(file, 'index.html');
    }
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    // A single-page app: unknown paths without an extension get its index.
    if (!extname(path) && existsSync(join(root, 'index.html'))) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
      return void res.end(await readFile(join(root, 'index.html')));
    }
    page(res, 404, 'Not here', `There is nothing at <code>${path.replace(/[<>&"]/g, '')}</code>.`);
  }
}

const app = createServer((req, res) => {
  const l = live;
  if (!enabled) return page(res, 503, 'The port is closed', 'Open it from the game, in «Explore».');
  if (!l) {
    const why = status.state === 'building' ? 'The first version is being built: come back in a moment.' : status.error ?? 'Nothing to show yet.';
    return page(res, 503, 'The port is still empty', why);
  }
  if (l.root) return void serveStatic(l.root, req, res);
  const up = request({ host: '127.0.0.1', port: l.port, path: req.url, method: req.method, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on('error', () => page(res, 502, 'The server doesn\'t answer', 'The app has stopped or isn\'t responding.'));
  req.pipe(up);
});
// WebSockets (dev servers, live apps): a plain byte pipe to the app.
app.on('upgrade', (req, socket, head) => {
  const l = live;
  if (!l?.port) return socket.destroy();
  const up = connect(l.port, '127.0.0.1', () => {
    up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${String(v)}`).join('\r\n')}\r\n\r\n`);
    up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  up.on('error', () => socket.destroy());
  socket.on('error', () => up.destroy());
});
app.listen(PORT, '0.0.0.0');

// --- Status and switch, on :9000 -------------------------------------------

createServer((req, res) => {
  if (req.url === '/status' && req.method === 'GET') {
    return void res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(status));
  }
  if (req.url === '/enable' && req.method === 'POST') {
    if (!enabled) {
      enabled = true;
      mkdirSync(CACHE, { recursive: true });
      writeFileSync(enabledFile, new Date().toISOString());
      setStatus({ state: 'building' });
      void poll();
    }
    return void res.writeHead(204).end();
  }
  if (req.url === '/disable' && req.method === 'POST') {
    if (enabled) {
      enabled = false;
      rmSync(enabledFile, { force: true });
      // A build in flight sees it was overtaken, and stops its server.
      target = undefined;
      dropLive();
      log.length = 0;
      setStatus({ state: 'off' });
    }
    return void res.writeHead(204).end();
  }
  res.writeHead(404).end();
}).listen(STATUS_PORT, '0.0.0.0');

mkdirSync(WORK, { recursive: true });
// Checkouts left by a previous run: nothing is serving them any more.
for (const d of await readdir(WORK).catch(() => [])) rmSync(join(WORK, d), { recursive: true, force: true });
console.log(`[preview] product on :${PORT}, status on :${STATUS_PORT}; ${enabled ? 'open' : 'closed until the port is opened'}`);
const tick = async () => {
  await poll().catch((e: unknown) => console.error('[preview]', e));
  setTimeout(() => void tick(), POLL_MS);
};
void tick();
