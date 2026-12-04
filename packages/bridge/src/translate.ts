import type { AguiEvent, DecisionKind, DecisionOption, Interrupt, ResumeInput, Tile, WorldState } from '@pac/protocol';
import { decisionInterrupt, gameEvent, initialWorld, reduce } from '@pac/protocol';
import type { ApprovalDecision, ApprovalKind, ApprovalSnapshot, AskQuestion, QuestionRecord } from './openclaw.ts';
import {
  readAgent,
  readApprovalReplay,
  readChat,
  readQuestionList,
  readQuestionRecord,
  readQuestionResolved,
  readSessionApproval,
  readToolData,
} from './openclaw.ts';

/**
 * OpenClaw → AG-UI.
 *
 * Mapping:
 * - An OpenClaw session is an AG-UI thread (`threadId = sessionKey`).
 * - An OpenClaw run is one or more AG-UI runs: AG-UI ends a run at every
 *   interrupt and continues in a new one after the resume, while OpenClaw
 *   keeps a single run blocked on the approval. Each stretch between
 *   interrupts is a "segment" with its own AG-UI runId.
 * - The interrupts are what OpenClaw is waiting on a human for: approvals
 *   (`session.approval`) and the agent's own questions (`ask_user`,
 *   `question.requested`). Everything pending on a thread goes out together
 *   in one RUN_FINISHED, because AG-UI resumes every open interrupt of a run
 *   at once.
 * - Each session's agent is a unit on the map, standing in the camp.
 */

/** A call the bridge must make on the Gateway. */
export type GatewayCall =
  | { method: 'approval.resolve'; params: { id: string; kind: ApprovalKind; decision: ApprovalDecision } }
  | { method: 'question.resolve'; params: { id: string; answers: { answers: Record<string, string[]> } } | { id: string; cancel: true } }
  /** An order for an agent. Sent by this device, so its approvals come back to us. */
  | { method: 'chat.send'; params: { sessionKey: string; message: string; idempotencyKey: string } };

/** Something OpenClaw is waiting on a human for. */
type Pending =
  | { type: 'approval'; approval: ApprovalSnapshot }
  | { type: 'question'; record: QuestionRecord; question: AskQuestion }
  /** The bridge's own question (orders: «¿Construimos esto?»). */
  | { type: 'local'; interrupt: Interrupt };

/** The player's answer to one of the bridge's own questions. */
export interface LocalAnswer {
  threadId: string;
  interruptId: string;
  /** `null` if cancelled. */
  choice: string | null;
  text?: string;
}

interface Segment {
  id: string;
  /** The OpenClaw run behind it; absent for segments opened just to carry an interrupt. */
  ocRunId?: string;
  status: 'running' | 'interrupted';
  /** Interrupt ids in the last RUN_FINISHED of this segment. */
  emitted: string[];
}

