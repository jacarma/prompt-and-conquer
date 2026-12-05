import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { AguiEvent, DecisionOption, Interrupt, ModuleKind, Tile } from '@pac/protocol';
import { decisionInterrupt, gameEvent, sizeFor } from '@pac/protocol';
import type { Design, EmblemId } from '@pac/protocol';
import type { Architect } from './architect.ts';
import { keywordArchitect } from './architect.ts';
import type { ChatEvent } from './openclaw.ts';
import type { GatewayCall, LocalAnswer, Translator } from './translate.ts';

/**
 * Orders: the player asks for something and a building goes up while the
 * agent works it out with them and builds it.
 *
 *   talking     the site is on the map at once and the unit goes there. The
 *               agent asks (ask_user) and ends its turn with «PLAN: …»; that
 *               starts the building, with no confirmation: if it had nothing
 *               left to ask, there is nothing to confirm.
 *   building    the unit works on the site. It is
 *               finished only when the agent ends with «CONSTRUIDO: …» and
 *               there is a new commit on main. There is no percentage: the
 *               agent's work can't be measured honestly before it's done.
 *   done / discarded
 *
 * One order per session at a time. The agent's turn ends are the only
 * signals, so the protocol is in the messages it gets (see the texts below).
 */

export type OrderPhase = 'talking' | 'building' | 'done' | 'discarded';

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
  kind?: ModuleKind;
  tile?: Tile;
  progress: number;
  /** Last commit on main when building started, and when it was finished. */
  baseSha?: string;
  headSha?: string;
  /** The agent's «CONSTRUIDO:» line. */
  summary?: string;
  changes?: Change[];
  /** How the building looks (the architect's pick, plus size from the lines changed). */
  design?: Design;
  /** The agent's step list (progress_card / update_plan). */
  steps?: PlanStep[];
  /** The bridge decision open for this order, if any. Kept to raise it again after a restart. */
  decision?: Interrupt;
  decisions: number;
}

export interface Repo {
  /** Clone URL inside pac-agents, e.g. http://forgejo:3000/agente/proyecto.git */
  url: string;
  /** Latest commit on main, or undefined if there is none or Forgejo can't say. */
  head: () => Promise<string | undefined>;
  /** Commits on main after `since` (all recent ones without it), newest first. */
  changes?: (since: string | undefined) => Promise<Change[]>;
  /** Where a person can see the changes from `base` to `head`. */
  webUrl?: (base: string | undefined, head: string) => string;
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
  /** For tests. */
  newId?: () => string;
}

export interface Step {
  events: AguiEvent[];
  calls: GatewayCall[];
}

type StepStatus = 'pending' | 'in_progress' | 'completed';
export interface PlanStep { step: string; status: StepStatus }

/** OpenClaw's step-list tools. */
export const PLAN_TOOLS = new Set(['progress_card', 'update_plan']);

/** The steps in a progress_card / update_plan call: `{ plan: [{ step, status }] }`. */
export function readSteps(args: unknown): PlanStep[] | undefined {
  const plan = (args as { plan?: unknown } | undefined)?.plan;
  if (!Array.isArray(plan)) return undefined;
  const steps = plan.flatMap((p: unknown): PlanStep[] => {
    const r = p as { step?: unknown; status?: unknown } | null;
    const ok = r && typeof r.step === 'string' && r.step.trim() && (r.status === 'pending' || r.status === 'in_progress' || r.status === 'completed');
    return ok ? [{ step: clip((r.step as string).trim(), 120), status: r.status as StepStatus }] : [];
  });
  return steps.length ? steps.slice(0, 50) : undefined;
}

