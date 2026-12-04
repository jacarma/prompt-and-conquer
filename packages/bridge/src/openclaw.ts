/**
 * The slice of OpenClaw's Gateway protocol (v4) the bridge reads, checked
 * against @openclaw/gateway-protocol 2026.12.2 and the gateway sources of the
 * same release. Payloads are parsed defensively: anything unexpected is
 * ignored rather than trusted.
 */

export type ApprovalDecision = 'allow-once' | 'allow-always' | 'deny';
export type ApprovalKind = 'exec' | 'plugin' | 'system-agent';

/** Where an approved action reaches; only some of these leave the sandbox. */
export type ApprovalScope =
  | { kind: 'message-send'; target: string; audience?: 'internal' | 'external' }
  | { kind: 'payment'; amount: string; currency: string; target: string }
  | { kind: 'external-post'; target: string; visibility: 'public' | 'restricted' }
  | { kind: 'standing-grant'; automation: string; command: string };

export type ApprovalPresentation =
  | { kind: 'exec'; commandText: string; commandPreview?: string | null; warningText?: string | null; scope?: ApprovalScope; allowedDecisions: ApprovalDecision[] }
  | { kind: 'plugin'; title: string; description: string; detail?: string; severity: 'info' | 'warning' | 'critical'; scope?: ApprovalScope; allowedDecisions: ApprovalDecision[] }
  | { kind: 'system-agent'; title: string; description: string; allowedDecisions: ApprovalDecision[] };

/** `approval` in `session.approval` events and in a subscription's `approvalReplay`. */
export interface ApprovalSnapshot {
  id: string;
  expiresAtMs: number;
  presentation: ApprovalPresentation;
  status: string;
}

/** `session.approval` event payload. */
export interface SessionApprovalEvent {
  sessionKey: string;
  phase: 'pending' | 'terminal';
  approval: ApprovalSnapshot;
}

/** `sessions.messages.subscribe` response, when called with `includeApprovals: true`. */
export interface ApprovalReplay {
  sessionKey: string;
  approvals: ApprovalSnapshot[];
  truncated: boolean;
}

/** `chat` event payload (only the fields the bridge uses). */
export interface ChatEvent {
  runId: string;
  sessionKey: string;
  agentId?: string;
  state: 'status' | 'delta' | 'final' | 'aborted' | 'error';
  errorMessage?: string;
  /** The assistant's text, on `final`. */
  text?: string;
}

