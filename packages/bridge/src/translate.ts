import type { AguiEvent, DecisionKind, DecisionOption, Interrupt, ResumeInput, Tile, WorldState } from '@pac/protocol';
import { decisionInterrupt, gameEvent, initialWorld, reduce } from '@pac/protocol';
import type { ApprovalReply, HarnessApproval, HarnessCall, HarnessEvent, HarnessQuestion } from './harness.ts';
import { tr } from './lang.ts';

/**
 * Harness events → AG-UI.
 *
 * Mapping:
 * - A unit (an agent on the map) is an AG-UI thread (`threadId = unit`).
 * - A harness turn is one or more AG-UI runs: AG-UI ends a run at every
 *   interrupt and continues in a new one after the resume, while the harness
 *   keeps a single turn blocked on the answer. Each stretch between
 *   interrupts is a "segment" with its own AG-UI runId.
 * - The interrupts are what the harness is waiting on a human for: approvals
 *   and the agent's own questions. Everything pending on a thread goes out
 *   together in one RUN_FINISHED, because AG-UI resumes every open interrupt
 *   of a run at once.
 * - Each unit is a drone on the map, standing in the camp.
 */

/** Something the harness (or the bridge) is waiting on a human for. */
type Pending =
  | { type: 'approval'; approval: HarnessApproval }
  /** One question (`index`) of a question prompt. */
  | { type: 'question'; prompt: HarnessQuestion; index: number }
  /** The bridge's own question (orders: «¿Contestas?»). */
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
  /** The harness turn behind it; absent for segments opened just to carry an interrupt. */
  turn?: string;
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

const REPLY_OPTION: Record<ApprovalReply, DecisionOption> = {
  once: { id: 'once', label: tr('Permitir esta vez') },
  always: { id: 'always', label: tr('Permitir siempre'), detail: tr('No volverá a preguntar por esto') },
  reject: { id: 'reject', label: tr('Denegar') },
};

/** The option that lets the player answer in their own words. */
const OWN = '__own';

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Builds the game decision for an approval. */
export function approvalInterrupt(a: HarnessApproval): Interrupt {
  const spec: Parameters<typeof decisionInterrupt>[0] = {
    id: a.id,
    question: clip(a.question, 200),
    kind: a.kind,
    options: a.replies.map((r) => REPLY_OPTION[r]),
  };
  if (a.detail) spec.risk = clip(a.detail, 300);
  return decisionInterrupt(spec);
}

const RECOMMENDED = /\s*\((recommended|recomendad[ao])\)\s*$/i;

/** Agents put the kind of decision in the question's header (see the agents' instructions). */
export function headerKind(header: string): DecisionKind {
  const h = header.toLowerCase();
  if (/conquist|conquest|publica|enviar|venta|ventas|market|outreach/.test(h)) return 'conquest';
  if (/defens|defenc|incident|incendio|producci|caída|caida|fallo|seguridad/.test(h)) return 'defense';
  return 'build';
}

/** Interrupt id of one question of a prompt. */
const questionKey = (promptId: string, index: number) => `${promptId}/${index}`;

/** Builds the game decision for one question of a prompt. Option ids are the labels the harness expects back. */
export function questionInterrupt(prompt: HarnessQuestion, index: number): Interrupt {
  const q = prompt.questions[index]!;
  const options: DecisionOption[] = q.options.map((o) => {
    const opt: DecisionOption = { id: o.label, label: clip(o.label.replace(RECOMMENDED, ''), 80) };
    if (o.description) opt.detail = clip(o.description, 160);
    return opt;
  });
  if (q.custom !== false) options.push({ id: OWN, label: tr('Otra respuesta'), input: tr('Tu respuesta') });
  const spec: Parameters<typeof decisionInterrupt>[0] = {
    id: questionKey(prompt.id, index),
    question: clip(q.question, 300),
    kind: headerKind(q.header),
    options,
  };
  const rec = q.options.find((o) => RECOMMENDED.test(o.label));
  if (rec) spec.recommended = rec.label;
  if (q.multiple) spec.risk = tr('Admite varias respuestas; desde aquí se elige una.');
  return decisionInterrupt(spec);
}

