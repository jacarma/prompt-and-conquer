import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { AguiEvent, DecisionOption, Interrupt, ModuleKind, Tile } from '@pac/protocol';
import { decisionInterrupt, gameEvent, nextSite, sizeFor } from '@pac/protocol';
import type { WorldMap } from '@pac/protocol';
import type { Design, EmblemId } from '@pac/protocol';
import type { Architect } from './architect.ts';
import { keywordArchitect } from './architect.ts';
import type { HarnessCall, PlanStep } from './harness.ts';
import type { LocalAnswer, Translator } from './translate.ts';
import { bridgeLang, tr } from './lang.ts';

/**
 * Orders: the player asks for something and a building goes up while the
 * agent works it out with them and builds it.
 *
 *   talking     the site is on the map at once and the unit goes there. The
 *               agent asks (its question tool) and ends its turn with «PLAN: …»; that
 *               starts the building, with no confirmation: if it had nothing
 *               left to ask, there is nothing to confirm.
 *   building    the unit works on the site. It is
 *               finished only when the agent ends with «BUILT: …» and
 *               there is a new commit on main. There is no percentage: the
 *               agent's work can't be measured honestly before it's done.
 *   done / discarded
 *
 * One order per session at a time. The agent's turn ends are the only
 * signals, so the protocol is in the messages it gets (see the texts below).
 */

/** `queued`: waiting for a free drone (or for its building's drone to finish); no session yet. */
export type OrderPhase = 'queued' | 'talking' | 'building' | 'done' | 'discarded';

export interface Order {
  id: string;
  /** The building it works on: its own (a new one) or an existing one it improves. */
  moduleId?: string;
  /** An improvement of an existing building: same place, name and shape. */
  improves?: boolean;
  sessionKey: string;
  text: string;
  phase: OrderPhase;
  /** From the agent's plan; the order text until then. */
  name: string;
  plan?: string;
  /** Its plan was agreed as part of a bigger order: it goes straight to building. */
  agreed?: boolean;
  /** The order it is a part of, and what the others are doing. */
  partOf?: { name: string; others: string[] };
  kind?: ModuleKind;
  tile?: Tile;
  progress: number;
  /** Last commit on main when building started, and when it was finished. */
  baseSha?: string;
  headSha?: string;
  /** The agent's «BUILT:» line. */
  summary?: string;
  changes?: Change[];
  /** How the building looks (the architect's pick, plus size from the lines changed). */
  design?: Design;
  /** The agent's own task list. */
  steps?: PlanStep[];
  /** The commit the port couldn't run, once asked about it; and what it said. */
  portFailure?: string;
  portLog?: string;
  /** The arch's piece it didn't pass, if that is why. */
  portPiece?: string;
  /** The last message sent to the agent, to send again if it didn't arrive. */
  lastMessage?: { text: string; fresh?: boolean };
  /** The bridge decision open for this order, if any. Kept to raise it again after a restart. */
  decision?: Interrupt;
  decisions: number;
}

export interface Repo {
  /** Where the agent pushes, as it sees it: a path or a URL (branch main). */
  url: string;
  /** Latest commit on main, or undefined if there is none or the repo can't say. */
  head: () => Promise<string | undefined>;
  /** Commits on main after `since` (all recent ones without it), newest first. */
  /** Commits on main after `since`; only `author`'s (a drone's name), if given. */
  changes?: (since: string | undefined, author?: string) => Promise<Change[]>;
  /** Where a person can see the changes from `base` to `head`. */
  webUrl?: (base: string | undefined, head: string) => string | undefined;
}

/** A commit: short id, first line, and lines added plus removed (for the building's size). */
export interface Change { id: string; message: string; lines?: number }

export interface OrdersOptions {
  translator: Translator;
  /** Picks how buildings look. Keywords if not given. */
  architect?: Architect;
  /** JSON file to keep orders across restarts. */
  file?: string;
  repo?: Repo;
  /** How the agent calls the player in its messages. */
  player?: string;
  /** Where steps that come later go (the architect's answer, which never holds a building up). */
  later?: (s: Step) => void;
  /** The drones that may work at once (their units); orders beyond them wait in the queue. */
  units?: () => readonly string[];
  /**
   * The name a unit's commits are signed with. With several drones on one
   * repo, a building is built only when its own drone has pushed something.
   */
  authorOf?: (unit: string) => string | undefined;
  /**
   * The world's map, to put each new building on free flat land nearest the
   * camp (see nextSite). Without it, a fixed list of sites (tests).
   */
  map?: WorldMap;
  /** For tests. */
  newId?: () => string;
}

/** A turn of the agent ended: what it said last, or why it stopped. */
export interface TurnEnd {
  unit: string;
  state: 'final' | 'error' | 'aborted';
  text?: string;
  error?: string;
}

export interface Step {
  events: AguiEvent[];
  calls: HarnessCall[];
}

/** Building sites without a map (tests): in the base clearing (radius 5), away from the camp. */
const SITES: readonly Tile[] = [
  { x: -2, z: -2 }, { x: 2, z: -2 }, { x: 0, z: -3 }, { x: -3, z: 0 }, { x: 3, z: 0 }, { x: -3, z: -3 },
  { x: 3, z: -3 }, { x: -3, z: 3 }, { x: 2, z: 3 }, { x: -1, z: -4 }, { x: 1, z: -4 }, { x: 4, z: -1 }, { x: -4, z: -1 },
];

