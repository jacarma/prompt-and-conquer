import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import type { ResumeInput } from '@pac/protocol';
import type { EventLog } from './log.ts';
import { isPass, pass, redeem, ticket } from './port.ts';
import type { World } from './worlds.ts';
import type { SealKey } from './seal.ts';
import type { ProviderInfo } from './harness.ts';
import type { Lang } from './settings.ts';
import { isDrones, isLang } from './settings.ts';
import { tr } from './lang.ts';
import type { Rules } from './rules.ts';
import { MAX_TEXT, readRules } from './rules.ts';
import type { TailscaleStatus } from './tailscale.ts';
import { TAILSCALE_DNS_ADMIN } from './tailscale.ts';
import type { PushSubscription } from './push.ts';
import type { SessionRefusal } from './sessions.ts';
import { isSubscription } from './push.ts';

export interface ServerOptions {
  /** The world's history (in a world's routes). Without it, `/events` is 404. */
  log?: EventLog;
  /** Called with a validated ResumeInput from the client. */
  onResume?: (input: ResumeInput) => void;
  /** Someone is looking at this world (its event stream is open): call what it returns when they stop. */
  viewer?: () => () => void;
  /**
   * Each world's routes live under `/w/<id>/`: its history, orders, answers,
   * rules and ports. Undefined if there is no such world.
   */
  world?: (id: string) => Promise<Partial<ServerOptions> | undefined> | Partial<ServerOptions> | undefined;
  /** The studio's building tuning (buildings.json). Without it, the path is 404. */
  tuningFile?: string;
  /** The player asks for something to be built. Without it, `/order` is 404. */
  onOrder?: (text: string, moduleId?: string) => OrderResult;
  /** The built PWA (apps/client/dist). Without it, only the API is served. */
  staticDir?: string;
  heartbeatMs?: number;
  /**
   * The pairing token. With it, every API route but `backend.json` wants
   * `Authorization: Bearer <token>`; the PWA itself stays public (it's just
   * the app). Without it, the API is open: tests and the dev server only.
   */
  token?: string;
  /** Host names allowed besides IP addresses and localhost, e.g. a Tailscale name. */
  hosts?: readonly string[];
  /**
   * The port (the product's preview), if there is one: how to open it, and
   * where the PWA finds it (its own port on this host, or a full URL).
   */
  port?: { open: () => Promise<void>; close: () => Promise<void>; publicPort?: number; publicUrl?: string };
  /**
   * The worlds: the current one, the others, and how to create one or move
   * to another (the bridge restarts into it). Without it, `/worlds` is 404.
   */
  /**
   * The GitHub port: open it with a repo and a token (sealed with `seal`, or
   * plain from this machine only), or close it. Without it, `/github/*` is 404.
   */
  github?: { open: (url: string, token: string) => Promise<undefined | string | { choose: string[] }>; close: () => void; seal: SealKey };
  /**
   * The settings card: the model (among the signed-in providers') and the
   * language. Providers are signed in with start.sh, not here. Without it, `/settings` is 404.
   */
  settings?: {
    get: () => { model?: string; lang?: Lang; drones?: number };
    providers: () => Promise<ProviderInfo[]>;
    set: (s: { model?: string; lang?: Lang; drones?: number }) => void;
  };
  /**
   * The project's rules (AGENTS.md in the world's repo): the form's choices
   * or the whole text. Without it, `/rules` is 404.
   */
  rules?: {
    get: () => Promise<{ text: string; rules: Rules; form: boolean }>;
    save: (body: { rules: Rules } | { text: string }) => Promise<string | undefined>;
  };
  /**
   * Tailscale, if the bridge can see its socket: its status now, and the last
   * one seen. Up, the port is also on its HTTPS port (`TAILSCALE_PORT_HTTPS`).
   * Without it, `/tailscale` is 404.
   */
  tailscale?: { status: () => Promise<TailscaleStatus>; last: () => TailscaleStatus };
  /**
   * Sessions for the owner's devices through Tailscale (sessions.ts):
   * `POST /session` opens one, and its token is as good as the pairing
   * token. Without it, `/session` is 404. `sealKey`: the bridge's public key,
   * handed out with the token (the QR carries it otherwise).
   */
  sessions?: {
    open: (headers: IncomingMessage['headers']) => Promise<{ token: string; expiresAt: number; login: string } | SessionRefusal>;
    valid: (token: string) => boolean;
    sealKey: string;
  };
  /**
   * Notifications: the bridge's public key (devices subscribe with it), the
   * devices, and a test to one. Without it, `/push*` is 404.
   */
  push?: {
    publicKey: string;
    subscribe: (s: PushSubscription) => void;
    unsubscribe: (endpoint: string) => void;
    test: (endpoint: string) => Promise<boolean>;
  };
  /** Where the one preview is published (for `backend.json`, outside any world). */
  previewAt?: { publicUrl?: string; publicPort?: number };
  /** The worlds' screen: every world with a summary, and a new one. */
  worlds?: {
    list: () => (World & { summary: WorldSummary })[];
    create: (name: string) => World;
  };
}

