import type { AguiEvent, ResumeInput } from '@pac/protocol';
import { Simulator, scenarios } from '@pac/simulator';
import { seal } from './seal.ts';
import type { Sealed } from './seal.ts';
import { t } from './i18n.ts';

/**
 * Where events come from and where answers go: the simulator, or pac-bridge
 * (a real agent). The client only ever sees AG-UI events, so swapping is local to
 * this file.
 */
export interface Backend {
  on(listener: (e: AguiEvent) => void): () => void;
  resume(input: ResumeInput): void;
  /** Asks the agents to build something. Resolves to an error message, or undefined if it went through. */
  order(text: string, moduleId?: string): Promise<string | undefined>;
  /** The port (the product's preview), if this backend has one. */
  port?: {
    /** Opens it: from then on every new version is built there. An error message, or undefined. */
    open(): Promise<string | undefined>;
    /** Closes it: nothing is served or built until it is opened again. An error message, or undefined. */
    close(): Promise<string | undefined>;
    /** A one-use address into it for this device, at `path`. Or an error message. */
    enter(path?: string): Promise<{ url: string } | { error: string }>;
    /** Shown inside the game, in a frame, not in a new tab (the tutorial's). */
    frame?: boolean;
  };
  /** The GitHub port, if this backend has it. */
  github?: {
    /** Checks and opens it. The token is sealed for the bridge (or plain, on this machine).
     *  Done (undefined), an error message, or the repos to choose from (the token reaches several). */
    open(url: string, token: string): Promise<string | undefined | { choose: string[] }>;
    close(): Promise<string | undefined>;
    /** Nothing real behind it (the tutorial's): opened with one tap, no repo or token asked. */
    demo?: boolean;
  };
  /** The setup card's data, if this backend has it. */
  settings?: {
    get(): Promise<SettingsInfo | { error: string }>;
    /** Saves the model and language. An error message, or undefined. */
    save(s: { model?: string; lang?: 'es' | 'en'; drones?: number }): Promise<string | undefined>;
  };
  /** Notifications from the bridge (Web Push), if this backend sends them. Errors as messages. */
  push?: {
    publicKey(): Promise<string | { error: string }>;
    subscribe(sub: PushSubscriptionJSON): Promise<string | undefined>;
    unsubscribe(endpoint: string): Promise<string | undefined>;
    test(endpoint: string): Promise<string | undefined>;
  };
  /** Tailscale, for the setup card, if this backend can have it. */
  tailscale?: {
    status(): Promise<TailscaleInfo | { error: string }>;
  };
  /** The project's rules (AGENTS.md in the world's repo), if this backend has them. */
  rules?: {
    get(): Promise<RulesInfo | { error: string }>;
    /** The form's choices, or the whole text. An error message, or undefined. */
    save(body: { rules: Rules } | { text: string }): Promise<string | undefined>;
  };
  start(): void;
}

export type BackendKind = 'sim' | 'bridge';

/** Whether this page was opened on the bridge's own machine (nothing travels over the network). */
export const onThisMachine = (host = location.hostname): boolean => host === 'localhost' || host === '127.0.0.1' || host === '[::1]';

export interface ProviderInfo { id: string; name: string; connected: boolean; models: { id: string; name: string }[]; suggested?: string }
/**
 * Tailscale as the bridge sees it. `signin`: open `signinUrl` (always a
 * login.tailscale.com address) to put this machine in your tailnet. `on`: the
 * game is at `https://<host>/`, if the tailnet gives certificates (`https`).
 */
export type TailscaleInfo = { dnsAdmin: string } & (
  | { state: 'off' }
  | { state: 'signin'; signinUrl?: string }
  | { state: 'starting' }
  | { state: 'on'; host: string; https: boolean }
);
export interface SettingsInfo { model?: string; lang?: 'es' | 'en'; drones?: number; providers: ProviderInfo[] }

export interface Rules { arch: 'modulos' | 'capas' | 'libre'; langs: string[]; styles: string[]; tests: 'si' | 'no' | 'libre'; libs: string }
/** The file, the choices kept in it (or the defaults), and whether the form wrote it (or there is none yet). */
export interface RulesInfo { text: string; rules: Rules; form: boolean }

