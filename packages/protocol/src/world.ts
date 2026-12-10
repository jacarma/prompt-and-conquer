import type { AguiEvent, Interrupt, ResumeInput } from './agui.ts';
import type {
  AgentRole,
  DecisionKind,
  DecisionOption,
  GameEvent,
  ModuleKind,
  ModuleReport,
  Port,
  Remote,
  Severity,
  Tile,
} from './game.ts';
import { isGameEvent } from './game.ts';

export interface Incident {
  id: string;
  severity: Severity;
  message: string;
}

export interface Module {
  id: string;
  name: string;
  kind: ModuleKind;
  tile: Tile;
  status: 'planned' | 'building' | 'done';
  progress: number;
  incidents: Incident[];
  report?: ModuleReport;
}

export interface Agent {
  id: string;
  role: AgentRole;
  tile: Tile;
  activity?: string;
  /** Helpers (subagents) working with it right now: extra drones at its building. */
  helpers?: number;
}

export interface Territory {
  id: string;
  name: string;
  tile: Tile;
}

export interface Decision {
  interruptId: string;
  threadId: string;
  runId: string;
  question: string;
  kind: DecisionKind;
  options: DecisionOption[];
  recommended?: string;
  risk?: string;
  moduleId?: string;
  territoryId?: string;
  expiresAt?: string;
}

export interface Run {
  threadId: string;
  status: 'running' | 'interrupted' | 'finished' | 'failed';
  /** Interrupts the run is waiting on, and the answers given so far. */
  open: string[];
  answers: Record<string, unknown>;
}

export interface WorldState {
  day: number;
  budget: { spentEur: number; limitEur: number };
  modules: Record<string, Module>;
  agents: Record<string, Agent>;
  territories: Record<string, Territory>;
  decisions: Decision[];
  runs: Record<string, Run>;
  /** Last messages worth showing (errors, notable steps), newest last. */
  log: string[];
  /** The port (the product's preview), once it has been opened (closed ones too). */
  port?: Port;
  /** The GitHub port, once it is opened. */
  remote?: Remote;
  /** Orders waiting for a free drone. */
  queue?: number;
  /** When the world was founded (ms since the epoch); worlds from before the event have none. */
  founded?: number;
}

export function initialWorld(opts: { limitEur?: number } = {}): WorldState {
  return {
    day: 1,
    budget: { spentEur: 0, limitEur: opts.limitEur ?? 10 },
    modules: {},
    agents: {},
    territories: {},
    decisions: [],
    runs: {},
    log: [],
  };
}

const LOG_MAX = 20;
const withLog = (s: WorldState, line: string): WorldState => ({ ...s, log: [...s.log, line].slice(-LOG_MAX) });

/** Pure projection: (state, event) → state. Unknown events leave the state untouched. */
export function reduce(state: WorldState, event: AguiEvent): WorldState {
  if (isGameEvent(event)) return reduceGame(state, event);
  switch (event.type) {
    case 'RUN_STARTED':
      // A new run on a thread supersedes the interrupts of earlier runs on it
      // (answered, resolved elsewhere, or expired).
      return {
        ...state,
        decisions: state.decisions.filter((d) => d.threadId !== event.threadId),
        runs: { ...state.runs, [event.runId]: { threadId: event.threadId, status: 'running', open: [], answers: {} } },
      };
    case 'RUN_FINISHED': {
      const outcome = event.outcome;
      if (outcome?.type === 'interrupt') {
        const decisions = outcome.interrupts.map((i) => toDecision(i, event.threadId, event.runId));
        return {
          ...state,
          decisions: [...state.decisions.filter((d) => d.runId !== event.runId), ...decisions],
          runs: { ...state.runs, [event.runId]: { threadId: event.threadId, status: 'interrupted', open: outcome.interrupts.map((i) => i.id), answers: {} } },
        };
      }
      const run = state.runs[event.runId];
      return { ...state, runs: { ...state.runs, [event.runId]: { threadId: event.threadId, status: 'finished', open: [], answers: run?.answers ?? {} } } };
    }
    case 'RUN_ERROR':
      return withLog(state, `Error: ${event.message}`);
    default:
      return state;
  }
}

