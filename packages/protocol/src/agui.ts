/**
 * The subset of the AG-UI protocol (https://docs.ag-ui.com) this project uses.
 *
 * AG-UI is the wire contract between whatever runs the agents (OpenClaw, the
 * simulator, …) and the game client. Game-specific facts travel as `CUSTOM`
 * events whose `name` starts with `game:` (see ./game.ts).
 *
 * Note: the interrupt extension of RUN_FINISHED is still a draft in AG-UI.
 * Keep every use of it behind this module so a spec change stays local.
 */

export type JsonSchema = {
  type?: string;
  enum?: readonly (string | number | boolean)[];
  properties?: Record<string, JsonSchema>;
  required?: readonly string[];
  description?: string;
};

export type InterruptReason = 'tool_call' | 'input_required' | 'confirmation' | (string & {});

export interface Interrupt {
  /** Correlation key across interrupt, resume and audit. */
  id: string;
  reason: InterruptReason;
  /** Human-readable prompt; also the fallback UI. */
  message?: string;
  toolCallId?: string;
  /** JSON Schema of the expected resume payload. */
  responseSchema?: JsonSchema;
  /** ISO-8601. A stale resume produces RUN_ERROR. */
  expiresAt?: string;
  /** Free-form; this project puts its `game:*` keys here. */
  metadata?: Record<string, unknown>;
  subagentRunId?: string;
}

interface Base {
  timestamp?: number;
}

export interface RunStarted extends Base {
  type: 'RUN_STARTED';
  threadId: string;
  runId: string;
}

export type RunOutcome =
  | { type: 'success'; result?: unknown }
  | { type: 'interrupt'; interrupts: Interrupt[] };

export interface RunFinished extends Base {
  type: 'RUN_FINISHED';
  threadId: string;
  runId: string;
  outcome?: RunOutcome;
}

export interface RunError extends Base {
  type: 'RUN_ERROR';
  message: string;
  code?: string;
}

export interface StepStarted extends Base {
  type: 'STEP_STARTED';
  stepName: string;
}

export interface StepFinished extends Base {
  type: 'STEP_FINISHED';
  stepName: string;
}

export interface ToolCallStart extends Base {
  type: 'TOOL_CALL_START';
  toolCallId: string;
  toolCallName: string;
}

export interface ToolCallEnd extends Base {
  type: 'TOOL_CALL_END';
  toolCallId: string;
}

export interface CustomEvent<N extends string = string, V = unknown> extends Base {
  type: 'CUSTOM';
  name: N;
  value: V;
}

export type AguiEvent =
  | RunStarted
  | RunFinished
  | RunError
  | StepStarted
  | StepFinished
  | ToolCallStart
  | ToolCallEnd
  | CustomEvent;

export interface ResumeEntry {
  interruptId: string;
  status: 'resolved' | 'cancelled';
  payload?: unknown;
  metadata?: Record<string, unknown>;
}

/** The part of AG-UI's RunAgentInput needed to resume interrupted runs. */
export interface ResumeInput {
  threadId: string;
  runId: string;
  /** Must address EVERY open interrupt of the run: partial resumes are not supported. */
  resume: ResumeEntry[];
}