/** What the worlds' screen shows of a world without entering it. */
export interface WorldSummary {
  buildings: number;
  /** Works under way now (each with its drone). */
  working: number;
  decisions: number;
  queue: number;
  /** Its last event (ISO), if any. */
  last?: string;
  /** Whether its agents are on (awake) or it sleeps. */
  awake: boolean;
}

const MAX_BODY = 64 * 1024;
/** Where Tailscale Serve publishes the port, beside the game's 443 (infra/sandbox/tailscale/start.sh). */
export const TAILSCALE_PORT_HTTPS = 8443;
const WORLD_PATH = /^\/w\/(mundo-\d{1,4})(\/.*)$/;
const MAX_ORDER = 4000;

export type OrderResult = { ok: true } | { ok: false; status: 404 | 409 | 503; message: string };

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

/**
 * Only names we know reach us. A page on some domain the attacker points at
 * this machine (DNS rebinding) would otherwise be same-origin with the API.
 * IP addresses can't be rebound, so any is fine; names must be listed.
 */
export function allowedHost(header: string | undefined, extra: readonly string[] = []): boolean {
  if (!header) return false;
  const host = header.startsWith('[') ? header.slice(0, header.indexOf(']') + 1) : header.replace(/:\d+$/, '');
  const h = host.toLowerCase().replace(/\.$/, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || /^\[[0-9a-f:.]+\]$/.test(h)) return true;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  return extra.some((x) => x.toLowerCase() === h);
}

const digest = (s: string) => createHash('sha256').update(s).digest();

/** The pairing token, or a session opened through Tailscale. No token configured: open (tests, dev). */
function authorized(header: string | undefined, opts: ServerOptions): boolean {
  if (opts.token === undefined) return true;
  if (rightToken(header, opts.token)) return true;
  const m = /^Bearer (ts_[\w-]{43})$/.exec(header ?? '');
  return !!m && !!opts.sessions?.valid(m[1]!);
}

/** Constant time, whatever the lengths. */
export function rightToken(header: string | undefined, token: string): boolean {
  const m = /^Bearer (.+)$/.exec(header ?? '');
  return !!m && timingSafeEqual(digest(m[1]!), digest(token));
}

/**
 * - `GET /events`: Server-Sent Events, one AG-UI event per message. The whole
 *   log first, then live. Event ids are log positions, so a reconnecting
 *   EventSource (Last-Event-ID, or `?since=`) gets only what it missed.
 * - `POST /resume`: the client's ResumeInput, as JSON.
 * - `POST /order`: `{ "text": "…", "moduleId"?: "…" }`, something to build,
 *   or an improvement of a building. 202, or 404/409/503 with `{ "message" }`.
 * - `GET`/`PUT /buildings.json`: the studio's building tuning; the map reads it.
 * - `POST /port/open`, `POST /port/close`: opens the port (starts building previews), or closes it.
 * - `POST /port/ticket`: `{ "path"?: "/…" }` → `{ "path": "/__pac/enter?t=…" }`, the
 *   way in to the port for this device (see port.ts).
 * - `GET /preview/enter?t=…`, `GET /preview/check`: the port's door, asked by
 *   Caddy on the port's origin: a ticket becomes a cookie; the cookie lets in.
 * - `GET /tailscale`: Tailscale's status, for the settings card.
 * - `GET /push`, `POST /push/*`: notifications (see pushRoute).
 * - `POST /session`: a session for the owner's devices through Tailscale (see sessionRoute).
 * - `GET /backend.json`: `{ "backend": "bridge", … }`, so the PWA knows to use it.
 * - Anything else: the PWA.
 *
 * Every request needs a known Host (see allowedHost); the API, the token.
 */