const toInterrupt = (p: Pending): Interrupt =>
  p.type === 'approval' ? approvalInterrupt(p.approval) : p.type === 'question' ? questionInterrupt(p.prompt, p.index) : p.interrupt;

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
    return cmd ? tr('Ejecutando: {cmd}', { cmd: clip(cmd.split('\n')[0]!, 48) }) : tr('Ejecutando comandos');
  }
  if (n === 'read' || n.includes('grep') || n.includes('glob') || n.includes('list')) return file ? tr('Leyendo {file}', { file: clip(file, 40) }) : tr('Leyendo código');
  if (n === 'write' || n === 'edit' || n.includes('patch')) return file ? tr('Escribiendo {file}', { file: clip(file, 40) }) : tr('Escribiendo código');
  if (n.includes('web') || n.includes('browser') || n.includes('fetch') || n.includes('search')) return tr('Buscando en la web');
  if (n === 'question' || n === 'ask_user') return tr('Preguntándote');
  if (n.includes('todo')) return tr('Apuntando el plan');
  if (n === 'task') return tr('Encargando una parte a otro agente');
  return `Usando ${clip(name, 40)}`;
}

export class Translator {
  private threads = new Map<string, Thread>();

  /** A harness event. Returns the AG-UI events to publish, in order. */
  event(e: HarnessEvent): AguiEvent[] {
    switch (e.type) {
      case 'busy':
        return this.runActive(e.unit, e.turn);
      case 'tool':
        if (e.phase === 'start') {
          return [...this.runActive(e.unit, e.turn, toolActivity(e.name, e.args)), { type: 'TOOL_CALL_START', toolCallId: e.id, toolCallName: e.name }];
        }
        return [{ type: 'TOOL_CALL_END', toolCallId: e.id }];
      case 'turn_end': {
        const out: AguiEvent[] = [];
        if (e.state === 'error') out.push({ type: 'RUN_ERROR', message: e.error ?? tr('El agente ha fallado') });
        if (e.state === 'aborted') out.push({ type: 'RUN_ERROR', message: tr('Ejecución cancelada'), code: 'aborted' });
        return [...out, ...this.runEnded(e.unit, e.turn)];
      }
      case 'question': {
        const t = this.thread(e.question.unit);
        e.question.questions.forEach((_, i) => t.pending.set(questionKey(e.question.id, i), { type: 'question', prompt: e.question, index: i }));
        return this.flush(e.question.unit);
      }
      case 'approval':
        this.thread(e.approval.unit).pending.set(e.approval.id, { type: 'approval', approval: e.approval });
        return this.flush(e.approval.unit);
      case 'helpers':
        return [gameEvent('game:agent_helpers', { agentId: this.thread(e.unit).agentId, count: e.count })];
      case 'settled':
        return this.drop((p) => (p.type === 'question' ? p.prompt.id : p.type === 'approval' ? p.approval.id : undefined) === e.id);
      case 'pending': {
        // What isn't in the list was settled while we weren't listening.
        const live = new Set([...e.questions.map((q) => q.id), ...e.approvals.map((a) => a.id)]);
        const out = this.drop((p) => (p.type === 'question' ? !live.has(p.prompt.id) : p.type === 'approval' ? !live.has(p.approval.id) : false));
        for (const q of e.questions) out.push(...this.event({ type: 'question', question: q }));
        for (const a of e.approvals) out.push(...this.event({ type: 'approval', approval: a }));
        return out;
      }
      default:
        return [];
    }
  }

