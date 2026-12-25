import type { CustomEvent, Interrupt } from './agui.ts';
import type { Design } from './architecture.ts';

/**
 * A cell on the map, relative to the player's base (0,0 is its centre).
 * x grows east, z grows south. Relative so a backend never needs to know
 * how the client generated the land.
 */
export interface Tile {
  x: number;
  z: number;
}

export type ModuleKind = 'web' | 'auth' | 'api' | 'data' | 'payments' | 'infra';

export interface ModuleReport {
  /** What was agreed before building. */
  plan?: string;
  /** The agent's own account of what it built. */
  summary?: string;
  /** The agent's own step list, as it works through it. */
  steps?: { step: string; status: 'pending' | 'in_progress' | 'completed' }[];
  /** Changes that went into it, e.g. commits: short id and first line. */
  changes?: { id: string; message: string }[];
  /** Where to see it (http/https only). */
  url?: string;
  /** How the building looks (see architecture.ts). */
  design?: Design;
}
export type AgentRole = 'builder' | 'scout' | 'watcher';

/**
 * The port: where the product built so far can be seen (a preview of the
 * project's main, rebuilt on every new commit). Absent until it is opened.
 *   building     a new version is being built (the boat is out)
 *   ready        the last version is up (the boat is back with a flag)
 *   failed       it didn't build or start; the previous one, if any, stays up
 *   unsupported  nothing it knows how to run (see `error`)
 *   closed       closed again by the player: it stays on the map, marked closed
 */
export interface Port {
  state: 'building' | 'ready' | 'failed' | 'unsupported' | 'closed';
  /** The commit being built, or shown. */
  sha?: string;
  /** How it runs: static files, or a server it starts. */
  kind?: 'static' | 'server';
  /** Why it failed, or why there is nothing to run; and the end of the log. */
  error?: string;
  log?: string[];
  /**
   * The arch: the local CI every version passes before it is shown (the
   * manifest's `check` and `test`). Absent: the project has no pieces yet.
   */
  arch?: ArchPiece[];
}
/**
 * One of the arch's pieces, for the version in `sha`:
 *   waiting  its turn hasn't come   running  it is being checked
 *   ok       passed                 failed   didn't pass: the version isn't shown
 *   skipped  not run, because an earlier piece failed
 */
export interface ArchPiece {
  name: string;
  state: 'waiting' | 'running' | 'ok' | 'failed' | 'skipped';
  /** How long it took. */
  ms?: number;
}

/** The arch's light, from its pieces: blinking while checking, green ✓, red ✕; none without pieces. */
export function archLight(arch: readonly ArchPiece[] | undefined): 'checking' | 'ok' | 'failed' | undefined {
  if (!arch?.length) return undefined;
  if (arch.some((p) => p.state === 'failed')) return 'failed';
  if (arch.every((p) => p.state === 'ok')) return 'ok';
  return 'checking';
}
/**
 * The GitHub port: the world's repo copied to GitHub (main, never forced).
 * Absent until it is opened; once closed, it stays marked closed.
 *   copying  a new main is on its way
 *   ok       GitHub has `sha`
 *   failed   it couldn't be copied (see `error`); it is tried again on the next commit
 */
export interface Remote {
  state: 'copying' | 'ok' | 'failed' | 'closed';
  /** The repo's page, e.g. https://github.com/ana/tienda. */
  url?: string;
  sha?: string;
  error?: string;
}

export type Severity = 'warning' | 'critical';

/**
 * Game facts, carried as AG-UI CUSTOM events. The world state is a pure
 * projection of these plus the standard run/interrupt events (see world.ts).
 */
