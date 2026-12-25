import { randomBytes } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import type { TailscaleStatus } from './tailscale.ts';

/**
 * Sessions for devices that come in through Tailscale: no QR, no stored
 * token. Tailscale Serve tells who is connecting (`Tailscale-User-Login`,
 * which it fills itself and which Caddy only lets through on its Serve-only
 * door, see infra/sandbox/caddy/Caddyfile); a device of the account the game
 * runs under gets a token that lasts a few hours, and asks again when it
 * runs out (or the bridge restarts: they live in memory).
 *
 * The identity goes with every request the phone makes through Tailscale,
 * whichever page makes it (the agent-built preview on :8443, any website).
 * So it never opens the API by itself: it only gets a token here, and only
 * for a request the game itself makes (its origin, a custom header that
 * needs a preflight nobody answers).
 */

export const SESSION_HEADER = 'x-pac-session';
const TTL_MS = 12 * 3600_000;

export type SessionRefusal = { status: 403 | 503; message: string };

/** Why `headers` don't get a session, or undefined if they do. Pure. */
export function refuseSession(headers: IncomingHttpHeaders, ts: TailscaleStatus): SessionRefusal | undefined {
  if (ts.state !== 'on' || !ts.https || !ts.owner) return { status: 503, message: 'Tailscale is not ready' };
  if (headers[SESSION_HEADER] !== '1') return { status: 403, message: 'not from the game' };
  if (headers.origin !== `https://${ts.host}`) return { status: 403, message: 'not from the game' };
  const site = headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin') return { status: 403, message: 'not from the game' };
  const login = headers['tailscale-user-login'];
  if (typeof login !== 'string' || !login) return { status: 403, message: 'not through Tailscale' };
  if (login.toLowerCase() !== ts.owner) return { status: 403, message: 'not the owner\'s device' };
  return undefined;
}

export function tailscaleSessions(status: () => Promise<TailscaleStatus>, opts: { ttlMs?: number; now?: () => number } = {}) {
  const ttl = opts.ttlMs ?? TTL_MS;
  const now = opts.now ?? Date.now;
  const live = new Map<string, number>();
  const prune = () => { for (const [t, exp] of live) if (exp <= now()) live.delete(t); };
  return {
    /** A token for this request, or why not. */
    async open(headers: IncomingHttpHeaders): Promise<{ token: string; expiresAt: number; login: string } | SessionRefusal> {
      const ts = await status();
      const no = refuseSession(headers, ts);
      if (no) return no;
      prune();
      const token = `ts_${randomBytes(32).toString('base64url')}`;
      const expiresAt = now() + ttl;
      live.set(token, expiresAt);
      return { token, expiresAt, login: (ts as { owner: string }).owner };
    },
    /** Whether `token` is a session still open. */
    valid(token: string): boolean {
      const exp = live.get(token);
      if (exp === undefined) return false;
      if (exp <= now()) { live.delete(token); return false; }
      return true;
    },
    count: () => { prune(); return live.size; },
  };
}
export type TailscaleSessions = ReturnType<typeof tailscaleSessions>;