const KINDS: [ModuleKind, RegExp][] = [
  ['payments', /pago|pagar|cobr|stripe|paypal|factura|suscrip|checkout|precio/],
  // «usuario» alone says nothing: almost every description has one.
  ['auth', /login|autentic|iniciar sesi|inicio de sesi|contraseñ|registro de usuari|registrarse|oauth|permisos de usuari|roles de usuari/],
  ['data', /base de datos|sql|sqlite|postgres|almacenar datos|exportar datos|csv|informe/],
  // No \b next to Spanish words: in JS regexes «ó» is not a word character («notificación» ends «ci|ón»).
  ['infra', /deploy|desplieg|docker|servidor|infra|ci\/cd|pipeline|backup|dominio|hosting|monitoriz/],
  ['api', /(^|[^a-záéíóúñ])api([^a-záéíóúñ]|$)|endpoint|backend|webhook|integraci|(^|\s)bot(\s|$)|script|cron|tarea programada/],
  ['web', /web|p[aá]gina|landing|html|interfaz|pantalla|app|formulario|men[uú]|dise[ñn]o|componente|animaci|scroll|bot[oó]n/],
];

/** Best effort: what the order looks like, for the building's shape. The player's words first, then the plan. */
export function classify(...texts: string[]): ModuleKind {
  for (const text of texts) {
    const t = text.toLowerCase();
    for (const [kind, re] of KINDS) if (re.test(t)) return kind;
  }
  return 'web';
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** «PLAN: name» and the lines under it. */
/** A part of a plan: a new building, or work on an existing one (its id). */
export interface PlanPart { target: 'new' | string; name: string; text: string }

/**
 * «PLAN: name» and the lines under it; with «PARTES:», each part on a
 * building of its own: «- [nuevo] Name: what» or «- [obra-…] Name: what».
 */
export function readPlan(text: string): { name: string; plan: string; parts: PlanPart[] } | undefined {
  const m = /^[\s*_#>-]*PLAN[*_]*\s*:[*_]*\s*(.*)$/im.exec(text);
  if (!m) return undefined;
  const name = clip(m[1]!.replace(/[*_`]/g, '').trim() || tr('Unnamed'), 40);
  let plan = text.slice(m.index + m[0].length).trim();
  const parts: PlanPart[] = [];
  const p = /^[\s*_#>-]*(?:PARTES|PARTS)[*_]*\s*:[*_]*\s*$/im.exec(plan);
  if (p) {
    for (const line of plan.slice(p.index + p[0].length).split('\n')) {
      const x = /^\s*[-*\d.)]+\s*\*{0,2}\[(nuevo|nueva|new|obra-[\w-]+)\]\*{0,2}\s*([^:]+?)\s*:\s*(.+)$/i.exec(line);
      if (x) parts.push({ target: /^obra-/i.test(x[1]!) ? x[1]! : 'new', name: clip(x[2]!.replace(/[*_`]/g, '').trim(), 40), text: x[3]!.trim() });
    }
    plan = plan.slice(0, p.index).trim();
  }
  return { name, plan, parts };
}

