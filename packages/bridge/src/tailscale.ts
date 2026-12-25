import { request } from 'node:http';

/**
 * Tailscale, as the game sees it: read from tailscaled's LocalAPI through its
 * socket (shared read-only by the `tailscale` container). Nothing here
 * changes Tailscale: signing in happens in the player's browser, with the
 * link this reads.
 *
 * - `off`: no Tailscale (the profile isn't on, or it hasn't started).
 * - `signin`: waiting for someone to open `signinUrl`.
 * - `starting`: signed in, not up yet.
 * - `on`: up, as `host` (`pac.<tailnet>.ts.net`); `https` says whether the
 *   tailnet gives certificates (without them, Serve can't publish the game);
 *   `owner`, the login of the account it is signed in with (its devices get
 *   sessions, see sessions.ts).
 */
export type TailscaleStatus =
  | { state: 'off' }
  | { state: 'signin'; signinUrl?: string }
  | { state: 'starting' }
  | { state: 'on'; host: string; https: boolean; owner?: string };

/** Where the player turns on HTTPS certificates. */
export const TAILSCALE_DNS_ADMIN = 'https://login.tailscale.com/admin/dns';

/** The LocalAPI's `/status` → what the game needs. Pure. */
export function parseStatus(raw: unknown): TailscaleStatus {
  const s = (typeof raw === 'object' && raw !== null ? raw : {}) as {
    BackendState?: unknown; AuthURL?: unknown; Self?: { DNSName?: unknown; UserID?: unknown; Tags?: unknown }; CertDomains?: unknown;
    User?: Record<string, { LoginName?: unknown }>;
  };
  const url = typeof s.AuthURL === 'string' && /^https:\/\/login\.tailscale\.com\//.test(s.AuthURL) ? s.AuthURL : undefined;
  switch (s.BackendState) {
    case 'NeedsLogin':
    case 'NeedsMachineAuth':
      return url ? { state: 'signin', signinUrl: url } : { state: 'signin' };
    case 'Running': {
      const name = typeof s.Self?.DNSName === 'string' ? s.Self.DNSName.replace(/\.$/, '').toLowerCase() : '';
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name)) return { state: 'starting' };
      const certs = Array.isArray(s.CertDomains) ? s.CertDomains : [];
      const https = certs.some((d) => typeof d === 'string' && d.toLowerCase() === name);
      // A tagged machine belongs to no one: no owner, no sessions.
      const tagged = Array.isArray(s.Self?.Tags) && s.Self.Tags.length > 0;
      const login = s.User?.[String(s.Self?.UserID)]?.LoginName;
      return { state: 'on', host: name, https, ...(!tagged && typeof login === 'string' && login ? { owner: login.toLowerCase() } : {}) };
    }
    case 'Starting':
    case 'NoState':
      return { state: 'starting' };
    default:
      return { state: 'off' };
  }
}

/** Asks tailscaled through its socket. Never throws: `off` when it can't. */
export function readTailscale(socketPath: string, timeoutMs = 2000): Promise<TailscaleStatus> {
  return new Promise((done) => {
    const req = request({ socketPath, host: 'local-tailscaled.sock', path: '/localapi/v0/status', timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d: string) => { if (body.length < 4 << 20) body += d; });
      res.on('end', () => {
        if (res.statusCode !== 200) return done({ state: 'off' });
        try { done(parseStatus(JSON.parse(body))); } catch { done({ state: 'off' }); }
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => done({ state: 'off' }));
    req.end();
  });
}

/**
 * Keeps Tailscale's status fresh: every few seconds while it's on its way,
 * every minute once it's up or off. `hosts` gets its name, so the game
 * answers on it with no PAC_HOSTS.
 */
export function watchTailscale(socketPath: string, hosts: string[]) {
  let last: TailscaleStatus = { state: 'off' };
  let timer: NodeJS.Timeout | undefined;
  const check = async (): Promise<TailscaleStatus> => {
    last = await readTailscale(socketPath);
    if (last.state === 'on' && !hosts.includes(last.host)) hosts.push(last.host);
    return last;
  };
  const loop = async () => {
    await check();
    timer = setTimeout(loop, last.state === 'signin' || last.state === 'starting' ? 3000 : 60_000);
    timer.unref();
  };
  void loop();
  return {
    /** Asked now (the game's card), not the last one seen. */
    status: check,
    last: () => last,
    stop: () => clearTimeout(timer),
  };
}