export function createBridgeServer(base: ServerOptions): Server {
  return createServer(async (req, res) => {
    if (!allowedHost(req.headers.host, base.hosts)) {
      return void res.writeHead(421, { 'content-type': 'text/plain; charset=utf-8' }).end(`Unknown host name: ${req.headers.host ?? '(none)'}. Add it to PAC_HOSTS.\n`);
    }
    const url = new URL(req.url ?? '/', 'http://bridge');
    // A world's route: its own options over the shared ones, and the path inside it.
    let opts = base;
    const inWorld = WORLD_PATH.exec(url.pathname);
    if (inWorld && base.world) {
      if (!authorized(req.headers.authorization, base)) {
        return void res.writeHead(401, { 'content-type': 'application/json' }).end('{"message":"Device not paired."}');
      }
      const w = await base.world(inWorld[1]!);
      if (!w) return void res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ message: tr('That world doesn\'t exist.') }));
      opts = { ...base, ...w };
      url.pathname = inWorld[2]!;
    }
    const api = ['/events', '/resume', '/order', '/buildings.json', '/port/open', '/port/close', '/port/ticket', '/worlds', '/github/open', '/github/close', '/settings', '/rules', '/tailscale', '/push', '/push/subscribe', '/push/unsubscribe', '/push/test'].includes(url.pathname);
    if (url.pathname === '/session' && opts.sessions) return void sessionRoute(req, res, opts.sessions);
    if (api && !authorized(req.headers.authorization, opts)) {
      return void res.writeHead(401, { 'content-type': 'application/json' }).end('{"message":"Device not paired."}');
    }
    if (url.pathname === '/events' && req.method === 'GET' && opts.log) return events(req, res, opts, opts.log, url);
    if (url.pathname === '/resume' && opts.onResume) return void resume(req, res, opts.onResume);
    if (url.pathname === '/order' && opts.onOrder) return void order(req, res, opts.onOrder);
    if (url.pathname === '/buildings.json' && opts.tuningFile) return void tuning(req, res, opts.tuningFile);
    if (url.pathname === '/settings' && opts.settings) return void settingsRoute(req, res, opts.settings);
    if (url.pathname === '/rules' && opts.rules) return void rulesRoute(req, res, opts.rules);
    if (url.pathname === '/tailscale' && req.method === 'GET' && opts.tailscale) return void tailscaleRoute(res, opts.tailscale);
    if ((url.pathname === '/push' || url.pathname.startsWith('/push/')) && opts.push) return void pushRoute(req, res, url, opts.push);
    if (url.pathname.startsWith('/github/') && opts.github) return void githubRoute(req, res, url, opts.github);
    if (url.pathname.startsWith('/worlds') && opts.worlds) return void worldsRoute(req, res, url, opts.worlds);
    if (url.pathname.startsWith('/port/') || url.pathname.startsWith('/preview/')) return void portRoute(req, res, url, opts);
    // Tells the PWA it is served by a bridge (and not, say, Netlify).
    if (url.pathname === '/backend.json' && req.method === 'GET') {
      const at = opts.port ?? opts.previewAt;
      // Through Tailscale (HTTPS), the port is on its own HTTPS port; elsewhere, plain.
      const tlsPort = opts.tailscale?.last().state === 'on' ? { httpsPort: TAILSCALE_PORT_HTTPS } : {};
      const port = at ? { port: { ...(at.publicUrl ? { url: at.publicUrl } : { port: at.publicPort ?? 8081, ...tlsPort }) } } : {};
      return void res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ backend: 'bridge', pairing: opts.token !== undefined, ...port, ...(opts.settings ? { lang: opts.settings.get().lang ?? 'en' } : {}) }));
    }
    if (req.method === 'GET' || req.method === 'HEAD') return void serveStatic(url.pathname, req, res, opts.staticDir);
    res.writeHead(405).end();
  });
}