/** «BUILT: summary» (or «CONSTRUIDO:», what agents were told before English came first). */
export function readBuilt(text: string): string | undefined {
  const m = /^[\s*_#>-]*(?:CONSTRUIDO|BUILT)[*_]*\s*:[*_]*\s*(.*)$/im.exec(text);
  return m ? m[1]!.replace(/[*_`]/g, '').trim() || tr('Done.') : undefined;
}

export class Orders {
  private orders: Order[] = [];
  private t: Translator;
  private file: string | undefined;
  private repo: Repo | undefined;
  private newId: () => string;
  private architect: Architect;
  private player: string;
  private later: (s: Step) => void;
  private units: () => readonly string[];
  private authorOf: (unit: string) => string | undefined;
  private map: WorldMap | undefined;
  /** The architect's answers still on the way, for tests. */
  designing: Promise<unknown> = Promise.resolve();

  constructor(opts: OrdersOptions) {
    this.t = opts.translator;
    this.later = opts.later ?? (() => {});
    this.units = opts.units ?? (() => []);
    this.authorOf = opts.authorOf ?? (() => undefined);
    this.player = opts.player ?? 'the player';
    this.architect = opts.architect ?? keywordArchitect;
    this.file = opts.file;
    this.repo = opts.repo;
    this.map = opts.map;
    this.newId = opts.newId ?? (() => randomUUID().slice(0, 8));
    if (this.file && existsSync(this.file)) this.orders = JSON.parse(readFileSync(this.file, 'utf8')) as Order[];
  }

  /** The order a session is on, if any. */
  active(sessionKey: string): Order | undefined {
    return this.orders.find((o) => o.sessionKey === sessionKey && o.phase !== 'done' && o.phase !== 'discarded');
  }

  all(): readonly Order[] {
    return this.orders;
  }

  /**
   * The player asks for something: a free drone takes it, or it waits in the
   * queue (for a drone, or for the one already working on that building).
   */
  order(text: string, moduleId?: string): (Step & { queued?: boolean }) | { unknown: string } {
    if (moduleId !== undefined && !this.orders.some((x) => mod(x) === moduleId && x.phase === 'done')) return { unknown: moduleId };
    const blocked = moduleId !== undefined && this.busyBuilding(moduleId);
    const free = this.freeUnit();
    if (free && !blocked && !this.queue().length) {
      const r = this.create(free, text, moduleId);
      return 'busy' in r ? none() : r;
    }
    const last = moduleId !== undefined ? this.orders.filter((x) => mod(x) === moduleId && x.phase === 'done').at(-1) : undefined;
    const o: Order = last
      ? { id: `obra-${this.newId()}`, moduleId: mod(last), improves: true, sessionKey: '', text, phase: 'queued', name: last.name, kind: last.kind!, tile: last.tile!, progress: 0, decisions: 0 }
      : { id: `obra-${this.newId()}`, sessionKey: '', text, phase: 'queued', name: clip(text, 40), kind: classify(text), tile: this.freeSite(), progress: 0, decisions: 0 };
    this.orders.push(o);
    this.save();
    return {
      queued: true,
      events: [
        gameEvent('game:notice', { message: tr('Queued: «{text}»', { text: clip(text, 80) }) }),
        ...(last ? [] : [gameEvent('game:module_planned', { moduleId: o.id, name: o.name, kind: o.kind!, tile: o.tile! })]),
        gameEvent('game:queue', { waiting: this.queue().length }),
      ],
      calls: [],
    };
  }

  /** Queued orders that can go now (a drone free, their building free), sent out in order. */
  drain(): Step {
    const out: Step = { events: [], calls: [] };
    for (const o of this.queue()) {
      if (o.moduleId !== undefined && this.busyBuilding(o.moduleId)) continue;
      const unit = this.freeUnit();
      if (!unit) break;
      const r = this.start(o, unit, true);
      out.events.push(...r.events);
      out.calls.push(...r.calls);
    }
    if (out.events.length) out.events.push(gameEvent('game:queue', { waiting: this.queue().length }));
    return out;
  }

  /** The buildings standing (built at least once), for the agent to know what exists. */
  buildings(): { id: string; name: string }[] {
    const out = new Map<string, string>();
    for (const o of this.orders) if (o.phase === 'done') out.set(mod(o), o.name);
    return [...out].map(([id, name]) => ({ id, name }));
  }

  /** Orders waiting for a drone, oldest first. */
  queue(): Order[] {
    return this.orders.filter((o) => o.phase === 'queued');
  }

  private freeUnit(): string | undefined {
    return this.units().find((u) => !this.active(u));
  }

  /** Whether a drone is on this building now (one drone per building). */
  private busyBuilding(moduleId: string): boolean {
    return this.orders.some((x) => mod(x) === moduleId && (x.phase === 'talking' || x.phase === 'building'));
  }

  /** A queued order sets out with `unit`. */
  private start(o: Order, unit: string, fromQueue: boolean): Step {
    if (o.agreed) return this.startBuilding(o, unit);
    o.sessionKey = unit;
    o.phase = 'talking';
    this.save();
    const last = o.improves ? this.orders.filter((x) => mod(x) === mod(o) && x.phase === 'done').at(-1) : undefined;
    return {
      events: [
        ...(fromQueue ? [gameEvent('game:notice', { message: o.improves ? tr('The improvement of «{name}» leaves the queue', { name: o.name }) : tr('Leaves the queue: «{text}»', { text: clip(o.text, 80) }) })] : []),
        ...this.t.goTo(unit, o.tile, o.improves ? tr('Thinking about the improvement') : tr('Thinking about the order')),
      ],
      calls: [this.say(o, o.improves && last ? improveMessage(this.player, o.name, last, o.text, this.repo?.url, this.buildings()) : talkMessage(this.player, o.text, this.repo?.url, this.buildings()), true)],
    };
  }

  /** A part agreed with the rest of its order: its drone goes and builds it, no talking first. */
  private startBuilding(o: Order, unit: string): Step {
    o.sessionKey = unit;
    o.phase = 'building';
    o.progress = 0;
    if (!o.improves) this.designLater(o);
    // Where main is now: its drone's commits from here on are its work.
    void this.repo?.head().then((sha) => { if (sha && !o.baseSha) { o.baseSha = sha; this.save(); } });
    this.save();
    return {
      events: [
        gameEvent('game:notice', { message: o.improves ? tr('The improvement of «{name}» begins', { name: o.name }) : tr('Construction begins: «{name}»', { name: o.name }) }),
        ...(o.improves ? [] : [gameEvent('game:module_progress', { moduleId: o.id, progress: 0 })]),
        gameEvent('game:module_report', { moduleId: mod(o), plan: o.plan ?? o.text, ...(o.improves ? { steps: [] } : {}) }),
        ...this.t.goTo(unit, o.tile, tr('Building {name}', { name: o.name })),
      ],
      calls: [this.say(o, partMessage(o, this.repo?.url), true)],
    };
  }

  /** A new building, or an improvement of `moduleId`, for this drone now. */
  create(sessionKey: string, text: string, moduleId?: string): Step | { busy: Order } | { unknown: string } {
    const busy = this.active(sessionKey);
    if (busy) return { busy };
    if (moduleId !== undefined) return this.improve(sessionKey, text, moduleId);
    const o: Order = { id: `obra-${this.newId()}`, sessionKey, text, phase: 'talking', name: clip(text, 40), kind: classify(text), tile: this.freeSite(), progress: 0, decisions: 0 };
    this.orders.push(o);
    this.save();
    return {
      events: [
        gameEvent('game:notice', { message: tr('Order: «{text}»', { text: clip(text, 80) }) }),
        gameEvent('game:module_planned', { moduleId: o.id, name: o.name, kind: o.kind!, tile: o.tile! }),
        ...this.t.goTo(sessionKey, o.tile, tr('Thinking about the order')),
      ],
      calls: [this.say(o, talkMessage(this.player, text, this.repo?.url, this.buildings()), true)],
    };
  }

  /** An improvement: the unit goes back to a finished building and works on it. */
  private improve(sessionKey: string, text: string, moduleId: string): Step | { unknown: string } {
    const built = this.orders.filter((x) => mod(x) === moduleId && x.phase === 'done');
    const last = built.at(-1);
    if (!last || !last.tile || !last.kind) return { unknown: moduleId };
    const o: Order = {
      id: `obra-${this.newId()}`, moduleId, improves: true, sessionKey, text, phase: 'talking',
      name: last.name, kind: last.kind, tile: last.tile, progress: 0, decisions: 0,
    };
    this.orders.push(o);
    this.save();
    return {
      events: [
        gameEvent('game:notice', { message: tr('Improvement of «{name}»: «{text}»', { name: o.name, text: clip(text, 80) }) }),
        ...this.t.goTo(sessionKey, o.tile, tr('Thinking about the improvement')),
      ],
      calls: [this.say(o, improveMessage(this.player, o.name, last, text, this.repo?.url, this.buildings()), true)],
    };
  }

  /** A turn ending is where orders move on. */
  async turnEnded(e: TurnEnd): Promise<Step> {
    const o = this.active(e.unit);
    // One decision at a time: a second turn end (or a duplicate event) waits for the answer.
    if (!o || o.decision) return none();
    const text = e.state === 'final' ? (e.text ?? '') : tr('It stopped: {why}', { why: e.error ?? (e.state === 'aborted' ? tr('cancelled') : 'error') });
    if (o.phase === 'talking') {
      const read = e.state === 'final' ? readPlan(text) : undefined;
      const plan = read && { ...read, parts: this.resolveParts(o, read.parts) };
      if (plan) {
        // Several buildings (new ones, existing ones): each part on its own, with its own drone.
        if (plan.parts.length > 1 || (plan.parts.length === 1 && plan.parts[0]!.target !== 'new' && plan.parts[0]!.target !== mod(o))) {
          return this.split(o, plan);
        }
        // An improvement keeps the building's name.
        if (!o.improves) o.name = plan.name;
        o.plan = plan.plan;
        return this.build(o);
      }
      return this.decide(o, clip(text || tr('The agent finished without proposing a plan.'), 300), undefined, [
        { id: 'reply', label: tr('Reply'), input: tr('Your answer') },
        { id: 'plan', label: tr('Ask it for a plan') },
        { id: 'discard', label: tr('Discard') },
      ], 'reply');
    }
    // building
    const built = e.state === 'final' ? readBuilt(text) : undefined;
    if (built !== undefined) return this.finish(o, built);
    return this.decide(o, clip(text || tr('The agent ended its turn without saying it is built.'), 300), undefined, [
      { id: 'reply', label: tr('Reply'), input: tr('Your answer') },
      { id: 'continue', label: tr('Let it go on') },
      { id: 'discard', label: o.improves ? tr('Abandon the improvement') : tr('Abandon the building') },
    ], 'continue');
  }

  /**
   * The agent updated its step list. Honest progress: steps done out of the
   * total (the tower grows with it; no number is shown), and the step it is on.
   */
  steps(sessionKey: string, all: PlanStep[]): Step {
    const o = this.active(sessionKey);
    const steps = all.filter((x) => x.step.trim()).slice(0, 50).map((x) => ({ step: clip(x.step.trim(), 120), status: x.status }));
    if (!o || o.phase !== 'building' || !steps.length) return none();
    o.steps = steps;
    const done = steps.filter((x) => x.status === 'completed').length;
    // Never 100 before it is finished: that takes «CONSTRUIDO» and a commit.
    o.progress = Math.min(95, Math.round((done / steps.length) * 100));
    this.save();
    const current = steps.findIndex((x) => x.status === 'in_progress');
    const n = current >= 0 ? current : Math.min(done, steps.length - 1);
    return {
      events: [
        gameEvent('game:module_report', { moduleId: mod(o), steps }),
        // A finished building being improved keeps its finished look.
        ...(o.improves ? [] : [gameEvent('game:module_progress', { moduleId: o.id, progress: o.progress })]),
        ...this.t.setTask(sessionKey, tr('Step {n}/{total} · {step}', { n: n + 1, total: steps.length, step: clip(steps[n]!.step, 60) })),
      ],
      calls: [],
    };
  }

  /**
   * A message to the agent didn't arrive (`error`), or the agent isn't on
   * the order any more (after a restart): the player decides whether to try again.
   */
  undelivered(unit: string, error?: string): Step {
    const o = this.active(unit);
    if (!o || o.decision) return none();
    const question = error ? tr('The message didn\'t reach the agent ({error}).', { error: clip(error, 120) }) : tr('The agent isn\'t working on «{name}». Shall I write to it again?', { name: o.name });
    return this.decide(o, question, undefined, [
      { id: 'retry', label: tr('Retry') },
      { id: 'discard', label: tr('Discard') },
    ], 'retry');
  }

  /** The player answered one of the orders' decisions. */
  /**
   * The port couldn't build or start `sha`. If a finished building left that
   * version, it isn't really standing: the player decides whether its agent fixes it.
   */
  portFailed(sha: string, error: string, log: readonly string[] = [], piece?: string): Step {
    const o = this.orders.filter((x) => x.phase === 'done' && x.headSha === sha).at(-1);
    if (!o || o.decision || o.portFailure === sha) return none();
    o.portFailure = sha;
    o.portLog = [error, ...log.slice(-12)].join('\n');
    if (piece) o.portPiece = piece;
    else delete o.portPiece;
    const question = piece
      ? tr('«{name}» didn\'t pass the port\'s arch: «{piece}» failed.', { name: o.name, piece })
      : tr('«{name}» doesn\'t start in the port: {error}', { name: o.name, error: clip(error, 160) });
    return this.decide(o, question, undefined, [
      { id: 'fix', label: tr('Have it fixed') },
      { id: 'ignore', label: tr('Leave it') },
    ], 'fix');
  }

  async answer(a: LocalAnswer): Promise<Step> {
    const o = this.orders.find((x) => x.decision?.id === a.interruptId);
    if (!o) return none();
    delete o.decision;
    if (o.phase === 'done') {
      // A finished building's decision (it doesn't start in the port): fixing it is an improvement.
      this.save();
      if (a.choice !== 'fix') return none();
      const r = this.units().length
        ? this.order(fixText(o), mod(o))
        : this.create(o.sessionKey, fixText(o), mod(o));
      if ('busy' in r) return { events: [gameEvent('game:notice', { message: tr('The agent is on «{busy}»: ask it to fix «{name}» later, with «Improve».', { busy: r.busy.name, name: o.name }) })], calls: [] };
      if ('unknown' in r) return none();
      return r;
    }
    const choice = a.choice ?? (o.phase === 'building' ? 'continue' : 'discard');
    switch (choice) {
      case 'retry': {
        // Without the last message (orders from before it was kept), the one that starts its phase:
        // a bare «go on» to an agent with no context sets it off on its own.
        const last = this.orders.filter((x) => mod(x) === mod(o) && x.phase === 'done').at(-1);
        const m = o.lastMessage
          ?? (o.phase === 'building' ? { text: buildMessage(o.name, this.repo?.url) }
            : { text: o.improves && last ? improveMessage(this.player, o.name, last, o.text, this.repo?.url, this.buildings()) : talkMessage(this.player, o.text, this.repo?.url, this.buildings()), fresh: true });
        this.save();
        return { events: this.t.goTo(o.sessionKey, o.tile, o.phase === 'building' ? tr('Building {name}', { name: o.name }) : tr('Thinking about the order')), calls: [this.say(o, m.text, m.fresh)] };
      }
      case 'reply':
        return this.send(o, a.text ?? 'Go on.', o.phase === 'building' ? tr('Building {name}', { name: o.name }) : tr('Thinking about the order'));
      case 'plan':
        return this.send(o, 'With what you know, propose the plan now: end your turn with PLAN: and the name, and under it what it includes.', tr('Thinking about the plan'));
      case 'continue':
        return this.send(o, 'Go on with the build. When it is pushed to main, end with BUILT:.', tr('Building {name}', { name: o.name }));
      default:
        o.phase = 'discarded';
        this.save();
        return {
          // The agent may still be at it: stop it.
          calls: [{ type: 'abort', unit: o.sessionKey }],
          events: [
            // A discarded improvement leaves the building as it was.
            ...(o.improves ? [] : [gameEvent('game:module_removed', { moduleId: o.id })]),
            gameEvent('game:notice', { message: o.improves ? tr('Improvement discarded: «{name}»', { name: o.name }) : tr('Order discarded: «{name}»', { name: o.name }) }),
            ...this.t.setTask(o.sessionKey, undefined),
            ...this.t.goTo(o.sessionKey, undefined, tr('At the camp')),
          ],
        };
    }
  }

  private async build(o: Order): Promise<Step> {
    o.phase = 'building';
    if (!o.improves) o.kind = classify(o.text, o.name, o.plan ?? '');
    o.tile ??= this.freeSite();
    this.designLater(o);
    o.progress = 0;
    const sha = await this.repo?.head();
    if (sha) o.baseSha = sha;
    this.save();
    return {
      events: [
        gameEvent('game:notice', { message: o.improves ? tr('The improvement of «{name}» begins', { name: o.name }) : tr('Construction begins: «{name}»', { name: o.name }) }),
        ...(o.improves ? [] : [
          gameEvent('game:module_planned', { moduleId: o.id, name: o.name, kind: o.kind!, tile: o.tile }),
          gameEvent('game:module_progress', { moduleId: o.id, progress: 0 }),
        ]),
        // A new plan replaces the old one in the card; the summary waits for the end.
        ...(o.plan ? [gameEvent('game:module_report', { moduleId: mod(o), plan: o.plan, ...(o.improves ? { steps: [] } : {}) })] : []),
        ...this.t.goTo(o.sessionKey, o.tile, tr('Building {name}', { name: o.name })),
      ],
      calls: [this.say(o, o.partOf ? `${buildMessage(o.name, this.repo?.url)}\n\n${partContext(o)}` : buildMessage(o.name, this.repo?.url))],
    };
  }

  /**
   * A part in brackets with an id means an existing building, even when the
   * agent got the id wrong: an unknown id goes to the building of that name,
   * or else to the one being improved (in a new order there is none: it's new).
   * Parts that land on the same building become one, so it gets one drone.
   */
  private resolveParts(o: Order, parts: PlanPart[]): PlanPart[] {
    const buildings = this.buildings();
    const norm = (s: string) => s.trim().toLowerCase();
    const resolved = parts.map((p): PlanPart => {
      if (p.target === 'new' || p.target === mod(o) || buildings.some((b) => b.id === p.target)) return p;
      const named = buildings.find((b) => norm(b.name) === norm(p.name));
      return { ...p, target: named?.id ?? (o.improves ? mod(o) : 'new') };
    });
    const out: PlanPart[] = [];
    for (const p of resolved) {
      const same = p.target !== 'new' ? out.find((q) => q.target === p.target) : undefined;
      if (same) same.text = `${same.text}; ${p.text}`;
      else out.push({ ...p });
    }
    return out;
  }

  /**
   * An order agreed as several parts: the first one that fits it (a new
   * building, or the building it already improves) stays with its drone; the
   * rest become orders of their own, agreed already, for free drones or the queue.
   */
  private async split(o: Order, plan: { name: string; plan: string; parts: PlanPart[] }): Promise<Step> {
    const built = (id: string) => this.orders.filter((x) => mod(x) === id && x.phase === 'done').at(-1);
    const parts = plan.parts;
    const mineIndex = parts.findIndex((p) => (o.improves ? p.target === mod(o) : p.target === 'new'));
    const names = parts.map((p) => p.name);
    const others = (i: number) => names.filter((_, j) => j !== i);
    const events: AguiEvent[] = [];
    let mine: Step = none();
    parts.forEach((p, i) => {
      if (i === mineIndex) return;
      const last = p.target !== 'new' ? built(p.target) : undefined;
      const child: Order = last
        ? { id: `obra-${this.newId()}`, moduleId: mod(last), improves: true, sessionKey: '', text: p.text, phase: 'queued', name: last.name, kind: last.kind!, tile: last.tile!, progress: 0, decisions: 0, plan: p.text, agreed: true, partOf: { name: plan.name, others: others(i) } }
        : { id: `obra-${this.newId()}`, sessionKey: '', text: p.text, phase: 'queued', name: p.name, kind: classify(p.text, p.name), tile: this.freeSite(), progress: 0, decisions: 0, plan: p.text, agreed: true, partOf: { name: plan.name, others: others(i) } };
      this.orders.push(child);
      if (!last) events.push(gameEvent('game:module_planned', { moduleId: child.id, name: child.name, kind: child.kind!, tile: child.tile! }));
    });
    const fresh = parts.filter((p) => p.target === 'new').length;
    events.unshift(gameEvent('game:notice', { message: tr('«{name}»: {n} jobs ({fresh} new, {old} improvements), each with its drone.', { name: plan.name, n: parts.length, fresh, old: parts.length - fresh }) }));
    if (mineIndex >= 0) {
      const p = parts[mineIndex]!;
      if (!o.improves) o.name = p.name;
      o.plan = p.text;
      o.partOf = { name: plan.name, others: others(mineIndex) };
      mine = await this.build(o);
    } else {
      // Nothing here for its own site: it goes, and its drone takes a part.
      o.phase = 'discarded';
      this.save();
      events.push(...(o.improves ? [] : [gameEvent('game:module_removed', { moduleId: o.id })]), ...this.t.setTask(o.sessionKey, undefined), ...this.t.goTo(o.sessionKey, undefined, tr('At the camp')));
    }
    this.save();
    return { events: [...events, ...mine.events, gameEvent('game:queue', { waiting: this.queue().length })], calls: mine.calls };
  }

  /** Building started: its looks come when the architect answers, as scaffolding until then. */
  private designLater(o: Order): void {
    this.designing = this.design(o).then((events) => this.later({ events, calls: [] }), () => undefined);
  }

  private async finish(o: Order, summary: string): Promise<Step> {
    if (this.repo) {
      const head = await this.repo.head();
      // With several drones, someone else's commit doesn't build this: its drone's own must be there.
      const author = this.authorOf(o.sessionKey);
      const mine = author && this.repo.changes ? (await this.repo.changes(o.baseSha, author)).length > 0 : true;
      if (!head || head === o.baseSha || !mine) {
        return {
          events: [gameEvent('game:notice', { message: tr('It says «{name}» is built, but there\'s nothing new in the repo: I\'m asking it to push it.', { name: o.name }) })],
          calls: [this.say(o, `You say it is built, but main in ${this.repo.url} has no new commits since you started. Push to main and end again with BUILT:.`)],
        };
      }
    }
    o.phase = 'done';
    o.progress = 100;
    o.summary = summary;
    const head = await this.repo?.head();
    if (head) o.headSha = head;
    this.save();
    return {
      events: [
        gameEvent('game:module_completed', { moduleId: mod(o) }),
        ...(await this.report(o)),
        ...this.resize(o),
        gameEvent('game:notice', { message: (o.improves ? tr('«{name}» improved: {summary}', { name: o.name, summary: clip(summary, 200) }) : tr('«{name}» built: {summary}', { name: o.name, summary: clip(summary, 200) })) }),
        ...this.t.setTask(o.sessionKey, undefined),
        ...this.t.goTo(o.sessionKey, undefined, tr('At the camp')),
      ],
      calls: [],
    };
  }

  private decide(o: Order, question: string, risk: string | undefined, options: DecisionOption[], recommended: string): Step {
    o.decisions += 1;
    const spec: Parameters<typeof decisionInterrupt>[0] = { id: `${o.id}/${o.decisions}`, question, kind: 'build', options, recommended };
    if (risk) spec.risk = risk;
    spec.moduleId = mod(o);
    o.decision = decisionInterrupt(spec);
    this.save();
    return { events: this.t.ask(o.sessionKey, o.decision), calls: [] };
  }

  /** The report of a finished order: what was agreed, what the agent says, and the commits. */
  private async report(o: Order): Promise<AguiEvent[]> {
    if (!o.changes && this.repo?.changes) {
      const author = this.authorOf(o.sessionKey);
      o.changes = (await (author ? this.repo.changes(o.baseSha, author) : this.repo.changes(o.baseSha))).slice(0, 20);
      this.save();
    }
    const r: Parameters<typeof gameEvent<'game:module_report'>>[1] = { moduleId: mod(o) };
    if (o.plan) r.plan = o.plan;
    if (o.summary) r.summary = o.summary;
    // Every change the building has had, newest first: this order's, then the ones before.
    const before = this.orders.filter((x) => x !== o && mod(x) === mod(o) && x.phase === 'done' && this.orders.indexOf(x) < this.orders.indexOf(o));
    const all = [o, ...before.reverse()].flatMap((x) => x.changes ?? []);
    if (all.length) r.changes = all.slice(0, 30).map((c) => ({ id: c.id, message: c.message }));
    const url = o.headSha ? this.repo?.webUrl?.(o.baseSha, o.headSha) : undefined;
    if (url) r.url = url;
    return [gameEvent('game:module_report', r)];
  }

  /** Finished orders whose report never reached the map (built before reports existed). */
  async backfill(): Promise<AguiEvent[]> {
    const out: AguiEvent[] = [];
    // Buildings finished before they had looks: design them now (the last order of each building decides).
    const lastDone = new Map<string, Order>();
    for (const o of this.orders) if (o.phase === 'done') lastDone.set(mod(o), o);
    for (const o of lastDone.values()) {
      if (this.designOf(mod(o))) continue;
      // Line counts came later: ask the repo again for the building's commits.
      const stale = this.orders.filter((x) => mod(x) === mod(o) && x.changes?.some((c) => c.lines === undefined));
      if (stale.length && this.repo?.changes) {
        const fresh = new Map((await this.repo.changes(undefined)).map((c) => [c.id, c.lines]));
        for (const x of stale) x.changes = x.changes!.map((c) => ({ ...c, ...(fresh.get(c.id) !== undefined ? { lines: fresh.get(c.id)! } : {}) }));
      }
      out.push(...(await this.design(o)), ...this.resize(o));
    }
    for (const o of this.orders) {
      if (o.phase !== 'done' || o.changes) continue;
      if (!o.headSha) {
        const head = await this.repo?.head();
        if (head) o.headSha = head;
      }
      out.push(...(await this.report(o)));
    }
    return out;
  }

  /** Emblems on the other buildings of the map, and how many times each. */
  private emblemsInUse(except: string): Partial<Record<EmblemId, number>> {
    const out: Partial<Record<EmblemId, number>> = {};
    const modules = new Set(this.orders.filter((x) => x.phase !== 'discarded').map(mod));
    for (const m of modules) {
      const e = m === except ? undefined : this.designOf(m)?.emblem;
      if (e && e !== 'none') out[e] = (out[e] ?? 0) + 1;
    }
    return out;
  }

  /** The building's current design: on the latest order of that building that has one. */
  private designOf(moduleId: string): Design | undefined {
    return this.orders.filter((x) => mod(x) === moduleId && x.design).at(-1)?.design;
  }

  /**
   * Asks the architect how the building looks. An improvement keeps the
   * building's body (it's the same building) and reads its first order too;
   * it may add the emblem or the clock the building didn't have.
   */
  private async design(o: Order): Promise<AguiEvent[]> {
    const before = this.designOf(mod(o));
    const first = this.orders.find((x) => mod(x) === mod(o));
    const brief = {
      text: o.improves && first && first !== o ? `${first.text}\nMejora: ${o.text}` : o.text,
      name: o.name,
      ...(o.plan ? { plan: o.plan } : {}),
      ...(o.kind ? { kind: o.kind } : {}),
      inUse: this.emblemsInUse(mod(o)),
    };
    const looks = await this.architect.design(brief);
    const d: Design = before
      ? { ...before, emblem: before.emblem !== 'none' ? before.emblem : looks.emblem, facade: before.facade !== 'none' ? before.facade : looks.facade }
      : { ...looks, size: 1 };
    o.design = d;
    this.save();
    return [gameEvent('game:module_report', { moduleId: mod(o), design: d })];
  }

  /** Size from every line changed in the building, improvements included: it grows as work goes in. */
  private resize(o: Order): AguiEvent[] {
    const d = o.design ?? this.designOf(mod(o));
    if (!d) return [];
    const lines = this.orders.filter((x) => mod(x) === mod(o)).flatMap((x) => x.changes ?? []).reduce((n, c) => n + (c.lines ?? 0), 0);
    const size = sizeFor(lines);
    if (size === d.size) return [];
    o.design = { ...d, size };
    this.save();
    return [gameEvent('game:module_report', { moduleId: mod(o), design: o.design })];
  }

  /** After a restart: raise the open decisions again, and put the units back at their sites. */
  reopen(): AguiEvent[] {
    const out: AguiEvent[] = [];
    for (const o of this.orders) {
      // Queued ones have no drone yet: they wait on the ship.
      if (o.phase === 'discarded' || o.phase === 'queued') continue;
      // A finished building may have a question of its own (it doesn't run in the port).
      if (o.phase !== 'done' && o.tile) out.push(...this.t.goTo(o.sessionKey, o.tile, o.phase === 'building' ? tr('Building {name}', { name: o.name }) : tr('Thinking about the order')));
      if (o.decision) out.push(...this.t.ask(o.sessionKey, o.decision));
    }
    out.push(gameEvent('game:queue', { waiting: this.queue().length }));
    return out;
  }

  private send(o: Order, message: string, activity: string): Step {
    this.save();
    return { events: this.t.goTo(o.sessionKey, o.tile, activity), calls: [this.say(o, message)] };
  }

  /** A message to the order's agent; `fresh` starts a new conversation (each order has its own). */
  private say(o: Order, spoken: string, fresh = false): HarnessCall {
    // Every message says the player's language: the agent writes what the player reads in it, the markers as they are.
    // A retry resends the last message, line included: never twice.
    const line = languageLine();
    const text = spoken.endsWith(line) ? spoken : `${spoken}\n\n${line}`;
    o.lastMessage = { text, ...(fresh ? { fresh: true } : {}) };
    return { type: 'send', unit: o.sessionKey, text, ...(fresh ? { fresh: true } : {}) };
  }

  private freeSite(): Tile {
    const used = this.orders.filter((o) => o.tile && o.phase !== 'discarded').map((o) => o.tile!);
    const site = this.map ? nextSite(this.map, used) : undefined;
    if (site) return site;
    const free = SITES.find((s) => !used.some((u) => u.x === s.x && u.z === s.z));
    if (free) return free;
    // Past the clearing: a spiral outwards, best effort.
    for (let r = 6; ; r++) for (let x = -r; x <= r; x += 2) {
      const s = { x, z: -r };
      if (!used.some((u) => u.x === s.x && u.z === s.z)) return s;
    }
  }

  private save(): void {
    if (!this.file) return;
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.orders, null, 1));
    renameSync(`${this.file}.tmp`, this.file);
  }
}

const none = (): Step => ({ events: [], calls: [] });

/** The building an order works on. */
const mod = (o: Order): string => o.moduleId ?? o.id;

/** The player's language, for the agent: what the player reads goes in it; the markers stay in English. */
function languageLine(): string {
  const language = bridgeLang() === 'es' ? 'Spanish' : 'English';
  return `(The player reads ${language}: write your questions and their options, the plan, the steps and the summary in ${language}. The PLAN:, PARTS: and BUILT: markers stay in English, exactly as written.)`;
}

/** The order to fix a building whose last version doesn't start in the port. */
const fixText = (o: Order) => o.portPiece
  ? [
    `Fix «${o.name}»: its latest version didn't pass «${o.portPiece}» at the port's arch (the project's local CI: the check and test commands in .pac/world.json, run before a version is shown). What it says:`,
    o.portLog ?? '',
    '',
    'Fix the code, not the check: never remove, skip or weaken a check or a test to make it pass. If you think the check itself is wrong, ask (a Build decision).',
  ].join('\n')
  : `Fix «${o.name}»: its latest version doesn't start in the port (the project's preview). What it says:\n${o.portLog ?? ''}`;

function improveMessage(player: string, name: string, last: Order, text: string, repo: string | undefined, buildings: { id: string; name: string }[] = []): string {
  return [
    `[Prompt & Conquer] Improvement to «${name}» [${mod(last)}], which is already built${repo ? ` in ${repo} (branch main)` : ''}.`,
    last.plan ? `What was agreed then:\n${last.plan}` : '',
    last.summary ? `What was said when it was finished: ${last.summary}` : '',
    '',
    `${cap(player)} wants: «${text}»`,
    '',
    'Look at how it is now, and ask what you need with your question tool (in rounds of 1 to 3 questions, short options, the recommended one first). Don\'t change anything yet.',
    'When you have nothing left to ask, end your turn with a «PLAN:» line with a short name for the improvement and, under it, 3 to 5 lines with what you will change. I\'ll give you the go-ahead right away.',
    PARTS_HELP.replace('3. ', ''),
    `   What changes in «${name}» goes on a [${mod(last)}] line.`,
    ...(buildings.length ? [`Buildings that already exist: ${buildings.map((b) => `«${b.name}» [${b.id}]`).join(', ')}.`] : []),
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
}

function talkMessage(player: string, text: string, repo: string | undefined, buildings: { id: string; name: string }[] = []): string {
  return [
    `[Prompt & Conquer] New order from ${player}: «${text}»`,
    '',
    repo ? `The project's repo: ${repo} (branch main).` : '',
    'Before writing code, agree on what gets built:',
    '1. Ask what you need with your question tool, in rounds of 1 to 3 questions, with 2 to 4 short options and the recommended one first. You can look at the repo, but don\'t change it yet.',
    '2. When you have nothing left to ask, end your turn with a line starting with «PLAN:» followed by a short name (2 to 4 words) and, under it, 3 to 5 lines with what it includes. I\'ll give you the go-ahead right away.',
    PARTS_HELP,
    buildings.length ? `Buildings that already exist: ${buildings.map((b) => `«${b.name}» [${b.id}]`).join(', ')}.` : '',
  ].filter((l, i) => l !== '' || i === 1).join('\n');
}

/** How to split a plan into parts, each on its own building and with its own agent, at the same time. */
const PARTS_HELP = [
  '3. Under the plan, always, a «PARTS:» section with the works it splits into, one line per work:',
  '   - [new] Short name: what it includes (a new building)',
  '   - [obra-…] Building name: what changes in it (one that already exists, with its id from the list below)',
  '   How to split: one part per component or module the order asks for (for example «a canvas» and «a toolbar» are two), and one part per existing building that has to be touched. Several small works are better than a big one. Only if it really is a single thing, a single line.',
  '   Each part will be built by a different agent, at the same time, in its own clone: each should touch its own files, and say how they connect to each other (events, functions, file names).',
].join('\n');

/** What a part's drone needs to know: its part, and what the other drones are doing meanwhile. */
function partContext(o: Order): string {
  return [
    `It is a part of «${o.partOf!.name}».`,
    o.partOf!.others.length ? `Meanwhile, other agents are doing: ${o.partOf!.others.map((n) => `«${n}»`).join(', ')}. Don't touch theirs; if you need something of theirs, do \`git pull --rebase origin main\` later.` : '',
  ].filter(Boolean).join(' ');
}

/** A part agreed with the rest of its order: straight to building. */
function partMessage(o: Order, repo: string | undefined): string {
  return [
    `[Prompt & Conquer] ${o.improves ? `Improvement to «${o.name}»` : `New work: «${o.name}»`}, already agreed with the player.`,
    `What has to be done: ${o.plan ?? o.text}`,
    partContext(o),
    '',
    buildMessage(o.name, repo),
  ].join('\n');
}

function buildMessage(name: string, repo: string | undefined): string {
  return [
    `Go ahead with «${name}».`,
    repo ? `Build it in ${repo}: commit and push to main.` : 'Build it, with commits, and push it.',
    'Keep your progress in your task list (todo): one step per point of the plan, and mark them in_progress and completed as you go. It is what the map shows to tell how far along you are.',
    'If you get stuck or something has to be decided, ask with your question tool.',
    'When it is built and pushed, end your turn with a line starting with «BUILT:» and, in one sentence, what is there and how to try it.',
  ].join('\n');
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
