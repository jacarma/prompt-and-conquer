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
  start(): void;
}

export type BackendKind = 'sim' | 'bridge';

export function simulatorBackend(opts: { speed?: number; scenario?: keyof typeof scenarios } = {}): Backend {
  const sim = new Simulator({ speed: opts.speed ?? 1 });
  const scenario = scenarios[opts.scenario ?? 'firstWeek'];
  return {
    on: (l) => sim.on(l),
    resume: (input) => sim.resume(input),
    start: () => { void sim.run(scenario); },
  };
}

export type BridgeStatus = 'connected' | 'disconnected' | 'answer-failed';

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
    connected = up;
    onStatus(up ? 'connected' : 'disconnected');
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
    start() {
      const source = new EventSource(new URL('events', base));
      source.onopen = () => status(true);
      source.onerror = () => status(false);
      source.onmessage = (m: MessageEvent<string>) => {
        const e = parseEvent(m.data);
        if (e) for (const l of listeners) l(e);
      };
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