function events(req: IncomingMessage, res: ServerResponse, opts: ServerOptions, log: EventLog, url: URL): void {
  // Last-Event-ID or ?since=: where the client's copy ends.
  const last = Number(req.headers['last-event-id'] ?? url.searchParams.get('since'));
  const from = Number.isInteger(last) && last > 0 ? last : 0;
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    // Proxies (Caddy, Tailscale) must not buffer the stream.
    'x-accel-buffering': 'no',
  });
  const send = (e: unknown, index: number) => res.write(`id: ${index + 1}\ndata: ${JSON.stringify(e)}\n\n`);
  log.since(from).forEach((e, i) => send(e, from + i));
  // History ends here: what comes next is live (the client only notifies about that).
  res.write('event: live\ndata: {}\n\n');
  const off = log.on(send);
  const gone = opts.viewer?.();
  const beat = setInterval(() => res.write(': ping\n\n'), opts.heartbeatMs ?? 25_000);
  req.on('close', () => {
    off();
    gone?.();
    clearInterval(beat);
  });
}

/**
 * Reads a JSON body. JSON only: a cross-site page can't send it without a
 * CORS preflight, which this server never answers, so the browser never sends
 * the POST. The token and the Host check do the rest. Answers the error
 * itself and returns undefined on failure.
 */
/** Whether the request comes from this machine's browser (the Host it used): plain secrets only then. */
export function fromThisMachine(host: string | undefined): boolean {
  const h = (host ?? '').replace(/:\d+$/, '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

/**
 * `GET /tailscale` → `{ state, signinUrl?, host?, https?, dnsAdmin }`: the
 * settings card's «Conectar con Tailscale». The sign-in link takes the token,
 * like the rest of the API: whoever opens it puts this machine in their tailnet.
 */
async function tailscaleRoute(res: ServerResponse, ts: NonNullable<ServerOptions['tailscale']>): Promise<void> {
  const s = await ts.status();
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ ...s, dnsAdmin: TAILSCALE_DNS_ADMIN }));
}

/**
 * `POST /session` (no token: this is how a Tailscale device gets one) →
 * `{ token, expiresAt, login, k }`, or 403/503 with `{ message }`. The checks
 * are in sessions.ts; the JSON body keeps other sites out too (preflight).
 */
async function sessionRoute(req: IncomingMessage, res: ServerResponse, sessions: NonNullable<ServerOptions['sessions']>): Promise<void> {
  const json = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(v));
  if ((await jsonBody(req, res)) === undefined) return;
  const r = await sessions.open(req.headers);
  if ('status' in r) return void json(r.status, { message: r.message });
  json(200, { ...r, k: sessions.sealKey });
}

/**
 * - `GET /push` → `{ publicKey }`: what a device subscribes with.
 * - `POST /push/subscribe` `{ endpoint, keys }`: the browser's subscription (only to its known push services).
 * - `POST /push/unsubscribe` `{ endpoint }`.
 * - `POST /push/test` `{ endpoint }`: a notification to that device now. 404 if unknown, 502 if the push service refused.
 */
async function pushRoute(req: IncomingMessage, res: ServerResponse, url: URL, push: NonNullable<ServerOptions['push']>): Promise<void> {
  const json = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(v));
  if (url.pathname === '/push') return req.method === 'GET' ? void json(200, { publicKey: push.publicKey }) : void res.writeHead(405).end();
  const body = await jsonBody(req, res);
  if (body === undefined) return;
  if (url.pathname === '/push/subscribe') {
    if (!isSubscription(body)) return void json(400, { message: tr('That subscription isn\'t from a known notification service.') });
    push.subscribe({ endpoint: body.endpoint, keys: { p256dh: body.keys.p256dh, auth: body.keys.auth } });
    return void json(200, {});
  }
  const endpoint = (body as { endpoint?: unknown } | null)?.endpoint;
  if (typeof endpoint !== 'string') return void json(400, { message: 'endpoint' });
  if (url.pathname === '/push/unsubscribe') {
    push.unsubscribe(endpoint);
    return void json(200, {});
  }
  if (url.pathname === '/push/test') {
    return (await push.test(endpoint)) ? void json(200, {}) : void json(502, { message: tr('Couldn\'t send the notification. Turn them off and on again.') });
  }
  res.writeHead(404).end();
}

