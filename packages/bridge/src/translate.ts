import type { AguiEvent, DecisionKind, DecisionOption, Interrupt, ResumeInput, Tile, WorldState } from '@pac/protocol';
import { decisionInterrupt, gameEvent, initialWorld, reduce } from '@pac/protocol';
import type { ApprovalDecision, ApprovalKind, ApprovalSnapshot } from './openclaw.ts';
import { readAgent, readApprovalReplay, readChat, readSessionApproval, readToolData } from './openclaw.ts';

/**
 * OpenClaw → AG-UI.
 *
 * Mapping:
 * - An OpenClaw session is an AG-UI thread (`threadId = sessionKey`).
 * - An OpenClaw run is one or more AG-UI runs: AG-UI ends a run at every
 *   interrupt and continues in a new one after the resume, while OpenClaw
 *   keeps a single run blocked on the approval. Each stretch between
 *   interrupts is a "segment" with its own AG-UI runId.
 * - Pending approvals are the interrupts. All the pending approvals of a
 *   thread go out together in one RUN_FINISHED, because AG-UI resumes every
 *   open interrupt of a run at once.
 * - Each session's agent is a unit on the map, standing in the camp.
 */

/** A call the bridge must make on the Gateway. */
export type GatewayCall = { method: 'approval.resolve'; params: { id: string; kind: ApprovalKind; decision: ApprovalDecision } };

interface Segment {
  id: string;
  /** The OpenClaw run behind it; absent for segments opened just to carry an approval. */
  ocRunId?: string;
  status: 'running' | 'interrupted';
  /** Approval ids in the last RUN_FINISHED of this segment. */
  emitted: string[];
}

interface Thread {
  segment?: Segment | undefined;
  /** Number of segments opened, for unique runIds. */
  segments: number;
  pending: Map<string, ApprovalSnapshot>;
  agentId: string;
  tile: Tile;
  activity?: string;
}

const CAMP: readonly Tile[] = [
  { x: 0, z: 1 }, { x: -1, z: 1 }, { x: 1, z: 1 }, { x: 0, z: 2 }, { x: -1, z: 2 }, { x: 1, z: 2 },
];

const DECISION_OPTION: Record<ApprovalDecision, DecisionOption> = {
  'allow-once': { id: 'allow-once', label: 'Permitir esta vez' },
  'allow-always': { id: 'allow-always', label: 'Permitir siempre', detail: 'No volverá a preguntar por esto' },
  deny: { id: 'deny', label: 'Denegar' },
};

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Builds the game decision for an OpenClaw approval. */
export function approvalInterrupt(a: ApprovalSnapshot): Interrupt {
  const p = a.presentation;
  let question: string;
  let risk: string | undefined;
  let kind: DecisionKind = 'build';
  switch (p.kind) {
    case 'exec':
      question = `Quiere ejecutar: ${clip(p.commandPreview || p.commandText, 200)}`;
      risk = p.warningText ?? undefined;
      break;
    case 'plugin':
      question = clip(p.title, 200);
      risk = [p.description, p.detail].filter(Boolean).join(' · ') || undefined;
      if (p.severity === 'critical') kind = 'defense';
      break;
    case 'system-agent':
      question = clip(p.title, 200);
      risk = p.description || undefined;
      break;
  }
  // Anything that leaves the sandbox is conquest: it always needs a decision.
  const scope = p.kind === 'system-agent' ? undefined : p.scope;
  if (scope && (scope.kind === 'payment' || scope.kind === 'external-post' || (scope.kind === 'message-send' && scope.audience === 'external'))) {
    kind = 'conquest';
  }
  const spec: Parameters<typeof decisionInterrupt>[0] = {
    id: a.id,
    question,
    kind,
    options: p.allowedDecisions.map((d) => DECISION_OPTION[d]),
  };
  if (risk) spec.risk = clip(risk, 300);
  if (a.expiresAtMs > 0) spec.expiresAt = new Date(a.expiresAtMs).toISOString();
  return decisionInterrupt(spec);
}

/** What the agent seems to be doing, from the tool it just called. */
export function toolActivity(name: string): string {
  const n = name.toLowerCase();
  if (n === 'exec' || n === 'bash' || n === 'process' || n.includes('shell')) return 'Ejecutando comandos';
  if (n === 'read' || n.includes('grep') || n.includes('glob') || n.includes('list')) return 'Leyendo código';
  if (n === 'write' || n === 'edit' || n.includes('patch')) return 'Escribiendo código';
  if (n.includes('web') || n.includes('browser') || n.includes('fetch') || n.includes('search')) return 'Buscando en la web';
  return `Usando ${clip(name, 40)}`;
}

export class Translator {
  private threads = new Map<string, Thread>();
  private runThread = new Map<string, string>();

