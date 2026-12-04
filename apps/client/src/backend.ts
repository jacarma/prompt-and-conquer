import type { AguiEvent, ResumeInput } from '@pac/protocol';
import { Simulator, scenarios } from '@pac/simulator';

/**
 * Where events come from and where answers go: the simulator, or pac-bridge
 * (OpenClaw). The client only ever sees AG-UI events, so swapping is local to
 * this file.
 */
export interface Backend {
  on(listener: (e: AguiEvent) => void): () => void;
  resume(input: ResumeInput): void;
  /** Asks the agents to build something. Resolves to an error message, or undefined if it went through. */
  order(text: string, moduleId?: string): Promise<string | undefined>;
  start(): void;
}

export type BackendKind = 'sim' | 'bridge';

export function simulatorBackend(opts: { speed?: number; scenario?: keyof typeof scenarios } = {}): Backend {
  const sim = new Simulator({ speed: opts.speed ?? 1 });
  const scenario = scenarios[opts.scenario ?? 'firstWeek'];
  return {
    on: (l) => sim.on(l),
    resume: (input) => sim.resume(input),
    order: async () => 'Los encargos van a agentes de verdad: abre el juego desde el bridge.',
    start: () => { void sim.run(scenario); },
  };
}

/** `live`: the history has been replayed; what comes next is happening now. */
export type BridgeStatus = 'connected' | 'disconnected' | 'answer-failed' | 'live';

/**
 * pac-bridge, on this same origin: events by Server-Sent Events (the whole
 * log first, so the world is rebuilt from scratch; EventSource resumes with
 * Last-Event-ID after a drop), answers by POST. Same origin only: the bridge
 * refuses answers from other origins.
 */
export function bridgeBackend(base: string, onStatus: (s: BridgeStatus) => void = () => {}): Backend {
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
      fetch(new URL('resume', base), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
        .then((r) => { if (!r.ok) onStatus('answer-failed'); })
        .catch(() => onStatus('answer-failed'));
    },
    async order(text, moduleId) {
      try {
        const r = await fetch(new URL('order', base), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(moduleId ? { text, moduleId } : { text }) });
        if (r.ok) return undefined;
        const body = (await r.json().catch(() => null)) as { message?: unknown } | null;
        return typeof body?.message === 'string' ? body.message : `El bridge no aceptó el encargo (${r.status}).`;
      } catch {
        return 'El encargo no llegó al bridge. Vuelve a intentarlo.';
      }
    },
    start() {
      // The browser retries a dropped stream by itself, but gives up for good
      // when the server answers with an error (a 502 while the bridge
      // restarts): then we open a new one, asking only for what we missed.
      let lastId = 0;
      let wait = 1000;
      const connect = () => {
        const url = new URL('events', base);
        if (lastId > 0) url.searchParams.set('since', String(lastId));
        const source = new EventSource(url);
        source.addEventListener('live', () => onStatus('live'));
        source.onopen = () => { wait = 1000; status(true); };
        source.onerror = () => {
          status(false);
          if (source.readyState !== EventSource.CLOSED) return;
          setTimeout(connect, wait);
          wait = Math.min(wait * 2, 15_000);
        };
        source.onmessage = (m: MessageEvent<string>) => {
          const id = Number(m.lastEventId);
          if (Number.isInteger(id) && id > lastId) lastId = id;
          const e = parseEvent(m.data);
          if (e) for (const l of listeners) l(e);
        };
      };
      connect();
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