export interface GameEventMap {
  /** A new module, or new name/kind/place for an existing one (its progress and report stay). */
  'game:module_planned': { moduleId: string; name: string; kind: ModuleKind; tile: Tile };
  /** The module is gone (an order discarded before it was built). */
  'game:module_removed': { moduleId: string };
  'game:module_progress': { moduleId: string; progress: number };
  'game:module_completed': { moduleId: string };
  /** What a module is and what was done: shown when the player taps it. Fields merge. */
  'game:module_report': { moduleId: string } & ModuleReport;
  'game:incident': { incidentId: string; moduleId: string; severity: Severity; message: string };
  'game:incident_resolved': { incidentId: string };
  'game:agent_moved': { agentId: string; role: AgentRole; tile: Tile; activity?: string };
  /** Helpers (subagents) an agent has working with it now. */
  'game:agent_helpers': { agentId: string; count: number };
  'game:territory_discovered': { territoryId: string; name: string; tile: Tile };
  'game:cost': { amountEur: number };
  'game:clock': { day: number };
  /** Something worth telling the player that has no place on the map. */
  'game:notice': { message: string };
  /** The port's latest state: replaces the last one. */
  'game:port': Port;
  /** The GitHub port's latest state: replaces the last one. */
  'game:remote': Remote;
  /** Orders waiting on the townhall ship for a free drone. */
  'game:queue': { waiting: number };
  /** The world was founded: its first event. `at` in ms since the epoch (the mothership lands then). */
  'game:world_founded': { name: string; at: number };
}

export type GameEventName = keyof GameEventMap;
export type GameEvent = { [N in GameEventName]: CustomEvent<N, GameEventMap[N]> }[GameEventName];

export function gameEvent<N extends GameEventName>(name: N, value: GameEventMap[N]): CustomEvent<N, GameEventMap[N]> {
  return { type: 'CUSTOM', name, value };
}

export function isGameEvent(e: { type: string; name?: unknown }): e is GameEvent {
  return e.type === 'CUSTOM' && typeof e.name === 'string' && e.name.startsWith('game:');
}

/** How a decision shows up in the game. */
export type DecisionKind = 'build' | 'defense' | 'conquest';

export interface DecisionOption {
  id: string;
  label: string;
  detail?: string;
  /** Picking this option asks the player for text (this is its placeholder); it goes back as `payload.text`. */
  input?: string;
}

/** `game:*` keys this project puts in Interrupt.metadata. */
export interface GameInterruptMeta {
  'game:kind': DecisionKind;
  'game:moduleId'?: string;
  'game:territoryId'?: string;
  'game:options': DecisionOption[];
  'game:recommended'?: string;
  'game:risk'?: string;
}

export interface DecisionSpec {
  id: string;
  question: string;
  kind: DecisionKind;
  options: DecisionOption[];
  recommended?: string;
  risk?: string;
  moduleId?: string;
  territoryId?: string;
  expiresAt?: string;
}

/**
 * Builds a standard `input_required` interrupt whose payload is `{ choice }`,
 * with the choices both as a JSON-Schema enum (for generic AG-UI clients)
 * and as labelled options in metadata (for this game).
 */
export function decisionInterrupt(spec: DecisionSpec): Interrupt {
  const meta: GameInterruptMeta = { 'game:kind': spec.kind, 'game:options': spec.options };
  if (spec.moduleId !== undefined) meta['game:moduleId'] = spec.moduleId;
  if (spec.territoryId !== undefined) meta['game:territoryId'] = spec.territoryId;
  if (spec.recommended !== undefined) meta['game:recommended'] = spec.recommended;
  if (spec.risk !== undefined) meta['game:risk'] = spec.risk;
  const interrupt: Interrupt = {
    id: spec.id,
    reason: 'input_required',
    message: spec.question,
    responseSchema: {
      type: 'object',
      properties: {
        choice: { type: 'string', enum: spec.options.map((o) => o.id) },
        ...(spec.options.some((o) => o.input !== undefined) ? { text: { type: 'string' } } : {}),
      },
      required: ['choice'],
    },
    metadata: { ...meta },
  };
  if (spec.expiresAt !== undefined) interrupt.expiresAt = spec.expiresAt;
  return interrupt;
}