  /** A Gateway event frame. Returns the AG-UI events to publish, in order. */
  event(name: string, payload: unknown): AguiEvent[] {
    switch (name) {
      case 'chat': {
        const e = readChat(payload);
        if (!e) return [];
        this.runThread.set(e.runId, e.sessionKey);
        const t = this.thread(e.sessionKey);
        const out: AguiEvent[] = [];
        if (e.agentId && t.agentId !== e.agentId) t.agentId = e.agentId;
        if (e.state === 'status' || e.state === 'delta') {
          out.push(...this.runActive(e.sessionKey, e.runId));
        } else {
          if (e.state === 'error') out.push({ type: 'RUN_ERROR', message: e.errorMessage ?? 'El agente ha fallado' });
          if (e.state === 'aborted') out.push({ type: 'RUN_ERROR', message: 'Ejecución cancelada', code: 'aborted' });
          out.push(...this.runEnded(e.sessionKey, e.runId));
        }
        return out;
      }
      case 'agent': {
        const e = readAgent(payload);
        if (!e) return [];
        const key = e.sessionKey ?? this.runThread.get(e.runId);
        if (!key) return [];
        this.runThread.set(e.runId, key);
        if (e.stream === 'lifecycle') {
          const phase = e.data['phase'];
          if (phase === 'start') return this.runActive(key, e.runId, 'Pensando');
          if (phase === 'end') return this.runEnded(key, e.runId);
          if (phase === 'error') return [{ type: 'RUN_ERROR', message: typeof e.data['error'] === 'string' ? e.data['error'] : 'El agente ha fallado' }, ...this.runEnded(key, e.runId)];
          return [];
        }
        if (e.stream === 'tool') {
          const tool = readToolData(e.data);
          if (!tool) return [];
          if (tool.phase === 'start') {
            return [
              ...this.runActive(key, e.runId, toolActivity(tool.name)),
              { type: 'TOOL_CALL_START', toolCallId: tool.toolCallId, toolCallName: tool.name },
            ];
          }
          if (tool.phase === 'result') return [{ type: 'TOOL_CALL_END', toolCallId: tool.toolCallId }];
        }
        return [];
      }
      case 'session.approval': {
        const e = readSessionApproval(payload);
        if (!e) return [];
        const t = this.thread(e.sessionKey);
        if (e.phase === 'pending' && e.approval.status === 'pending') t.pending.set(e.approval.id, e.approval);
        else t.pending.delete(e.approval.id);
        return this.flush(e.sessionKey);
      }
      default:
        return [];
    }
  }

  /**
   * The `approvalReplay` of a (re)subscription: the approvals pending right
   * now. Anything the bridge thought pending and isn't here was settled while
   * it wasn't listening.
   */
  replay(value: unknown): AguiEvent[] {
    const r = readApprovalReplay(value);
    if (!r) return [];
    const t = this.thread(r.sessionKey);
    const fresh = new Map(r.approvals.filter((a) => a.status === 'pending').map((a) => [a.id, a] as const));
    // A truncated replay can't prove absence: keep what we had.
    if (r.truncated) for (const [id, a] of t.pending) if (!fresh.has(id)) fresh.set(id, a);
    t.pending = fresh;
    return this.flush(r.sessionKey);
  }

  /** The player's answers. Unknown or stale runs produce a RUN_ERROR, like any AG-UI backend. */
  resume(input: ResumeInput): { calls: GatewayCall[]; events: AguiEvent[] } {
    const t = this.threads.get(input.threadId);
    const seg = t?.segment;
    if (!t || !seg || seg.id !== input.runId || seg.status !== 'interrupted') {
      return { calls: [], events: [{ type: 'RUN_ERROR', message: `Respuesta para una ejecución que ya no espera: ${input.runId}` }] };
    }
    const calls: GatewayCall[] = [];
    for (const r of input.resume) {
      const a = t.pending.get(r.interruptId);
      if (!a) continue;
      const choice = (r.payload as { choice?: unknown } | undefined)?.choice;
      const allowed = a.presentation.allowedDecisions;
      // Cancelling, or anything unexpected, denies: the safe side.
      const decision: ApprovalDecision = r.status === 'resolved' && allowed.includes(choice as ApprovalDecision) ? (choice as ApprovalDecision) : 'deny';
      calls.push({ method: 'approval.resolve', params: { id: a.id, kind: a.presentation.kind, decision } });
      t.pending.delete(a.id);
    }
    return { calls, events: this.flush(input.threadId) };
  }

  private thread(key: string): Thread {
    let t = this.threads.get(key);
    if (!t) {
      t = { segments: 0, pending: new Map(), agentId: key, tile: CAMP[this.threads.size % CAMP.length]! };
      this.threads.set(key, t);
    }
    return t;
  }