/** Building sites in the base clearing (radius 5), away from the camp. */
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
export function readPlan(text: string): { name: string; plan: string } | undefined {
  const m = /^[\s*_#>-]*PLAN[*_]*\s*:[*_]*\s*(.*)$/im.exec(text);
  if (!m) return undefined;
  const name = clip(m[1]!.replace(/[*_`]/g, '').trim() || 'Sin nombre', 40);
  const plan = text.slice(m.index + m[0].length).trim();
  return { name, plan };
}

/** «CONSTRUIDO: summary». */
export function readBuilt(text: string): string | undefined {
  const m = /^[\s*_#>-]*CONSTRUIDO[*_]*\s*:[*_]*\s*(.*)$/im.exec(text);
  return m ? m[1]!.replace(/[*_`]/g, '').trim() || 'Hecho.' : undefined;
}

export class Orders {
  private orders: Order[] = [];
  private t: Translator;
  private file: string | undefined;
  private repo: Repo | undefined;
  private newId: () => string;
  private architect: Architect;

  constructor(opts: OrdersOptions) {
    this.t = opts.translator;
    this.architect = opts.architect ?? keywordArchitect;
    this.file = opts.file;
    this.repo = opts.repo;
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

  /** The player asks for something: a new building, or an improvement of `moduleId`. */
  create(sessionKey: string, text: string, moduleId?: string): Step | { busy: Order } | { unknown: string } {
    const busy = this.active(sessionKey);
    if (busy) return { busy };
    if (moduleId !== undefined) return this.improve(sessionKey, text, moduleId);
    const o: Order = { id: `obra-${this.newId()}`, sessionKey, text, phase: 'talking', name: clip(text, 40), kind: classify(text), tile: this.freeSite(), progress: 0, decisions: 0 };
    this.orders.push(o);
    this.save();
    return {
      events: [
        gameEvent('game:notice', { message: `Encargo: «${clip(text, 80)}»` }),
        gameEvent('game:module_planned', { moduleId: o.id, name: o.name, kind: o.kind!, tile: o.tile! }),
        ...this.t.goTo(sessionKey, o.tile, 'Pensando el encargo'),
      ],
      calls: [this.say(o, talkMessage(text, this.repo?.url))],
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
        gameEvent('game:notice', { message: `Mejora de «${o.name}»: «${clip(text, 80)}»` }),
        ...this.t.goTo(sessionKey, o.tile, 'Pensando la mejora'),
      ],
      calls: [this.say(o, improveMessage(o.name, last, text, this.repo?.url))],
    };
  }

  /** A `chat` event: a turn ending is where orders move on. */
  async chat(e: ChatEvent): Promise<Step> {
    const o = this.active(e.sessionKey);
    // One decision at a time: a second turn end (or a duplicate event) waits for the answer.
    if (!o || o.decision || e.state === 'status' || e.state === 'delta') return none();
    const text = e.text ?? (e.state === 'final' ? '' : `Se ha parado: ${e.errorMessage ?? (e.state === 'aborted' ? 'cancelado' : 'error')}`);
    if (o.phase === 'talking') {
      const plan = e.state === 'final' ? readPlan(text) : undefined;
      if (plan) {
        // An improvement keeps the building's name.
        if (!o.improves) o.name = plan.name;
        o.plan = plan.plan;
        return this.build(o);
      }
      return this.decide(o, clip(text || 'El agente ha terminado sin proponer un plan.', 300), undefined, [
        { id: 'reply', label: 'Contestar', input: 'Tu respuesta' },
        { id: 'plan', label: 'Que proponga un plan' },
        { id: 'discard', label: 'Descartar' },
      ], 'reply');
    }
    // building
    const built = e.state === 'final' ? readBuilt(text) : undefined;
    if (built !== undefined) return this.finish(o, built);
    return this.decide(o, clip(text || 'El agente ha terminado su turno sin decir que esté construido.', 300), undefined, [
      { id: 'reply', label: 'Contestar', input: 'Tu respuesta' },
      { id: 'continue', label: 'Que siga' },
    ], 'continue');
  }

  /**
   * The agent updated its step list. Honest progress: steps done out of the
   * total (the tower grows with it; no number is shown), and the step it is on.
   */
  steps(sessionKey: string, steps: PlanStep[]): Step {
    const o = this.active(sessionKey);
    if (!o || o.phase !== 'building') return none();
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
        ...this.t.setTask(sessionKey, `Paso ${n + 1}/${steps.length} · ${clip(steps[n]!.step, 60)}`),
      ],
      calls: [],
    };
  }

  /** The player answered one of the orders' decisions. */
  async answer(a: LocalAnswer): Promise<Step> {
    const o = this.orders.find((x) => x.decision?.id === a.interruptId);
    if (!o) return none();
    delete o.decision;
    const choice = a.choice ?? (o.phase === 'building' ? 'continue' : 'discard');
    switch (choice) {
      case 'reply':
        return this.send(o, a.text ?? 'Sigue.', o.phase === 'building' ? `Construyendo ${o.name}` : 'Pensando el encargo');
      case 'plan':
        return this.send(o, 'Con lo que sabes, propón ya el plan: termina tu turno con PLAN: y el nombre, y debajo lo que incluye.', 'Pensando el plan');
      case 'continue':
        return this.send(o, 'Sigue con la construcción. Cuando esté subido a main, termina con CONSTRUIDO:.', `Construyendo ${o.name}`);
      default:
        o.phase = 'discarded';
        this.save();
        return {
          events: [
            // A discarded improvement leaves the building as it was.
            ...(o.improves ? [] : [gameEvent('game:module_removed', { moduleId: o.id })]),
            gameEvent('game:notice', { message: o.improves ? `Mejora descartada: «${o.name}»` : `Encargo descartado: «${o.name}»` }),
            ...this.t.setTask(o.sessionKey, undefined),
            ...this.t.goTo(o.sessionKey, undefined, 'En el campamento'),
          ],
          calls: [],
        };
    }
  }

  private async build(o: Order): Promise<Step> {
    o.phase = 'building';
    if (!o.improves) o.kind = classify(o.text, o.name, o.plan ?? '');
    o.tile ??= this.freeSite();
    o.progress = 0;
    const sha = await this.repo?.head();
    if (sha) o.baseSha = sha;
    this.save();
    return {
      events: [
        gameEvent('game:notice', { message: o.improves ? `Empieza la mejora de «${o.name}»` : `Empieza la obra: «${o.name}»` }),
        ...(o.improves ? [] : [
          gameEvent('game:module_planned', { moduleId: o.id, name: o.name, kind: o.kind!, tile: o.tile }),
          gameEvent('game:module_progress', { moduleId: o.id, progress: 0 }),
        ]),
        // A new plan replaces the old one in the card; the summary waits for the end.
        ...(o.plan ? [gameEvent('game:module_report', { moduleId: mod(o), plan: o.plan, ...(o.improves ? { steps: [] } : {}) })] : []),
        ...(await this.design(o)),
        ...this.t.goTo(o.sessionKey, o.tile, `Construyendo ${o.name}`),
      ],
      calls: [this.say(o, buildMessage(o.name, this.repo?.url))],
    };
  }

  private async finish(o: Order, summary: string): Promise<Step> {
    if (this.repo) {
      const head = await this.repo.head();
      if (!head || head === o.baseSha) {
        return {
          events: [gameEvent('game:notice', { message: `Dice que «${o.name}» está construido, pero no hay nada nuevo en el repo: le pido que lo suba.` })],
          calls: [this.say(o, `Dices que está construido, pero en main de ${this.repo.url} no hay commits nuevos desde que empezaste. Haz push a main y termina otra vez con CONSTRUIDO:.`)],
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
        gameEvent('game:notice', { message: `«${o.name}» ${o.improves ? 'mejorado' : 'construido'}: ${clip(summary, 200)}` }),
        ...this.t.setTask(o.sessionKey, undefined),
        ...this.t.goTo(o.sessionKey, undefined, 'En el campamento'),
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
      o.changes = (await this.repo.changes(o.baseSha)).slice(0, 20);
      this.save();
    }
    const r: Parameters<typeof gameEvent<'game:module_report'>>[1] = { moduleId: mod(o) };
    if (o.plan) r.plan = o.plan;
    if (o.summary) r.summary = o.summary;
    // Every change the building has had, newest first: this order's, then the ones before.
    const before = this.orders.filter((x) => x !== o && mod(x) === mod(o) && x.phase === 'done' && this.orders.indexOf(x) < this.orders.indexOf(o));
    const all = [o, ...before.reverse()].flatMap((x) => x.changes ?? []);
    if (all.length) r.changes = all.slice(0, 30).map((c) => ({ id: c.id, message: c.message }));
    if (o.headSha && this.repo?.webUrl) r.url = this.repo.webUrl(o.baseSha, o.headSha);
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
      // Line counts came later: ask Forgejo again for the building's commits.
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
      if (e && e !== 'nada') out[e] = (out[e] ?? 0) + 1;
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
      ? { ...before, emblem: before.emblem !== 'nada' ? before.emblem : looks.emblem, facade: before.facade !== 'nada' ? before.facade : looks.facade }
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
      if (o.phase === 'done' || o.phase === 'discarded') continue;
      if (o.tile) out.push(...this.t.goTo(o.sessionKey, o.tile, o.phase === 'building' ? `Construyendo ${o.name}` : 'Pensando el encargo'));
      if (o.decision) out.push(...this.t.ask(o.sessionKey, o.decision));
    }
    return out;
  }

  private send(o: Order, message: string, activity: string): Step {
    this.save();
    return { events: this.t.goTo(o.sessionKey, o.tile, activity), calls: [this.say(o, message)] };
  }

  private say(o: Order, message: string): GatewayCall {
    return { method: 'chat.send', params: { sessionKey: o.sessionKey, message, idempotencyKey: randomUUID() } };
  }

  private freeSite(): Tile {
    const used = this.orders.filter((o) => o.tile && o.phase !== 'discarded').map((o) => o.tile!);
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

function improveMessage(name: string, last: Order, text: string, repo: string | undefined): string {
  return [
    `[Prompt & Conquer] Mejora de «${name}», que ya está construido${repo ? ` en ${repo}` : ''}.`,
    last.plan ? `Lo que se acordó entonces:\n${last.plan}` : '',
    last.summary ? `Lo que dijiste al terminar: ${last.summary}` : '',
    '',
    `Javi quiere: «${text}»`,
    '',
    'Mira cómo está ahora, y pregúntame con ask_user lo que necesites (en rondas de 1 a 3 preguntas, opciones cortas en español, la recomendada primero). No cambies nada todavía.',
    'Cuando no te quede nada por preguntar, termina tu turno con una línea «PLAN:» con un nombre corto para la mejora y, debajo, de 3 a 5 líneas con lo que vas a cambiar. Te diré adelante enseguida.',
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
}

function talkMessage(text: string, repo: string | undefined): string {
  return [
    `[Prompt & Conquer] Encargo nuevo de Javi: «${text}»`,
    '',
    repo ? `Repo del proyecto: ${repo} (rama main).` : '',
    'Antes de escribir código, acordad qué se construye:',
    '1. Pregúntame lo que necesites con ask_user, en rondas de 1 a 3 preguntas, con 2 a 4 opciones cortas en español y la recomendada primero. Puedes mirar el repo, pero no lo cambies todavía.',
    '2. Cuando no te quede nada por preguntar, termina tu turno con una línea que empiece por «PLAN:» seguida de un nombre corto (2 a 4 palabras) y, debajo, de 3 a 5 líneas con lo que incluye. Te diré adelante enseguida.',
  ].filter((l, i) => l !== '' || i === 1).join('\n');
}

function buildMessage(name: string, repo: string | undefined): string {
  return [
    `Adelante con «${name}».`,
    repo ? `Constrúyelo en ${repo}: clónalo en tu workspace si no lo tienes, haz commits y push a main.` : 'Constrúyelo, con commits, y súbelo.',
    'Lleva tu progreso con la herramienta progress_card: un paso por cada punto del plan, y márcalos in_progress y completed según avanzas. Es lo que veo para saber por dónde vas.',
    'Si te atascas o hay que decidir algo, pregúntame con ask_user.',
    'Cuando esté construido y subido, termina tu turno con una línea que empiece por «CONSTRUIDO:» y, en una frase, qué hay y cómo probarlo.',
  ].join('\n');
}