/** What the worlds' screen shows of a world without entering it. */
export interface WorldSummary { buildings: number; working: number; decisions: number; queue: number; last?: string; awake: boolean }
export interface WorldInfo { id: string; name: string; seed: number; created: string; summary?: WorldSummary }
export interface WorldList { worlds: WorldInfo[] }

/** The bridge's worlds; undefined if it can't say (unpaired, or an older bridge). */
export async function fetchWorlds(base: string): Promise<WorldList | 'unpaired' | undefined> {
  try {
    const r = await fetch(new URL('worlds', base), { headers: authHeaders(), cache: 'no-store' });
    if (r.status === 401) return 'unpaired';
    if (!r.ok) return undefined;
    const v = (await r.json()) as WorldList;
    return Array.isArray(v.worlds) ? v : undefined;
  } catch {
    return undefined;
  }
}

/** A new world: its id, or an error message. */
export async function createWorld(base: string, name: string): Promise<{ id: string } | { error: string }> {
  try {
    const r = await fetch(new URL('worlds', base), { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: JSON.stringify({ name }) });
    const b = (await r.json().catch(() => null)) as { world?: { id?: unknown } } | null;
    return r.ok && typeof b?.world?.id === 'string' ? { id: b.world.id } : { error: t('The world couldn\'t be created.') };
  } catch {
    return { error: t('The world couldn\'t be created.') };
  }
}

export function simulatorBackend(opts: { speed?: number; scenario?: keyof typeof scenarios } = {}): Backend {
  const sim = new Simulator({ speed: opts.speed ?? 1 });
  const scenario = scenarios[opts.scenario ?? 'firstWeek'];
  return {
    on: (l) => sim.on(l),
    resume: (input) => sim.resume(input),
    order: async () => t('Orders go to real agents: open the game from the bridge.'),
    start: () => { void sim.run(scenario); },
  };
}

/**
 * `live`: the history has been replayed; what comes next is happening now.
 * `unpaired`: the bridge doesn't know this device (no token, or a wrong one).
 */
export type BridgeStatus = 'connected' | 'disconnected' | 'answer-failed' | 'live' | 'unpaired';

const TOKEN_KEY = 'pac.token';
const SEAL_KEY = 'pac.seal';

/**
 * The pairing token. It arrives once in the address (`#pair=…`), is kept in
 * this origin's storage and travels in a header: never in a cookie, which
 * the preview (same host, another port) would also get.
 */
export const pairing = {
  /**
   * Takes `#pair=…` from the address, keeps it, and wipes it from the address
   * and history. `&k=…`: the bridge's public key, to seal secrets (seal.ts).
   */
  adopt(loc: Location = location): void {
    const m = /^#pair=([\w-]+)(?:&k=([\w-]{43}))?$/.exec(loc.hash);
    if (!m) return;
    try {
      localStorage.setItem(TOKEN_KEY, m[1]!);
      if (m[2]) localStorage.setItem(SEAL_KEY, m[2]);
    } catch { /* private mode: paired until reload */ memory = m[1]; sealMemory = m[2]; }
    history.replaceState(null, '', loc.pathname + loc.search);
  },
  /** The bridge's public key for sealed secrets, if the pairing link had it. */
  sealKey(): string | undefined {
    try { return localStorage.getItem(SEAL_KEY) ?? sealMemory ?? session?.k; } catch { return sealMemory ?? session?.k; }
  },
  token(): string | undefined {
    try { return localStorage.getItem(TOKEN_KEY) ?? memory ?? session?.token; } catch { return memory ?? session?.token; }
  },
  /** Whether this device is paired (kept token), not just in a Tailscale session. */
  kept(): boolean {
    try { return !!(localStorage.getItem(TOKEN_KEY) ?? memory); } catch { return !!memory; }
  },
  forget(): void {
    memory = undefined;
    sealMemory = undefined;
    session = undefined;
    try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(SEAL_KEY); } catch { /* nothing kept */ }
  },
  /**
   * Through Tailscale, the owner's devices need no pairing: the bridge opens
   * a session for the game (see the bridge's sessions.ts). Nothing is kept:
   * the token lives in memory, is renewed before it runs out, and the next
   * launch asks again. Whether there is one now.
   */
  async session(base: string): Promise<boolean> {
    if (location.protocol !== 'https:') return false;
    try {
      const r = await fetch(new URL('session', base), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-pac-session': '1' },
        body: '{}',
        cache: 'no-store',
      });
      if (!r.ok) return false;
      const v = (await r.json()) as { token?: unknown; k?: unknown; expiresAt?: unknown };
      if (typeof v.token !== 'string' || typeof v.expiresAt !== 'number') return false;
      session = { token: v.token, ...(typeof v.k === 'string' ? { k: v.k } : {}) };
      clearTimeout(renew);
      // Renewed ten minutes before it runs out (the bridge's clock, roughly).
      renew = setTimeout(() => void pairing.session(base), Math.max(60_000, v.expiresAt - Date.now() - 600_000));
      return true;
    } catch {
      return false;
    }
  },
};
let memory: string | undefined;
let sealMemory: string | undefined;
let session: { token: string; k?: string } | undefined;
let renew: ReturnType<typeof setTimeout> | undefined;