function reduceGame(state: WorldState, e: GameEvent): WorldState {
  switch (e.name) {
    case 'game:module_planned': {
      const v = e.value;
      const old = state.modules[v.moduleId];
      const m: Module = old
        ? { ...old, name: v.name, kind: v.kind, tile: v.tile }
        : { id: v.moduleId, name: v.name, kind: v.kind, tile: v.tile, status: 'planned', progress: 0, incidents: [] };
      return { ...state, modules: { ...state.modules, [v.moduleId]: m } };
    }
    case 'game:module_removed': {
      if (!state.modules[e.value.moduleId]) return state;
      const { [e.value.moduleId]: _gone, ...modules } = state.modules;
      return { ...state, modules };
    }
    case 'game:module_progress':
      return updateModule(state, e.value.moduleId, (m) => ({ ...m, status: m.status === 'done' ? 'done' : 'building', progress: clamp(e.value.progress) }));
    case 'game:module_completed':
      return updateModule(state, e.value.moduleId, (m) => ({ ...m, status: 'done', progress: 100 }));
    case 'game:module_report': {
      const { moduleId, ...report } = e.value;
      return updateModule(state, moduleId, (m) => ({ ...m, report: { ...m.report, ...report } }));
    }
    case 'game:incident': {
      const v = e.value;
      const next = updateModule(state, v.moduleId, (m) => ({ ...m, incidents: [...m.incidents.filter((i) => i.id !== v.incidentId), { id: v.incidentId, severity: v.severity, message: v.message }] }));
      return withLog(next, v.message);
    }
    case 'game:incident_resolved': {
      const modules: Record<string, Module> = {};
      for (const [id, m] of Object.entries(state.modules)) modules[id] = { ...m, incidents: m.incidents.filter((i) => i.id !== e.value.incidentId) };
      return { ...state, modules };
    }
    case 'game:agent_moved': {
      const v = e.value;
      const agent: Agent = { id: v.agentId, role: v.role, tile: v.tile };
      if (v.activity !== undefined) agent.activity = v.activity;
      const helpers = state.agents[v.agentId]?.helpers;
      if (helpers) agent.helpers = helpers;
      return { ...state, agents: { ...state.agents, [v.agentId]: agent } };
    }
    case 'game:agent_helpers': {
      const a = state.agents[e.value.agentId];
      if (!a) return state;
      const { helpers: _old, ...rest } = a;
      return { ...state, agents: { ...state.agents, [a.id]: e.value.count > 0 ? { ...rest, helpers: e.value.count } : rest } };
    }
    case 'game:territory_discovered': {
      const v = e.value;
      const next = { ...state, territories: { ...state.territories, [v.territoryId]: { id: v.territoryId, name: v.name, tile: v.tile } } };
      return state.territories[v.territoryId] ? next : withLog(next, `Territorio descubierto: ${v.name}`);
    }
    case 'game:cost':
      return { ...state, budget: { ...state.budget, spentEur: round2(state.budget.spentEur + e.value.amountEur) } };
    case 'game:clock':
      return { ...state, day: e.value.day };
    case 'game:notice':
      return withLog(state, e.value.message);
    // A closed port stays on the map, marked closed: it was built, and it can open again.
    case 'game:remote':
      return { ...state, remote: e.value };
    case 'game:queue':
      return { ...state, queue: e.value.waiting };
    case 'game:world_founded':
      return { ...state, founded: e.value.at };
    case 'game:port':
      // Closed without ever having been opened: there is no port at all (a new world starts so).
      if (e.value.state === 'closed' && !state.port) return state;
      return { ...state, port: e.value };
  }
}

function updateModule(state: WorldState, id: string, f: (m: Module) => Module): WorldState {
  const m = state.modules[id];
  return m ? { ...state, modules: { ...state.modules, [id]: f(m) } } : state;
}

const clamp = (n: number) => Math.max(0, Math.min(100, n));
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Reads an AG-UI interrupt as a game decision, falling back to the generic fields. */
export function toDecision(i: Interrupt, threadId: string, runId: string): Decision {
  const meta = i.metadata ?? {};
  const metaOptions = meta['game:options'];
  let options: DecisionOption[];
  if (Array.isArray(metaOptions)) {
    options = metaOptions.filter(isOption);
  } else {
    const en = i.responseSchema?.properties?.['choice']?.enum;
    options = en ? en.map((v) => ({ id: String(v), label: String(v) })) : [
      { id: 'yes', label: 'Sí' },
      { id: 'no', label: 'No' },
    ];
  }
  const kind = meta['game:kind'];
  const d: Decision = {
    interruptId: i.id,
    threadId,
    runId,
    question: i.message ?? 'El agente necesita una decisión',
    kind: kind === 'build' || kind === 'defense' || kind === 'conquest' ? kind : 'build',
    options,
  };
  const str = (k: string) => (typeof meta[k] === 'string' ? (meta[k] as string) : undefined);
  const rec = str('game:recommended'); if (rec !== undefined) d.recommended = rec;
  const risk = str('game:risk'); if (risk !== undefined) d.risk = risk;
  const mod = str('game:moduleId'); if (mod !== undefined) d.moduleId = mod;
  const ter = str('game:territoryId'); if (ter !== undefined) d.territoryId = ter;
  if (i.expiresAt !== undefined) d.expiresAt = i.expiresAt;
  return d;
}

function isOption(o: unknown): o is DecisionOption {
  return typeof o === 'object' && o !== null && typeof (o as DecisionOption).id === 'string' && typeof (o as DecisionOption).label === 'string';
}

/**
 * Records the player's answer. AG-UI does not allow partial resumes, so a
 * ResumeInput is only returned once every open interrupt of that run has an
 * answer; until then the answer waits in the run.
 */
export function answer(state: WorldState, interruptId: string, choice: string | null, text?: string): { state: WorldState; resume?: ResumeInput } {
  const decision = state.decisions.find((d) => d.interruptId === interruptId);
  if (!decision) return { state };
  const run = state.runs[decision.runId];
  if (!run) return { state };
  const answers = { ...run.answers, [interruptId]: choice === null ? null : text === undefined ? { choice } : { choice, text } };
  const decisions = state.decisions.filter((d) => d.interruptId !== interruptId);
  const complete = run.open.every((id) => id in answers);
  const nextRun: Run = { ...run, answers };
  const next: WorldState = { ...state, decisions, runs: { ...state.runs, [decision.runId]: nextRun } };
  if (!complete) return { state: next };
  const resume: ResumeInput = {
    threadId: run.threadId,
    runId: decision.runId,
    resume: run.open.map((id) => {
      const a = answers[id];
      return a === null ? { interruptId: id, status: 'cancelled' } : { interruptId: id, status: 'resolved', payload: a };
    }),
  };
  return { state: next, resume };
}