  /** The player's answers. Unknown or stale runs produce a RUN_ERROR, like any AG-UI backend. */
  resume(input: ResumeInput): { calls: HarnessCall[]; events: AguiEvent[]; local: LocalAnswer[] } {
    const t = this.threads.get(input.threadId);
    const seg = t?.segment;
    if (!t || !seg || seg.id !== input.runId || seg.status !== 'interrupted') {
      return { calls: [], local: [], events: [{ type: 'RUN_ERROR', message: `Respuesta para una ejecución que ya no espera: ${input.runId}` }] };
    }
    const calls: HarnessCall[] = [];
    const local: LocalAnswer[] = [];
    const prompts = new Map<string, { prompt: HarnessQuestion; answers: string[][] | null }>();
    for (const r of input.resume) {
      const p = t.pending.get(r.interruptId);
      if (!p) continue;
      t.pending.delete(r.interruptId);
      const payload = r.payload as { choice?: unknown; text?: unknown } | undefined;
      const choice = r.status === 'resolved' && typeof payload?.choice === 'string' ? payload.choice : null;
      const text = typeof payload?.text === 'string' && payload.text.trim() ? payload.text.trim().slice(0, 4000) : undefined;
      if (p.type === 'local') {
        local.push({ threadId: input.threadId, interruptId: r.interruptId, choice, ...(text ? { text } : {}) });
        continue;
      }
      if (p.type === 'approval') {
        // Cancelling, or anything unexpected, denies: the safe side.
        const reply = p.approval.replies.find((x) => x === choice) ?? 'reject';
        calls.push({ type: 'approve', id: p.approval.id, reply });
        continue;
      }
      // A prompt's questions are answered together; one skipped question rejects the prompt.
      const q = p.prompt.questions[p.index]!;
      const value = choice === OWN ? text : choice !== null && q.options.some((o) => o.label === choice) ? choice : undefined;
      // `null` once any question of the prompt was skipped: the whole prompt is rejected.
      const prev = prompts.get(p.prompt.id);
      const sofar: string[][] | null = prev ? prev.answers : p.prompt.questions.map(() => []);
      if (sofar === null || value === undefined) {
        prompts.set(p.prompt.id, { prompt: p.prompt, answers: null });
      } else {
        sofar[p.index] = [value];
        prompts.set(p.prompt.id, { prompt: p.prompt, answers: sofar });
      }
    }
    for (const [id, { prompt, answers }] of prompts) {
      // Whatever is left of the prompt in pending was not answered: it goes with the rest.
      for (const [key, p] of t.pending) if (p.type === 'question' && p.prompt.id === id) t.pending.delete(key);
      const complete = answers !== null && answers.every((a) => a.length > 0) && answers.length === prompt.questions.length;
      calls.push({ type: 'answer', id, answers: complete ? answers : null });
    }
    return { calls, local, events: this.flush(input.threadId) };
  }

  /** Raises one of the bridge's own questions on a unit. */
  ask(key: string, interrupt: Interrupt): AguiEvent[] {
    this.thread(key).pending.set(interrupt.id, { type: 'local', interrupt });
    return this.flush(key);
  }

  /** Sends the unit somewhere: the camp (`undefined`) or a building site. */
  goTo(key: string, tile: Tile | undefined, activity: string): AguiEvent[] {
    const t = this.thread(key);
    const target = tile ?? t.camp;
    if (t.tile.x === target.x && t.tile.z === target.z) return this.moved(t, activity);
    t.tile = target;
    t.shown = undefined;
    return this.moved(t, activity);
  }

  /** Every unit the bridge has heard of. */
  units(): string[] {
    return [...this.threads.keys()];
  }

