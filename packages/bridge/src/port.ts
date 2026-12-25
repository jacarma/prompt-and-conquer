import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ArchPiece, Port } from '@pac/protocol';

/**
 * The port (the product's preview): its state, from the preview supervisor,
 * and who may visit it.
 *
 * Access: the preview is served on its own origin (another port), so the
 * game's token never reaches it. A paired device asks for a ticket (short,
 * single use); the port's entry turns it into a cookie for that origin
 * (`pass`), which every request then carries. All derived from the pairing
 * token: changing it shuts the port too.
 */

const b64 = (s: string) => Buffer.from(s).toString('base64url');
const sign = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('base64url');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The cookie a visitor of the port carries. */
export const pass = (secret: string): string => sign(secret, 'pac-port-pass-v1');

/** Whether a cookie value is the pass (constant time). */
export const isPass = (secret: string, got: string | undefined): boolean => !!got && same(got, pass(secret));

/** A ticket to enter the port at `path`, valid for a minute. */
export function ticket(secret: string, path: string, now = Date.now()): string {
  const data = b64(JSON.stringify({ p: path, e: now + 60_000, n: Math.random().toString(36).slice(2) }));
  return `${data}.${sign(secret, data)}`;
}

const used = new Map<string, number>();

/** The path a ticket is for, if it is genuine, fresh and not used before. */
export function redeem(secret: string, t: string, now = Date.now()): string | undefined {
  const [data, mac] = t.split('.');
  if (!data || !mac || !same(mac, sign(secret, data))) return undefined;
  let v: { p?: unknown; e?: unknown };
  try { v = JSON.parse(Buffer.from(data, 'base64url').toString()) as typeof v; } catch { return undefined; }
  if (typeof v.e !== 'number' || v.e < now || used.has(t)) return undefined;
  for (const [k, exp] of used) if (exp < now) used.delete(k);
  used.set(t, v.e);
  // Only paths on the port itself: no way to bounce the visitor elsewhere.
  return typeof v.p === 'string' && v.p.startsWith('/') && !v.p.startsWith('//') ? v.p : '/';
}

/** The supervisor's status → the port as the game knows it (`off` is `closed`). `undefined` if it isn't a status. */
export function readPort(v: unknown): Port | undefined {
  const s = typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
  const state = s['state'];
  if (state === 'off') return { state: 'closed' };
  if (state !== 'building' && state !== 'ready' && state !== 'failed' && state !== 'unsupported') return undefined;
  const p: Port = { state };
  if (typeof s['sha'] === 'string') p.sha = s['sha'];
  if (s['kind'] === 'static' || s['kind'] === 'server') p.kind = s['kind'];
  if (typeof s['error'] === 'string') p.error = s['error'].slice(0, 300);
  if ((state === 'failed' || state === 'unsupported') && Array.isArray(s['log'])) p.log = s['log'].filter((l): l is string => typeof l === 'string').slice(-12);
  const arch = readArch(s['arch']);
  if (arch) p.arch = arch;
  return p;
}

const PIECE_STATES = new Set(['waiting', 'running', 'ok', 'failed', 'skipped']);
/** The arch's pieces from the supervisor (agent-written names: clipped; the client shows them as text). */
function readArch(v: unknown): ArchPiece[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: ArchPiece[] = [];
  for (const x of v.slice(0, 12)) {
    const o = typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : {};
    if (typeof o['name'] !== 'string' || !PIECE_STATES.has(o['state'] as string)) continue;
    const piece: ArchPiece = { name: o['name'].slice(0, 24), state: o['state'] as ArchPiece['state'] };
    if (typeof o['ms'] === 'number' && o['ms'] >= 0) piece.ms = Math.round(o['ms']);
    out.push(piece);
  }
  return out.length ? out : undefined;
}

/** Polls the supervisor; `on` gets the port whenever it changes. A port never opened counts as closed. */
export function watchPort(url: string, on: (p: Port) => void, opts: { every?: number; fetch?: typeof fetch; last?: Port } = {}): { open(): Promise<void>; close(): Promise<void>; stop(): void; reset(last?: Port): void } {
  const get = opts.fetch ?? fetch;
  let last = JSON.stringify(opts.last ?? { state: 'closed' });
  let stopped = false;
  const tick = async () => {
    try {
      const r = await get(`${url}/status`, { signal: AbortSignal.timeout(5_000) });
      const p = readPort(await r.json());
      const j = p ? JSON.stringify(p) : '';
      if (p && j !== last) {
        last = j;
        on(p);
      }
    } catch {
      // The supervisor is restarting, or not there: the port stays as it was.
    }
    if (!stopped) setTimeout(() => void tick(), opts.every ?? 3_000);
  };
  void tick();
  return {
    async open() {
      const r = await get(`${url}/enable`, { method: 'POST', signal: AbortSignal.timeout(5_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
    },
    async close() {
      const r = await get(`${url}/disable`, { method: 'POST', signal: AbortSignal.timeout(5_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
    },
    stop() { stopped = true; },
    /** What was last told is forgotten (another world is listening now): the next status counts as new unless it is `last`. */
    reset(l?: Port) { last = JSON.stringify(l ?? { state: 'closed' }); },
  };
}