/**
 * - `GET /settings` → `{ model, lang, providers: [{ id, name, connected, models, suggested }] }`.
 * - `POST /settings` `{ "model"?, "lang"? }`: the model must be one of the offered providers'.
 */
async function settingsRoute(req: IncomingMessage, res: ServerResponse, st: NonNullable<ServerOptions['settings']>): Promise<void> {
  const json = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(v));
  if (req.method === 'GET') {
    const providers = await st.providers().catch(() => undefined);
    if (!providers) return void json(503, { message: tr('The agent doesn\'t answer: wait for it to start.') });
    return void json(200, { ...st.get(), providers });
  }
  const body = await jsonBody(req, res);
  if (body === undefined) return;
  const b = (typeof body === 'object' && body !== null ? body : {}) as { model?: unknown; lang?: unknown; drones?: unknown };
  if (b.drones !== undefined && !isDrones(b.drones)) return void json(400, { message: tr('Between 1 and 4 drones.') });
  if (b.lang !== undefined && !isLang(b.lang)) return void json(400, { message: tr('Unknown language.') });
  const providers = b.model !== undefined ? await st.providers().catch(() => undefined) : [];
  if (!providers) return void json(503, { message: tr('The agent doesn\'t answer: wait for it to start.') });
  if (b.model !== undefined && !(typeof b.model === 'string' && providers.some((p) => p.models.some((m) => m.id === b.model)))) {
    return void json(400, { message: tr('That model isn\'t among the ones offered.') });
  }
  st.set({ ...(typeof b.model === 'string' ? { model: b.model } : {}), ...(isLang(b.lang) ? { lang: b.lang } : {}), ...(isDrones(b.drones) ? { drones: b.drones } : {}) });
  return void json(200, st.get());
}

/**
 * - `GET /rules` → `{ text, rules, form }`: the file, the choices in it (or the
 *   defaults), and whether it has the form's block (or no file yet).
 * - `POST /rules` `{ "rules": {…} }` (the form) or `{ "text": "…" }` (the whole file).
 */
async function rulesRoute(req: IncomingMessage, res: ServerResponse, r: NonNullable<ServerOptions['rules']>): Promise<void> {
  const json = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(v));
  if (req.method === 'GET') return void json(200, await r.get());
  const body = await jsonBody(req, res);
  if (body === undefined) return;
  const b = (typeof body === 'object' && body !== null ? body : {}) as { rules?: unknown; text?: unknown };
  if (typeof b.text === 'string' && b.text.length > MAX_TEXT) return void json(400, { message: tr('Too long.') });
  if (typeof b.text !== 'string' && (typeof b.rules !== 'object' || b.rules === null)) return void res.writeHead(400).end();
  const error = await r.save(typeof b.text === 'string' ? { text: b.text } : { rules: readRules(b.rules) });
  return void json(error ? 503 : 200, error ? { message: error } : await r.get());
}

/**
 * - `POST /github/open` `{ "url"?: "owner/name", "sealed": {…} }` (or `"token"`, from this
 *   machine only): checks and opens the GitHub port. 400 with a message if not.
 *   With no url and a token that reaches several repos: 200 `{ "choose": ["owner/name", …] }`.
 * - `POST /github/close`: stops copying and forgets the token.
 */