/** `agent` event payload. `data` depends on `stream`; see the readers below. */
export interface AgentEvent {
  runId: string;
  stream: string;
  data: Record<string, unknown>;
  sessionKey?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const DECISIONS: readonly string[] = ['allow-once', 'allow-always', 'deny'];

export function readDecisions(v: unknown): ApprovalDecision[] {
  return Array.isArray(v) ? v.filter((d): d is ApprovalDecision => DECISIONS.includes(d as string)) : [];
}

function readScope(v: unknown): ApprovalScope | undefined {
  if (!isRecord(v)) return undefined;
  switch (v['kind']) {
    case 'message-send': {
      const audience = v['audience'] === 'internal' || v['audience'] === 'external' ? v['audience'] : undefined;
      const s: ApprovalScope = { kind: 'message-send', target: str(v['target']) ?? '' };
      if (audience) s.audience = audience;
      return s;
    }
    case 'payment':
      return { kind: 'payment', amount: str(v['amount']) ?? '', currency: str(v['currency']) ?? '', target: str(v['target']) ?? '' };
    case 'external-post':
      return { kind: 'external-post', target: str(v['target']) ?? '', visibility: v['visibility'] === 'restricted' ? 'restricted' : 'public' };
    case 'standing-grant':
      return { kind: 'standing-grant', automation: str(v['automation']) ?? '', command: str(v['command']) ?? '' };
    default:
      return undefined;
  }
}

function readPresentation(v: unknown): ApprovalPresentation | undefined {
  if (!isRecord(v)) return undefined;
  const allowedDecisions = readDecisions(v['allowedDecisions']);
  if (allowedDecisions.length === 0) return undefined;
  const scope = readScope(v['scope']);
  switch (v['kind']) {
    case 'exec': {
      const commandText = str(v['commandText']);
      if (commandText === undefined) return undefined;
      const p: ApprovalPresentation = { kind: 'exec', commandText, allowedDecisions };
      const preview = str(v['commandPreview']); if (preview) p.commandPreview = preview;
      const warning = str(v['warningText']); if (warning) p.warningText = warning;
      if (scope) p.scope = scope;
      return p;
    }
    case 'plugin': {
      const title = str(v['title']);
      if (title === undefined) return undefined;
      const sev = v['severity'];
      const p: ApprovalPresentation = {
        kind: 'plugin',
        title,
        description: str(v['description']) ?? '',
        severity: sev === 'warning' || sev === 'critical' ? sev : 'info',
        allowedDecisions,
      };
      const detail = str(v['detail']); if (detail) p.detail = detail;
      if (scope) p.scope = scope;
      return p;
    }
    case 'system-agent': {
      const title = str(v['title']);
      if (title === undefined) return undefined;
      return { kind: 'system-agent', title, description: str(v['description']) ?? '', allowedDecisions };
    }
    default:
      return undefined;
  }
}

export function readApproval(v: unknown): ApprovalSnapshot | undefined {
  if (!isRecord(v)) return undefined;
  const id = str(v['id']);
  const presentation = readPresentation(v['presentation']);
  if (!id || !presentation) return undefined;
  const expiresAtMs = typeof v['expiresAtMs'] === 'number' ? v['expiresAtMs'] : 0;
  return { id, expiresAtMs, presentation, status: str(v['status']) ?? 'pending' };
}

export function readSessionApproval(v: unknown): SessionApprovalEvent | undefined {
  if (!isRecord(v)) return undefined;
  const sessionKey = str(v['sessionKey']);
  const phase = v['phase'];
  const approval = readApproval(v['approval']);
  if (!sessionKey || (phase !== 'pending' && phase !== 'terminal') || !approval) return undefined;
  return { sessionKey, phase, approval };
}

export function readApprovalReplay(v: unknown): ApprovalReplay | undefined {
  if (!isRecord(v)) return undefined;
  const sessionKey = str(v['sessionKey']);
  if (!sessionKey || !Array.isArray(v['approvals'])) return undefined;
  const approvals = v['approvals'].map(readApproval).filter((a): a is ApprovalSnapshot => a !== undefined);
  return { sessionKey, approvals, truncated: v['truncated'] === true };
}

export function readChat(v: unknown): ChatEvent | undefined {
  if (!isRecord(v)) return undefined;
  const runId = str(v['runId']);
  const sessionKey = str(v['sessionKey']);
  const state = v['state'];
  if (!runId || !sessionKey) return undefined;
  if (state !== 'status' && state !== 'delta' && state !== 'final' && state !== 'aborted' && state !== 'error') return undefined;
  const e: ChatEvent = { runId, sessionKey, state };
  const agentId = str(v['agentId']); if (agentId) e.agentId = agentId;
  const err = str(v['errorMessage']); if (err) e.errorMessage = err;
  if (state === 'final') {
    const text = messageText(v['message']);
    if (text) e.text = text;
  }
  return e;
}

/** The text of a chat message: a string, `{ content: string }` or `{ content: [{ type: 'text', text }] }`. */
export function messageText(m: unknown): string | undefined {
  if (typeof m === 'string') return m.trim() || undefined;
  if (!isRecord(m)) return undefined;
  const c = m['content'] ?? m['text'];
  if (typeof c === 'string') return c.trim() || undefined;
  if (!Array.isArray(c)) return undefined;
  const parts = c.flatMap((p: unknown) => (isRecord(p) && p['type'] === 'text' && typeof p['text'] === 'string' ? [p['text']] : []));
  return parts.join('\n').trim() || undefined;
}

export function readAgent(v: unknown): AgentEvent | undefined {
  if (!isRecord(v)) return undefined;
  const runId = str(v['runId']);
  const stream = str(v['stream']);
  if (!runId || !stream || !isRecord(v['data'])) return undefined;
  const e: AgentEvent = { runId, stream, data: v['data'] };
  const sessionKey = str(v['sessionKey']); if (sessionKey) e.sessionKey = sessionKey;
  return e;
}

/** `agent` events on the `tool` stream: `{ phase: 'start' | 'result' | …, name, toolCallId, args? }`. */
export function readToolData(data: Record<string, unknown>): { phase: string; name: string; toolCallId: string; args?: Record<string, unknown> } | undefined {
  const phase = str(data['phase']);
  const name = str(data['name']);
  const toolCallId = str(data['toolCallId']);
  if (!phase || !name || !toolCallId) return undefined;
  const t: { phase: string; name: string; toolCallId: string; args?: Record<string, unknown> } = { phase, name, toolCallId };
  if (isRecord(data['args'])) t.args = data['args'];
  return t;
}

/** One question of an `ask_user` prompt. */
export interface AskQuestion {
  questionId: string;
  header: string;
  question: string;
  options: { label: string; description?: string; value?: string }[];
  multiSelect: boolean;
  /**
   * Whether the game can answer it: a plain choice among options. Secrets,
   * forms, file pickers and free text belong in OpenClaw's own UI.
   */
  answerable: boolean;
}

/** `question.requested` payload and `question.list` rows: an `ask_user` prompt (1–3 questions). */
export interface QuestionRecord {
  id: string;
  sessionKey?: string;
  runId?: string;
  expiresAtMs: number;
  status: string;
  questions: AskQuestion[];
}

function readQuestion(v: unknown): AskQuestion | undefined {
  if (!isRecord(v)) return undefined;
  const questionId = str(v['questionId']);
  const question = str(v['question']);
  if (!questionId || !question) return undefined;
  const options: AskQuestion['options'] = [];
  if (Array.isArray(v['options'])) {
    for (const o of v['options']) {
      if (!isRecord(o)) continue;
      const label = str(o['label']);
      if (!label) continue;
      const opt: AskQuestion['options'][number] = { label };
      const d = str(o['description']); if (d) opt.description = d;
      const val = str(o['value']); if (val) opt.value = val;
      options.push(opt);
    }
  }
  const special = v['isSecret'] === true || v['presentation'] !== undefined || v['resource'] !== undefined || v['secretStore'] !== undefined || v['answerFormat'] !== undefined;
  return {
    questionId,
    header: str(v['header']) ?? '',
    question,
    options,
    multiSelect: v['multiSelect'] === true,
    answerable: !special && options.length >= 2,
  };
}

export function readQuestionRecord(v: unknown): QuestionRecord | undefined {
  if (!isRecord(v)) return undefined;
  const id = str(v['id']);
  if (!id || !Array.isArray(v['questions'])) return undefined;
  const questions = v['questions'].map(readQuestion).filter((q): q is AskQuestion => q !== undefined);
  if (questions.length === 0) return undefined;
  const r: QuestionRecord = { id, questions, expiresAtMs: typeof v['expiresAtMs'] === 'number' ? v['expiresAtMs'] : 0, status: str(v['status']) ?? 'pending' };
  const sessionKey = str(v['sessionKey']); if (sessionKey) r.sessionKey = sessionKey;
  const runId = str(v['runId']); if (runId) r.runId = runId;
  return r;
}

/** `question.resolved` payload. */
export function readQuestionResolved(v: unknown): { id: string; status: string } | undefined {
  if (!isRecord(v)) return undefined;
  const id = str(v['id']);
  const status = str(v['status']);
  return id && status ? { id, status } : undefined;
}

/** `question.list` result. */
export function readQuestionList(v: unknown): QuestionRecord[] | undefined {
  if (!isRecord(v) || !Array.isArray(v['questions'])) return undefined;
  return v['questions'].map(readQuestionRecord).filter((r): r is QuestionRecord => r !== undefined);
}