/** Headers for the bridge's API: the token, if this device has one. */
export function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const t = pairing.token();
  return t ? { ...extra, authorization: `Bearer ${t}` } : extra;
}

/** Server-Sent Events from a text buffer: whole messages, and what's left for the next chunk. */
export function splitSSE(buffer: string): { messages: { event?: string; id?: string; data: string }[]; rest: string } {
  const blocks = buffer.split(/\r?\n\r?\n/);
  const rest = blocks.pop() ?? '';
  const messages = [];
  for (const block of blocks) {
    const m: { event?: string; id?: string; data: string } = { data: '' };
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(':')) continue;
      const i = line.indexOf(':');
      const field = i < 0 ? line : line.slice(0, i);
      const value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '');
      if (field === 'data') data.push(value);
      else if (field === 'event') m.event = value;
      else if (field === 'id') m.id = value;
    }
    if (!data.length && !m.event) continue;
    m.data = data.join('\n');
    messages.push(m);
  }
  return { messages, rest };
}

/**
 * pac-bridge, on this same origin: events by Server-Sent Events (the whole
 * log first, so the world is rebuilt from scratch; after a drop, only what
 * was missed), answers by POST. Read with fetch, not EventSource, because the
 * token goes in a header.
 */
/**
 * `world`: the one this page shows. Its routes (history, answers, orders,
 * ports, rules) are under `/w/<world>/`; the game's own (settings, worlds) at the root.
 */