async function githubRoute(req: IncomingMessage, res: ServerResponse, url: URL, gh: NonNullable<ServerOptions['github']>): Promise<void> {
  const json = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(v));
  const body = await jsonBody(req, res);
  if (body === undefined) return;
  if (url.pathname === '/github/close') {
    gh.close();
    return void json(200, {});
  }
  if (url.pathname !== '/github/open') return void res.writeHead(404).end();
  const b = (typeof body === 'object' && body !== null ? body : {}) as { url?: unknown; token?: unknown; sealed?: unknown };
  const token = b.sealed !== undefined ? gh.seal.open(b.sealed) : fromThisMachine(req.headers.host) && typeof b.token === 'string' ? b.token : undefined;
  if (token === undefined) {
    return void json(400, { message: b.sealed !== undefined ? tr('The encrypted token couldn\'t be opened: pair this device again with the QR.') : tr('From another device, the token has to be encrypted: pair it again with the QR.') });
  }
  const r = await gh.open(typeof b.url === 'string' ? b.url : '', token);
  if (typeof r === 'string') return void json(400, { message: r });
  return void json(200, r ?? {});
}

/**
 * - `GET /worlds` → `{ worlds: [{ id, name, seed, created, summary }] }`.
 * - `POST /worlds` `{ "name"?: "…" }` → `{ world }`: a new world (the client goes into it).
 * Each world's own routes are under `/w/<id>/`; all of them run at once.
 */
async function worldsRoute(req: IncomingMessage, res: ServerResponse, url: URL, w: NonNullable<ServerOptions['worlds']>): Promise<void> {
  const json = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(v));
  if (url.pathname === '/worlds' && req.method === 'GET') return void json(200, { worlds: w.list() });
  if (url.pathname === '/worlds') {
    const body = await jsonBody(req, res);
    if (body === undefined) return;
    const name = (body as { name?: unknown } | null)?.name;
    const world = w.create(typeof name === 'string' ? name : '');
    return void json(201, { world });
  }
  res.writeHead(404).end();
}

async function jsonBody(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
  if (req.method !== 'POST') return void res.writeHead(405).end();
  if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return void res.writeHead(415).end();
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY) return void res.writeHead(413).end();
  }
  try {
    return JSON.parse(body);
  } catch {
    return void res.writeHead(400).end();
  }
}

async function resume(req: IncomingMessage, res: ServerResponse, onResume: (input: ResumeInput) => void): Promise<void> {
  const input = await jsonBody(req, res);
  if (input === undefined) return;
  if (!isResumeInput(input)) return void res.writeHead(400).end();
  onResume(input);
  res.writeHead(204).end();
}

const MAX_TUNING = 256 * 1024;

async function tuning(req: IncomingMessage, res: ServerResponse, file: string): Promise<void> {
  if (req.method === 'GET') {
    const body = await readFile(file, 'utf8').catch(() => '{}');
    return void res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(body);
  }
  if (req.method !== 'PUT') return void res.writeHead(405).end();
  // Same rules as the other writes: JSON only (so no cross-site form can send it), size-capped.
  if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return void res.writeHead(415).end();
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_TUNING) return void res.writeHead(413).end();
  }
  let v: unknown;
  try {
    v = JSON.parse(body);
  } catch {
    return void res.writeHead(400).end();
  }
  // The client cleans it on read (readTuning); here, only its outer shape.
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return void res.writeHead(400).end();
  await writeFile(`${file}.tmp`, JSON.stringify(v, null, 1));
  await rename(`${file}.tmp`, file);
  res.writeHead(204).end();
}

async function order(req: IncomingMessage, res: ServerResponse, onOrder: (text: string, moduleId?: string) => OrderResult): Promise<void> {
  const input = await jsonBody(req, res);
  if (input === undefined) return;
  const body = typeof input === 'object' && input !== null ? (input as { text?: unknown; moduleId?: unknown }) : {};
  const { text, moduleId } = body;
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_ORDER) return void res.writeHead(400).end();
  if (moduleId !== undefined && (typeof moduleId !== 'string' || !moduleId || moduleId.length > 100)) return void res.writeHead(400).end();
  const r = moduleId === undefined ? onOrder(text.trim()) : onOrder(text.trim(), moduleId);
  if (r.ok) return void res.writeHead(202).end();
  res.writeHead(r.status, { 'content-type': 'application/json' }).end(JSON.stringify({ message: r.message }));
}

const COOKIE = 'pac_port';