  /** Removes the pending questions and approvals `gone` selects, across threads. */
  private drop(gone: (p: Pending) => boolean): AguiEvent[] {
    const out: AguiEvent[] = [];
    for (const [key, t] of this.threads) {
      let changed = false;
      for (const [id, p] of t.pending) {
        if (p.type !== 'local' && gone(p)) {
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

  private openSegment(key: string, t: Thread, turn?: string): AguiEvent {
    t.segments += 1;
    t.segment = { id: `${turn ?? 'waiting'}#${t.segments}`, status: 'running', emitted: [] };
    if (turn) t.segment.turn = turn;
    return { type: 'RUN_STARTED', threadId: key, runId: t.segment.id };
  }

  private moved(t: Thread, activity: string): AguiEvent[] {
    t.activity = activity;
    const shown = t.task ? `${t.task}\n${activity}` : activity;
    if (t.shown === shown) return [];
    t.shown = shown;
    return [gameEvent('game:agent_moved', { agentId: t.agentId, role: 'builder', tile: t.tile, activity: shown })];
  }

  /** The step the unit is on, or none. */
  setTask(key: string, task: string | undefined): AguiEvent[] {
    const t = this.thread(key);
    t.task = task;
    return this.moved(t, t.activity ?? tr('Trabajando'));
  }

  /** The turn is doing something: make sure an AG-UI run is open for it. */
  private runActive(key: string, turn: string, activity?: string): AguiEvent[] {
    const t = this.thread(key);
    const out: AguiEvent[] = [];
    const seg = t.segment;
    let fresh = false;
    if (!seg) {
      out.push(this.openSegment(key, t, turn));
      fresh = true;
    } else if (!seg.turn) {
      // A segment opened for an approval turns out to belong to this turn.
      seg.turn = turn;
    } else if (seg.turn !== turn) {
      // A different turn started on the thread: close the previous one.
      out.push(...this.closeSegment(key, t));
      out.push(this.openSegment(key, t, turn));
      fresh = true;
    }
    // While a decision is open the unit keeps saying so.
    const say = activity ?? (fresh ? tr('Pensando') : undefined);
    if (say && t.segment?.status !== 'interrupted') out.push(...this.moved(t, say));
    return out;
  }

  private runEnded(key: string, turn: string): AguiEvent[] {
    const t = this.thread(key);
    // A segment with no turn carries the bridge's own questions (or an approval
    // that came before its turn's events): a turn ending doesn't close it.
    if (!t.segment || t.segment.turn !== turn) return [];
    return [...this.closeSegment(key, t), ...this.moved(t, t.tile === t.camp ? tr('En el campamento') : tr('Esperando'))];
  }

  private closeSegment(key: string, t: Thread): AguiEvent[] {
    const seg = t.segment;
    if (!seg) return [];
    t.segment = undefined;
    // Approvals and questions die with their turn; the harness settles them anyway.
    for (const [id, p] of t.pending) if (p.type !== 'local') t.pending.delete(id);
    const out: AguiEvent[] = [];
    let runId = seg.id;
    if (seg.status === 'interrupted') {
      // It already finished (with the interrupt); a new segment clears its decisions.
      out.push(this.openSegment(key, t));
      runId = t.segment!.id;
    }
    out.push({ type: 'RUN_FINISHED', threadId: key, runId, outcome: { type: 'success' } });
    t.segment = undefined;
    // The bridge's own questions outlive the turn: raise them again.
    if (t.pending.size) out.push(...this.flush(key));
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
      out.push(...this.moved(t, tr('Esperando tu decisión')));
      return out;
    }
    if (!seg || seg.status !== 'interrupted') return [];
    // Nothing pending any more: the turn goes on in a new segment.
    const turn = seg.turn;
    out.push(this.openSegment(key, t, turn));
    if (!turn) {
      // Opened only to carry interrupts; there is no turn to go on with.
      out.push({ type: 'RUN_FINISHED', threadId: key, runId: t.segment!.id, outcome: { type: 'success' } });
      t.segment = undefined;
      out.push(...this.moved(t, t.tile === t.camp ? tr('En el campamento') : tr('Esperando')));
    } else {
      out.push(...this.moved(t, tr('Trabajando')));
    }
    return out;
  }
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

/**
 * After a bridge restart the translator starts empty, so decisions left open
 * in the event log can't be answered. This closes them; the harness's list of
 * pending questions and approvals raises the ones still open.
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
