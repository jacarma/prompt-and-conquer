import type { AguiEvent, ResumeInput } from '@pac/protocol';
import { Simulator, scenarios } from '@pac/simulator';

/**
 * Where events come from and where answers go. Today: the simulator.
 * Tomorrow: an adapter over OpenClaw's Gateway (WebSocket → AG-UI).
 * The client only ever sees AG-UI events, so swapping is local to this file.
 */
export interface Backend {
  on(listener: (e: AguiEvent) => void): () => void;
  resume(input: ResumeInput): void;
  start(): void;
}

export function simulatorBackend(opts: { speed?: number; scenario?: keyof typeof scenarios } = {}): Backend {
  const sim = new Simulator({ speed: opts.speed ?? 1 });
  const scenario = scenarios[opts.scenario ?? 'firstWeek'];
  return {
    on: (l) => sim.on(l),
    resume: (input) => sim.resume(input),
    start: () => { void sim.run(scenario); },
  };
}