interface Thread {
  segment?: Segment | undefined;
  /** Number of segments opened, for unique runIds. */
  segments: number;
  /** By interrupt id. */
  pending: Map<string, Pending>;
  agentId: string;
  /** Where the unit stands: its camp spot, or a building site. */
  tile: Tile;
  camp: Tile;
  activity?: string;
  /** The step it is on, from its own plan («2/4 · Estilos»); shown above the activity. */
  task?: string | undefined;
  /** What was last shown, task included. */
  shown?: string | undefined;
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

const RECOMMENDED = /\s*\((recommended|recomendad[ao])\)\s*$/i;

/** Agents put the kind of decision in the question's header (see infra/sandbox/openclaw/AGENTS.md). */
export function headerKind(header: string): DecisionKind {
  const h = header.toLowerCase();
  if (/conquist|publica|enviar|venta|ventas|market|outreach/.test(h)) return 'conquest';
  if (/defens|incident|incendio|producci|caída|caida|fallo|seguridad/.test(h)) return 'defense';
  return 'build';
}

/** Interrupt id of one question of an `ask_user` prompt. */
const questionKey = (recordId: string, questionId: string) => `${recordId}/${questionId}`;

/** Builds the game decision for one question the agent asked with `ask_user`. */
export function questionInterrupt(record: QuestionRecord, q: AskQuestion): Interrupt {
  const options: DecisionOption[] = q.options.map((o) => {
    const opt: DecisionOption = { id: o.value ?? o.label, label: clip(o.label.replace(RECOMMENDED, ''), 80) };
    if (o.description) opt.detail = clip(o.description, 160);
    return opt;
  });
  const spec: Parameters<typeof decisionInterrupt>[0] = {
    id: questionKey(record.id, q.questionId),
    question: clip(q.question, 300),
    kind: headerKind(q.header),
    options,
  };
  const rec = q.options.find((o) => RECOMMENDED.test(o.label));
  if (rec) spec.recommended = rec.value ?? rec.label;
  if (q.multiSelect) spec.risk = 'Admite varias respuestas; desde aquí se elige una.';
  if (record.expiresAtMs > 0) spec.expiresAt = new Date(record.expiresAtMs).toISOString();
  return decisionInterrupt(spec);
}

const toInterrupt = (p: Pending): Interrupt =>
  p.type === 'approval' ? approvalInterrupt(p.approval) : p.type === 'question' ? questionInterrupt(p.record, p.question) : p.interrupt;

/** Where OpenClaw questions with no session land. */
const NO_SESSION = 'openclaw';

/** What the agent seems to be doing, from the tool it just called and, if they say, its arguments. */
export function toolActivity(name: string, args?: Record<string, unknown>): string {
  const n = name.toLowerCase();
  const arg = (...keys: string[]) => {
    for (const k of keys) if (typeof args?.[k] === 'string' && (args[k] as string).trim()) return (args[k] as string).trim();
    return undefined;
  };
  // Just the file name: paths are long and say little on a phone.
  const file = arg('path', 'file_path', 'filePath', 'file')?.split('/').filter(Boolean).at(-1);
  if (n === 'exec' || n === 'bash' || n === 'process' || n.includes('shell')) {
    const cmd = arg('command', 'cmd');
    return cmd ? `Ejecutando: ${clip(cmd.split('\n')[0]!, 48)}` : 'Ejecutando comandos';
  }
  if (n === 'read' || n.includes('grep') || n.includes('glob') || n.includes('list')) return file ? `Leyendo ${clip(file, 40)}` : 'Leyendo código';
  if (n === 'write' || n === 'edit' || n.includes('patch')) return file ? `Escribiendo ${clip(file, 40)}` : 'Escribiendo código';
  if (n.includes('web') || n.includes('browser') || n.includes('fetch') || n.includes('search')) return 'Buscando en la web';
  if (n === 'ask_user') return 'Preguntándote';
  return `Usando ${clip(name, 40)}`;
}

export class Translator {
  private threads = new Map<string, Thread>();
  private runThread = new Map<string, string>();
  /** Questions the game can't answer, already reported. */
  private noticed = new Set<string>();