export function bridgeBackend(root: string, onStatus: (s: BridgeStatus) => void = () => {}, opts: { world?: string } = {}): Backend {
  const base = opts.world ? new URL(`w/${opts.world}/`, root).href : root;
  async function portCall(path: string, failed: string): Promise<string | undefined> {
    try {
      const r = await fetch(new URL(path, base), { method: 'POST', headers: authHeaders() });
      if (r.status === 401) onStatus('unpaired');
      return r.ok ? undefined : t('The port doesn\'t answer. Try again.');
    } catch {
      return failed;
    }
  }
  async function pushCall(path: string, body: unknown): Promise<string | undefined> {
    try {
      const r = await fetch(new URL(path, root), { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: JSON.stringify(body) });
      if (r.status === 401) onStatus('unpaired');
      if (r.ok) return undefined;
      const b = (await r.json().catch(() => null)) as { message?: unknown } | null;
      return typeof b?.message === 'string' ? b.message : t('The bridge answered {status}.', { status: r.status });
    } catch {
      return t('Couldn\'t talk to the bridge.');
    }
  }
  const listeners = new Set<(e: AguiEvent) => void>();
  let connected: boolean | undefined;
  const status = (up: boolean) => {
    if (up === connected) return;
    // Connecting on load is not news; coming back after a drop is.
    const first = connected === undefined;
    connected = up;
    if (!(first && up)) onStatus(up ? 'connected' : 'disconnected');
  };
  return {
    on(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    resume(input) {
      fetch(new URL('resume', base), { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: JSON.stringify(input) })
        .then((r) => { if (!r.ok) onStatus(r.status === 401 ? 'unpaired' : 'answer-failed'); })
        .catch(() => onStatus('answer-failed'));
    },
    port: {
      open: () => portCall('port/open', t('The port couldn\'t be opened.')),
      close: () => portCall('port/close', t('The port couldn\'t be closed.')),
      async enter(path = '/') {
        try {
          const [info, r] = await Promise.all([
            fetch(new URL('backend.json', root), { cache: 'no-store' }).then((x) => x.json() as Promise<{ port?: { url?: string; port?: number; httpsPort?: number } }>),
            fetch(new URL('port/ticket', base), { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: JSON.stringify({ path }) }),
          ]);
          if (r.status === 401) onStatus('unpaired');
          if (!r.ok || !info.port) return { error: t('The port isn\'t available.') };
          const { path: way } = (await r.json()) as { path: string };
          // Its own origin: same host, its own port (or the address it was given, e.g. through Tailscale).
          // Through Tailscale (HTTPS) it has an HTTPS port of its own.
          const portNumber = location.protocol === 'https:' && info.port.httpsPort ? info.port.httpsPort : info.port.port ?? 8081;
          const origin = info.port.url?.replace(/\/$/, '') ?? `${location.protocol}//${location.hostname}:${portNumber}`;
          return { url: origin + way };
        } catch {
          return { error: t('Couldn\'t get into the port.') };
        }
      },
    },
    settings: {
      async get() {
        try {
          const r = await fetch(new URL('settings', root), { headers: authHeaders(), cache: 'no-store' });
          if (r.status === 401) onStatus('unpaired');
          const b = (await r.json().catch(() => null)) as (SettingsInfo & { message?: string }) | null;
          return r.ok && b ? b : { error: b?.message ?? t('The settings couldn\'t be read.') };
        } catch {
          return { error: t('Couldn\'t talk to the bridge.') };
        }
      },
      async save(body) {
        try {
          const r = await fetch(new URL('settings', root), { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: JSON.stringify(body) });
          if (r.status === 401) onStatus('unpaired');
          if (r.ok) return undefined;
          const b = (await r.json().catch(() => null)) as { message?: unknown } | null;
          return typeof b?.message === 'string' ? b.message : t('The bridge answered {status}.', { status: r.status });
        } catch {
          return t('Couldn\'t talk to the bridge.');
        }
      },
    },
    push: {
      async publicKey() {
        try {
          const r = await fetch(new URL('push', root), { headers: authHeaders(), cache: 'no-store' });
          if (r.status === 401) onStatus('unpaired');
          const b = (await r.json().catch(() => null)) as { publicKey?: unknown } | null;
          return r.ok && typeof b?.publicKey === 'string' ? b.publicKey : { error: t('This bridge doesn\'t send notifications: update it.') };
        } catch {
          return { error: t('Couldn\'t talk to the bridge.') };
        }
      },
      subscribe: (sub) => pushCall('push/subscribe', sub),
      unsubscribe: (endpoint) => pushCall('push/unsubscribe', { endpoint }),
      test: (endpoint) => pushCall('push/test', { endpoint }),
    },
    tailscale: {
      async status() {
        try {
          const r = await fetch(new URL('tailscale', root), { headers: authHeaders(), cache: 'no-store' });
          if (r.status === 401) onStatus('unpaired');
          // 404: an older bridge, or one with no Tailscale socket.
          if (r.status === 404) return { state: 'off', dnsAdmin: '' };
          const b = (await r.json().catch(() => null)) as TailscaleInfo | null;
          return r.ok && b ? b : { error: t('Couldn\'t read Tailscale\'s status.') };
        } catch {
          return { error: t('Couldn\'t talk to the bridge.') };
        }
      },
    },
    rules: {
      async get() {
        try {
          const r = await fetch(new URL('rules', base), { headers: authHeaders(), cache: 'no-store' });
          if (r.status === 401) onStatus('unpaired');
          const b = (await r.json().catch(() => null)) as RulesInfo | null;
          return r.ok && b ? b : { error: t('The rules couldn\'t be read.') };
        } catch {
          return { error: t('Couldn\'t talk to the bridge.') };
        }
      },
      async save(body) {
        try {
          const r = await fetch(new URL('rules', base), { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: JSON.stringify(body) });
          if (r.status === 401) onStatus('unpaired');
          if (r.ok) return undefined;
          const b = (await r.json().catch(() => null)) as { message?: unknown } | null;
          return typeof b?.message === 'string' ? b.message : t('The bridge answered {status}.', { status: r.status });
        } catch {
          return t('Couldn\'t talk to the bridge.');
        }
      },
    },
    github: {
      async open(url, token) {
        const key = pairing.sealKey();
        let secret: { sealed: Sealed } | { token: string };
        if (key) secret = { sealed: seal(key, token) };
        else if (onThisMachine()) secret = { token };
        else return t('This device was paired without the encryption key: scan the game\'s QR again.');
        try {
          const r = await fetch(new URL('github/open', base), { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: JSON.stringify({ url, ...secret }) });
          if (r.status === 401) onStatus('unpaired');
          if (r.ok) {
            const ok = (await r.json().catch(() => null)) as { choose?: unknown } | null;
            const choose = Array.isArray(ok?.choose) ? ok.choose.filter((x): x is string => typeof x === 'string') : [];
            return choose.length ? { choose } : undefined;
          }
          const b = (await r.json().catch(() => null)) as { message?: unknown } | null;
          return typeof b?.message === 'string' ? b.message : t('The bridge answered {status}.', { status: r.status });
        } catch {
          return t('Couldn\'t talk to the bridge.');
        }
      },
      async close() {
        try {
          const r = await fetch(new URL('github/close', base), { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: '{}' });
          if (r.status === 401) onStatus('unpaired');
          return r.ok ? undefined : t('The GitHub port couldn\'t be closed.');
        } catch {
          return t('The GitHub port couldn\'t be closed.');
        }
      },
    },
    async order(text, moduleId) {
      try {
        const r = await fetch(new URL('order', base), { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: JSON.stringify(moduleId ? { text, moduleId } : { text }) });
        if (r.ok) return undefined;
        if (r.status === 401) onStatus('unpaired');
        const body = (await r.json().catch(() => null)) as { message?: unknown } | null;
        return typeof body?.message === 'string' ? body.message : t('The bridge didn\'t accept the order ({status}).', { status: r.status });
      } catch {
        return t('The order didn\'t reach the bridge. Try again.');
      }
    },
    start() {
      // Reconnects on its own, with backoff, asking only for what was missed.
      // A stream that goes quiet past two heartbeats is taken for dead (phones
      // drop connections without telling).
      let lastId = 0;
      let wait = 1000;
      const connect = async () => {
        const url = new URL('events', base);
        if (lastId > 0) url.searchParams.set('since', String(lastId));
        const ac = new AbortController();
        let quiet: ReturnType<typeof setTimeout> | undefined;
        const alive = () => { clearTimeout(quiet); quiet = setTimeout(() => ac.abort(), 60_000); };
        try {
          const r = await fetch(url, { headers: authHeaders({ accept: 'text/event-stream' }), cache: 'no-store', signal: ac.signal });
          if (r.status === 401) { status(false); onStatus('unpaired'); return; }
          if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
          wait = 1000;
          status(true);
          alive();
          const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
          let buf = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            alive();
            const { messages, rest } = splitSSE(buf + value);
            buf = rest;
            for (const m of messages) {
              if (m.event === 'live') { onStatus('live'); continue; }
              const id = Number(m.id);
              if (Number.isInteger(id) && id > lastId) lastId = id;
              const e = parseEvent(m.data);
              if (e) for (const l of listeners) l(e);
            }
          }
        } catch {
          // Dropped, refused or timed out: try again below.
        } finally {
          clearTimeout(quiet);
        }
        status(false);
        setTimeout(() => void connect(), wait);
        wait = Math.min(wait * 2, 15_000);
      };
      void connect();
    },
  };
}

/** Anything that isn't an object with a string `type` is dropped. */
export function parseEvent(data: string): AguiEvent | undefined {
  try {
    const e: unknown = JSON.parse(data);
    return typeof e === 'object' && e !== null && typeof (e as { type?: unknown }).type === 'string' ? (e as AguiEvent) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `?backend=sim|bridge` decides; without it, the bridge if this page is
 * served by one (it answers `backend.json`), the simulator otherwise.
 */
export async function chooseBackend(param: string | null, base: string, get: typeof fetch = fetch): Promise<BackendKind> {
  if (param === 'sim' || param === 'bridge') return param;
  try {
    const r = await get(new URL('backend.json', base), { cache: 'no-store' });
    if (!r.ok) return 'sim';
    const body: unknown = await r.json();
    return (body as { backend?: unknown } | null)?.backend === 'bridge' ? 'bridge' : 'sim';
  } catch {
    // Dev servers answer unknown paths with the app shell: not JSON, not a bridge.
    return 'sim';
  }
}
