import type { AguiEvent, DecisionSpec, GameEventMap, GameEventName, ResumeInput } from '@pac/protocol';
import { decisionInterrupt, gameEvent } from '@pac/protocol';

export interface SimContext {
  /** Emits a `game:*` fact. */
  fact<N extends GameEventName>(name: N, value: GameEventMap[N]): void;
  /** Waits in scenario time (scaled by the simulator's speed). */
  wait(ms: number): Promise<void>;
  /** Pauses the current run on a decision and resolves with the chosen option id (null if cancelled). */
  ask(spec: Omit<DecisionSpec, 'id'>): Promise<string | null>;
  /** Raw access, for events the helpers don't cover. */
  emit(e: AguiEvent): void;
}

export type Scenario = (ctx: SimContext) => Promise<void>;
export type Listener = (e: AguiEvent) => void;

export interface SimulatorOptions {
  /** 1 = real time, 10 = ten times faster. */
  speed?: number;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  threadId?: string;
}

/**
 * Plays a scripted scenario as a stream of AG-UI events, exactly as a real
 * agent backend would: runs start, finish with interrupts, and continue only
 * when the client sends a resume.
 */
export class Simulator {
  private listeners = new Set<Listener>();
  private pending = new Map<string, (choice: string | null) => void>();
  private runSeq = 0;
  private askSeq = 0;
  private runId = '';
  private readonly speed: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly threadId: string;

  constructor(opts: SimulatorOptions = {}) {
    this.speed = opts.speed ?? 1;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.threadId = opts.threadId ?? 'sim';
  }

  on(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private emit(e: AguiEvent): void {
    const stamped = { ...e, timestamp: e.timestamp ?? Date.now() };
    for (const l of this.listeners) l(stamped);
  }

  private startRun(): void {
    this.runId = `run-${++this.runSeq}`;
    this.emit({ type: 'RUN_STARTED', threadId: this.threadId, runId: this.runId });
  }

  async run(scenario: Scenario): Promise<void> {
    const ctx: SimContext = {
      fact: (name, value) => this.emit(gameEvent(name, value)),
      wait: (ms) => this.sleep(ms / this.speed),
      emit: (e) => this.emit(e),
      ask: (spec) => {
        const id = `ask-${++this.askSeq}`;
        const interrupt = decisionInterrupt({ ...spec, id });
        const answered = new Promise<string | null>((resolve) => this.pending.set(id, resolve));
        this.emit({ type: 'RUN_FINISHED', threadId: this.threadId, runId: this.runId, outcome: { type: 'interrupt', interrupts: [interrupt] } });
        return answered;
      },
    };
    this.startRun();
    await scenario(ctx);
    this.emit({ type: 'RUN_FINISHED', threadId: this.threadId, runId: this.runId, outcome: { type: 'success' } });
  }

  /** What the client calls with the ResumeInput produced by `answer()`. */
  resume(input: ResumeInput): void {
    if (input.runId !== this.runId) {
      this.emit({ type: 'RUN_ERROR', message: `Resume for stale run ${input.runId}` });
      return;
    }
    const resolvers = input.resume.map((r) => {
      const resolve = this.pending.get(r.interruptId);
      this.pending.delete(r.interruptId);
      const p = r.payload as { choice?: unknown } | undefined;
      return () => resolve?.(r.status === 'resolved' && typeof p?.choice === 'string' ? p.choice : null);
    });
    this.startRun();
    for (const r of resolvers) r();
  }
}