  /** A Gateway event frame. Returns the AG-UI events to publish, in order. */
  event(name: string, payload: unknown): AguiEvent[] {
    switch (name) {
      case 'chat': {
        const e = readChat(payload);
        if (!e) return [];
        this.runThread.set(e.runId, e.sessionKey);
        const t = this.thread(e.sessionKey);
        const out: AguiEvent[] = [];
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
        // Agent events don't always say their session. A run we never saw start
        // (the bridge restarted mid-run) belongs to the only session, if there is one.
        const key = e.sessionKey ?? this.runThread.get(e.runId) ?? (this.threads.size === 1 ? [...this.threads.keys()][0] : undefined);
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
              ...this.runActive(key, e.runId, toolActivity(tool.name, tool.args)),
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
        if (e.phase === 'pending' && e.approval.status === 'pending') t.pending.set(e.approval.id, { type: 'approval', approval: e.approval });
        else t.pending.delete(e.approval.id);
        return this.flush(e.sessionKey);
      }
      case 'question.requested': {
        const r = readQuestionRecord(payload);
        if (!r || r.status !== 'pending') return [];
        return this.addQuestion(r);
      }
      case 'question.resolved': {
        const r = readQuestionResolved(payload);
        if (!r) return [];
        return this.dropQuestions((recordId) => recordId === r.id);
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
    const fresh = new Map<string, Pending>();
    for (const a of r.approvals) if (a.status === 'pending') fresh.set(a.id, { type: 'approval', approval: a });
    for (const [id, p] of t.pending) {
      // Questions aren't part of this replay; a truncated replay can't prove absence.
      if (p.type !== 'approval' || (r.truncated && !fresh.has(id))) fresh.set(id, p);
    }
    t.pending = fresh;
    return this.flush(r.sessionKey);
  }

  /** The `question.list` result after (re)connecting: the questions pending right now. */
  questions(value: unknown): AguiEvent[] {
    const list = readQuestionList(value);
    if (!list) return [];
    const pending = list.filter((r) => r.status === 'pending');
    const live = new Set(pending.map((r) => r.id));
    const out = this.dropQuestions((recordId) => !live.has(recordId));
    for (const r of pending) out.push(...this.addQuestion(r));
    return out;
  }

  /** The player's answers. Unknown or stale runs produce a RUN_ERROR, like any AG-UI backend. */
  resume(input: ResumeInput): { calls: GatewayCall[]; events: AguiEvent[]; local: LocalAnswer[] } {
    const t = this.threads.get(input.threadId);
    const seg = t?.segment;
    if (!t || !seg || seg.id !== input.runId || seg.status !== 'interrupted') {
      return { calls: [], local: [], events: [{ type: 'RUN_ERROR', message: `Respuesta para una ejecución que ya no espera: ${input.runId}` }] };
    }
    const calls: GatewayCall[] = [];
    const local: LocalAnswer[] = [];
    const prompts = new Map<string, { record: QuestionRecord; answers: Record<string, string[]> | 'cancel' }>();
    for (const r of input.resume) {
      const p = t.pending.get(r.interruptId);
      if (!p) continue;
      t.pending.delete(r.interruptId);
      const payload = r.payload as { choice?: unknown; text?: unknown } | undefined;
      const choice = payload?.choice;
      if (p.type === 'local') {
        const a: LocalAnswer = { threadId: input.threadId, interruptId: r.interruptId, choice: r.status === 'resolved' && typeof choice === 'string' ? choice : null };
        if (typeof payload?.text === 'string' && payload.text.trim()) a.text = payload.text.trim().slice(0, 4000);
        local.push(a);
        continue;
      }
      if (p.type === 'approval') {
        const a = p.approval;
        // Cancelling, or anything unexpected, denies: the safe side.
        const allowed = a.presentation.allowedDecisions;
        const decision: ApprovalDecision = r.status === 'resolved' && allowed.includes(choice as ApprovalDecision) ? (choice as ApprovalDecision) : 'deny';
        calls.push({ method: 'approval.resolve', params: { id: a.id, kind: a.presentation.kind, decision } });
        continue;
      }
      // A prompt's questions are answered together; one skipped question skips the prompt.
      const { record, question } = p;
      const valid = r.status === 'resolved' && question.options.some((o) => (o.value ?? o.label) === choice);
      const sofar = prompts.get(record.id)?.answers ?? {};
      prompts.set(record.id, { record, answers: sofar === 'cancel' || !valid ? 'cancel' : { ...sofar, [question.questionId]: [choice as string] } });
    }
    for (const [id, { record, answers }] of prompts) {
      // Whatever is left of the prompt in pending was not answered: skip it.
      for (const [key, p] of t.pending) if (p.type === 'question' && p.record.id === id) t.pending.delete(key);
      const complete = answers !== 'cancel' && Object.keys(answers).length === record.questions.length;
      calls.push({ method: 'question.resolve', params: complete ? { id, answers: { answers } } : { id, cancel: true } });
    }
    return { calls, local, events: this.flush(input.threadId) };
  }

  /** Raises one of the bridge's own questions on a session. */
  ask(key: string, interrupt: Interrupt): AguiEvent[] {
    this.thread(key).pending.set(interrupt.id, { type: 'local', interrupt });
    return this.flush(key);
  }

  /** Sends the session's unit somewhere: the camp (`undefined`) or a building site. */
  goTo(key: string, tile: Tile | undefined, activity: string): AguiEvent[] {
    const t = this.thread(key);
    const target = tile ?? t.camp;
    if (t.tile.x === target.x && t.tile.z === target.z) return this.moved(t, activity);
    t.tile = target;
    t.shown = undefined;
    return this.moved(t, activity);
  }

  /** The session an OpenClaw run belongs to, while it runs. */
  sessionOfRun(runId: string): string | undefined {
    return this.runThread.get(runId);
  }

  /** Every session the bridge has heard of. */
  sessions(): string[] {
    return [...this.threads.keys()];
  }

  private addQuestion(r: QuestionRecord): AguiEvent[] {
    const key = r.sessionKey ?? (r.runId ? this.runThread.get(r.runId) : undefined) ?? NO_SESSION;
    if (r.questions.some((q) => !q.answerable)) {
      if (this.noticed.has(r.id)) return [];
      this.noticed.add(r.id);
      return [gameEvent('game:notice', { message: 'El agente pregunta algo que hay que contestar en OpenClaw (Control UI o TUI).' })];
    }
    const t = this.thread(key);
    for (const q of r.questions) t.pending.set(questionKey(r.id, q.questionId), { type: 'question', record: r, question: q });
    return this.flush(key);
  }

  /** Removes the questions of every prompt `gone(recordId)` selects, across threads. */
  private dropQuestions(gone: (recordId: string) => boolean): AguiEvent[] {
    const out: AguiEvent[] = [];
    for (const [key, t] of this.threads) {
      let changed = false;
      for (const [id, p] of t.pending) {
        if (p.type === 'question' && gone(p.record.id)) {
          t.pending.delete(id);
          changed = true;
        }
      }
      if (changed) out.push(...this.flush(key));
    }
    return out;
  }

  private thread(key: string): Thread {
    let t = this.threads.get(key);
    if (!t) {
      const camp = CAMP[this.threads.size % CAMP.length]!;
      t = { segments: 0, pending: new Map(), agentId: key, tile: camp, camp };
      this.threads.set(key, t);
    }
    return t;
  }

  private openSegment(key: string, t: Thread, ocRunId?: string): AguiEvent {
    t.segments += 1;
    const base = ocRunId ?? 'waiting';
    t.segment = { id: `${base}#${t.segments}`, status: 'running', emitted: [] };
    if (ocRunId) t.segment.ocRunId = ocRunId;
    return { type: 'RUN_STARTED', threadId: key, runId: t.segment.id };
  }

  private moved(t: Thread, activity: string): AguiEvent[] {
    t.activity = activity;
    const shown = t.task ? `${t.task}\n${activity}` : activity;
    if (t.shown === shown) return [];
    t.shown = shown;
    return [gameEvent('game:agent_moved', { agentId: t.agentId, role: 'builder', tile: t.tile, activity: shown })];
  }

  /** The step the session's unit is on, or none. */
  setTask(key: string, task: string | undefined): AguiEvent[] {
    const t = this.thread(key);
    t.task = task;
    return this.moved(t, t.activity ?? 'Trabajando');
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
    // A segment with no run carries the bridge's own questions (or an approval
    // that came before its run's events): a run ending doesn't close it.
    if (!t.segment || t.segment.ocRunId !== ocRunId) return [];
    return [...this.closeSegment(key, t), ...this.moved(t, t.tile === t.camp ? 'En el campamento' : 'Esperando')];
  }

  private closeSegment(key: string, t: Thread): AguiEvent[] {
    const seg = t.segment;
    if (!seg) return [];
    t.segment = undefined;
    // Approvals and questions die with their run; the Gateway sends their terminal events anyway.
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

  /** Brings the thread's interrupts in line with what is pending on it. */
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
        outcome: { type: 'interrupt', interrupts: [...t.pending.values()].map(toInterrupt) },
      });
      out.push(...this.moved(t, 'Esperando tu decisión'));
      return out;
    }
    if (!seg || seg.status !== 'interrupted') return [];
    // Nothing pending any more: the run goes on in a new segment.
    const ocRunId = seg.ocRunId;
    out.push(this.openSegment(key, t, ocRunId));
    if (!ocRunId) {
      // Opened only to carry interrupts; there is no run to go on with.
      out.push({ type: 'RUN_FINISHED', threadId: key, runId: t.segment!.id, outcome: { type: 'success' } });
      t.segment = undefined;
      out.push(...this.moved(t, t.tile === t.camp ? 'En el campamento' : 'Esperando'));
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
 * approval replay and `question.list` raise the ones still pending.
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