function doorPage(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    .end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>The port</title><body style="font:16px system-ui;margin:2em;max-width:36em"><h1 style="font-size:1.3em">The port</h1><p>${text}</p>`);
}

async function portRoute(req: IncomingMessage, res: ServerResponse, url: URL, opts: ServerOptions): Promise<void> {
  const port = opts.port;
  // The door (asked by Caddy, outside any world) only needs the token; the rest, a world's port.
  if (!port && !url.pathname.startsWith('/preview/')) return void res.writeHead(404).end();
  // Without pairing (tests, dev), the door is open.
  const secret = opts.token;
  switch (url.pathname) {
    case '/port/open':
      if (req.method !== 'POST') return void res.writeHead(405).end();
      try {
        await port!.open();
        return void res.writeHead(202).end();
      } catch {
        return void res.writeHead(503, { 'content-type': 'application/json' }).end('{"message":"El puerto no contesta."}');
      }
    case '/port/close':
      if (req.method !== 'POST') return void res.writeHead(405).end();
      try {
        await port!.close();
        return void res.writeHead(202).end();
      } catch {
        return void res.writeHead(503, { 'content-type': 'application/json' }).end('{"message":"El puerto no contesta."}');
      }
    case '/port/ticket': {
      const body = await jsonBody(req, res);
      if (body === undefined) return;
      const asked = (body as { path?: unknown } | null)?.path;
      const path = typeof asked === 'string' && asked.startsWith('/') && asked.length < 500 ? asked : '/';
      const t = secret ? ticket(secret, path) : '';
      return void res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        .end(JSON.stringify({ path: `/__pac/enter?t=${encodeURIComponent(t)}&p=${encodeURIComponent(path)}` }));
    }
    case '/preview/enter': {
      if (!secret) return void res.writeHead(302, { location: url.searchParams.get('p') ?? '/' }).end();
      const to = redeem(secret, url.searchParams.get('t') ?? '');
      if (!to) return doorPage(res, 403, tr('This link no longer works. Go back to the game and tap «Visit» again.'));
      return void res.writeHead(302, {
        location: to,
        'set-cookie': `${COOKIE}=${pass(secret)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`,
        'cache-control': 'no-store',
      }).end();
    }
    case '/preview/check': {
      if (!secret) return void res.writeHead(204).end();
      const got = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
      if (isPass(secret, got)) return void res.writeHead(204).end();
      return doorPage(res, 401, tr('Only for devices paired with the game: open it from the game, with «Visit».'));
    }
    default:
      return void res.writeHead(404).end();
  }
}

export function isResumeInput(v: unknown): v is ResumeInput {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r['threadId'] === 'string' &&
    typeof r['runId'] === 'string' &&
    Array.isArray(r['resume']) &&
    r['resume'].every((e: unknown) => {
      if (typeof e !== 'object' || e === null) return false;
      const x = e as Record<string, unknown>;
      return typeof x['interruptId'] === 'string' && (x['status'] === 'resolved' || x['status'] === 'cancelled');
    })
  );
}

async function serveStatic(pathname: string, req: IncomingMessage, res: ServerResponse, root?: string): Promise<void> {
  if (!root) return void res.writeHead(404).end();
  let rel: string;
  try {
    rel = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  } catch {
    return void res.writeHead(400).end();
  }
  const base = normalize(root + sep);
  let file = join(base, rel);
  if (!file.startsWith(base)) return void res.writeHead(403).end();
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
  } catch {
    // Unknown paths fall back to the app shell.
    file = join(base, 'index.html');
  }
  try {
    // no-cache means «ask first»: with an ETag the answer is a 304, not the
    // file again (the models are 18 MB, slow over Tailscale or mobile data).
    const st = await stat(file);
    const etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    const head = {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      // Vite hashes asset names; the shell must always be fresh.
      'cache-control': file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
      etag,
    };
    if (req.headers['if-none-match']?.split(',').some((t) => t.trim() === etag)) return void res.writeHead(304, head).end();
    const data = await readFile(file);
    res.writeHead(200, head);
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    res.writeHead(404).end();
  }
}
