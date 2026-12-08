import type { DecisionKind } from '@pac/protocol';

/**
 * What the bridge needs from an agent harness (OpenCode today), in its own
 * terms: the translator and the orders only ever see these.
 *
 * A *unit* is an agent on the map (one drone). The harness maps it to its own
 * sessions: an order starts a fresh one (`fresh`), its follow-ups go on in it.
 */

/** One step of the agent's own task list. */
export interface PlanStep {
  step: string;
  status: 'pending' | 'in_progress' | 'completed';
}

/** A question the agent asks the player: one or more, answered together. */
export interface HarnessQuestion {
  id: string;
  unit: string;
  questions: {
    /** Short label; its words say what kind of decision it is (see headerKind). */
    header: string;
    question: string;
    options: { label: string; description?: string }[];
    multiple?: boolean;
    /** The player may answer in their own words. */
    custom?: boolean;
  }[];
}

export type ApprovalReply = 'once' | 'always' | 'reject';

/** Something the agent wants to do that needs a yes. */
export interface HarnessApproval {
  id: string;
  unit: string;
  question: string;
  detail?: string;
  kind: DecisionKind;
  replies: ApprovalReply[];
}

export type HarnessEvent =
  /** The agent is working (a turn started, or goes on). */
  | { type: 'busy'; unit: string; turn: string }
  | { type: 'tool'; unit: string; turn: string; id: string; name: string; args?: Record<string, unknown>; phase: 'start' | 'end' }
  | { type: 'steps'; unit: string; steps: PlanStep[] }
  /** How many helpers (subagents) the unit's agent has working right now. */
  | { type: 'helpers'; unit: string; count: number }
  /** The turn ended: its last words, or why it stopped. */
  | { type: 'turn_end'; unit: string; turn: string; state: 'final' | 'error' | 'aborted'; text?: string; error?: string }
  | { type: 'question'; question: HarnessQuestion }
  | { type: 'approval'; approval: HarnessApproval }
  /** A question or approval answered, rejected or gone. */
  | { type: 'settled'; id: string }
  /** Everything pending right now, after (re)connecting: the rest was settled while away. */
  | { type: 'pending'; questions: HarnessQuestion[]; approvals: HarnessApproval[] };

export type HarnessCall =
  /** A message to the unit's agent. `fresh`: in a new conversation (a new order). */
  | { type: 'send'; unit: string; text: string; fresh?: boolean }
  /** Answers, one list of chosen labels (or own words) per question; `null` rejects it. */
  | { type: 'answer'; id: string; answers: string[][] | null }
  | { type: 'approve'; id: string; reply: ApprovalReply }
  /** Stop whatever the unit's agent is doing. */
  | { type: 'abort'; unit: string };

export type HarnessStatus = { state: 'connected' } | { state: 'disconnected'; reason: string };

export interface Harness {
  readonly name: string;
  start(on: { event: (e: HarnessEvent) => void; status: (s: HarnessStatus) => void }): void;
  call(c: HarnessCall): Promise<void>;
  /** Whether the unit's agent is neither working nor about to (as far as the harness knows). */
  idle(unit: string): boolean;
  /**
   * A one-off question to the same model, answered as JSON that fits
   * `schema` (no tools, no project): how the architect picks a building's looks.
   */
  choose?(prompt: string, schema: object): Promise<unknown>;
  /** The model providers it can use (the ones the game offers), with their models and whether they have a key. */
  providers?(): Promise<ProviderInfo[]>;
  /** Gives it the key for a provider. */
  setKey?(provider: string, key: string): Promise<void>;
  stop(): void;
  /** Lets go of what the harness holds for these units' folders (a world going to sleep). */
  release?(): Promise<void>;
}

export interface ProviderInfo {
  id: string;
  name: string;
  /** It has a key (or a login). */
  connected: boolean;
  /** Models that can use tools (an agent needs them), `provider/model` ids. */
  models: { id: string; name: string }[];
  /** The provider's suggested model, if it has one. */
  suggested?: string;
}