  private openSegment(key: string, t: Thread, ocRunId?: string): AguiEvent {
    t.segments += 1;
    const base = ocRunId ?? 'approval';
    t.segment = { id: `${base}#${t.segments}`, status: 'running', emitted: [] };
    if (ocRunId) t.segment.ocRunId = ocRunId;
    return { type: 'RUN_STARTED', threadId: key, runId: t.segment.id };
  }

  private moved(t: Thread, activity: string): AguiEvent[] {
    if (t.activity === activity) return [];
    t.activity = activity;
    return [gameEvent('game:agent_moved', { agentId: t.agentId, role: 'builder', tile: t.tile, activity })];
  }

  /** The OpenClaw run is doing something: make sure an AG-UI run is open for it. */
  private runActive(key: string, ocRunId: string, activity?: string): AguiEvent[] {
    const t = this.thread(key);
    const out: AguiEvent[] = [];
    const seg = t.segment;
    if (!seg) {
      out.push(this.openSegment(key, t, ocRunId));
    } else if (!seg.ocRunId) {
      // A segment opened for an approval turns out to belong to this run.
      seg.ocRunId = ocRunId;
    } else if (seg.ocRunId !== ocRunId) {
      // A different run started on the thread: close the previous one.
      out.push(...this.closeSegment(key, t));
      out.push(this.openSegment(key, t, ocRunId));
    }
    // While a decision is open the unit keeps saying so.
    if (activity && t.segment?.status !== 'interrupted') out.push(...this.moved(t, activity));
    return out;
  }

  private runEnded(key: string, ocRunId: string): AguiEvent[] {
    const t = this.thread(key);
    this.runThread.delete(ocRunId);
    if (!t.segment || (t.segment.ocRunId && t.segment.ocRunId !== ocRunId)) return [];
    return [...this.closeSegment(key, t), ...this.moved(t, 'En el campamento')];
  }

  private closeSegment(key: string, t: Thread): AguiEvent[] {
    const seg = t.segment;
    if (!seg) return [];
    t.segment = undefined;
    // Approvals die with their run; if one is still listed, the Gateway will send its terminal event.
    t.pending.clear();
    const out: AguiEvent[] = [];
    let runId = seg.id;
    if (seg.status === 'interrupted') {
      // It already finished (with the interrupt); a new segment clears its decisions.
      out.push(this.openSegment(key, t));
      runId = t.segment!.id;
    }
    out.push({ type: 'RUN_FINISHED', threadId: key, runId, outcome: { type: 'success' } });
    t.segment = undefined;
    return out;
  }

  /** Brings the thread's interrupts in line with its pending approvals. */
  private flush(key: string): AguiEvent[] {
    const t = this.thread(key);
    const ids = [...t.pending.keys()];
    const seg = t.segment;
    const out: AguiEvent[] = [];
    if (ids.length > 0) {
      if (seg && seg.status === 'interrupted' && sameSet(seg.emitted, ids)) return [];
      if (!seg) out.push(this.openSegment(key, t));
      const current = t.segment!;
      current.status = 'interrupted';
      current.emitted = ids;
      out.push({
        type: 'RUN_FINISHED',
        threadId: key,
        runId: current.id,
        outcome: { type: 'interrupt', interrupts: [...t.pending.values()].map(approvalInterrupt) },
      });
      out.push(...this.moved(t, 'Esperando tu decisión'));
      return out;
    }
    if (!seg || seg.status !== 'interrupted') return [];
    // Nothing pending any more: the run goes on in a new segment.
    const ocRunId = seg.ocRunId;
    out.push(this.openSegment(key, t, ocRunId));
    if (!ocRunId) {
      // Opened only to carry approvals; there is no run to go on with.
      out.push({ type: 'RUN_FINISHED', threadId: key, runId: t.segment!.id, outcome: { type: 'success' } });
      t.segment = undefined;
      out.push(...this.moved(t, 'En el campamento'));
    } else {
      out.push(...this.moved(t, 'Trabajando'));
    }
    return out;
  }
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

/**
 * After a bridge restart the translator starts empty, so decisions left open
 * in the event log can't be answered. This closes them; the Gateway's
 * approval replay raises the ones that are still pending.
 */
export function closeStaleRuns(log: readonly AguiEvent[], restartId: string): AguiEvent[] {
  const world: WorldState = log.reduce(reduce, initialWorld());
  // Runs are kept in the order they started, so the last one per thread wins.
  const latest = new Map<string, string>();
  for (const run of Object.values(world.runs)) latest.set(run.threadId, run.status);
  const threads = new Set<string>();
  for (const [threadId, status] of latest) if (status === 'running' || status === 'interrupted') threads.add(threadId);
  for (const d of world.decisions) threads.add(d.threadId);
  const out: AguiEvent[] = [];
  for (const threadId of threads) {
    const runId = `restart-${restartId}-${threadId}`;
    out.push({ type: 'RUN_STARTED', threadId, runId }, { type: 'RUN_FINISHED', threadId, runId, outcome: { type: 'success' } });
  }
  return out;
}
