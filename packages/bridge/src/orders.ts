import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { AguiEvent, DecisionOption, Interrupt, ModuleKind, Tile } from '@pac/protocol';
import { decisionInterrupt, gameEvent } from '@pac/protocol';
import type { ChatEvent } from './openclaw.ts';
import type { GatewayCall, LocalAnswer, Translator } from './translate.ts';

/**
 * Orders: the player asks for something, agrees on it with the agent, and a
 * building goes up while the agent builds it.
 *
 *   talking     the agent asks (ask_user) and ends its turn with «PLAN: …».
 *   confirming  «¿Construimos esto?»: build, change something, or discard.
 *   building    the site is on the map and the unit works on it. It is
 *               finished only when the agent ends with «CONSTRUIDO: …» and
 *               there is a new commit on main. There is no percentage: the
 *               agent's work can't be measured honestly before it's done.
 *   done / discarded
 *
 * One order per session at a time. The agent's turn ends are the only
 * signals, so the protocol is in the messages it gets (see the texts below).
 */

export type OrderPhase = 'talking' | 'confirming' | 'building' | 'done' | 'discarded';

export interface Order {
  id: string;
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
  changes?: { id: string; message: string }[];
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
  changes?: (since: string | undefined) => Promise<{ id: string; message: string }[]>;
  /** Where a person can see the changes from `base` to `head`. */
  webUrl?: (base: string | undefined, head: string) => string;
}

export interface OrdersOptions {
  translator: Translator;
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

/** Building sites in the base clearing (radius 5), away from the camp. */
const SITES: readonly Tile[] = [
  { x: -2, z: -2 }, { x: 2, z: -2 }, { x: 0, z: -3 }, { x: -3, z: 0 }, { x: 3, z: 0 }, { x: -3, z: -3 },
  { x: 3, z: -3 }, { x: -3, z: 3 }, { x: 2, z: 3 }, { x: -1, z: -4 }, { x: 1, z: -4 }, { x: 4, z: -1 }, { x: -4, z: -1 },
];

const KINDS: [ModuleKind, RegExp][] = [
  ['payments', /pago|pagar|cobr|stripe|paypal|factura|suscrip|checkout|precio/],
  ['auth', /login|auth|usuari|registro|sesi[oó]n|contraseñ|cuenta|oauth/],
  ['data', /base de datos|datos|sql|sqlite|postgres|almacen|guardar|persist|export|csv|informe/],
  // No \b next to Spanish words: in JS regexes «ó» is not a word character («notificación» ends «ci|ón»).
  ['infra', /deploy|desplieg|docker|servidor|infra|ci\/cd|pipeline|backup|dominio|hosting|monitoriz/],
  ['api', /(^|[^a-záéíóúñ])api([^a-záéíóúñ]|$)|endpoint|backend|webhook|integraci|(^|\s)bot(\s|$)|script|cron|tarea programada/],
  ['web', /web|p[aá]gina|landing|html|interfaz|pantalla|app|formulario|men[uú]|dise[ñn]o/],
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

  constructor(opts: OrdersOptions) {
    this.t = opts.translator;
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

  /** The player asks for something. */
  create(sessionKey: string, text: string): Step | { busy: Order } {
    const busy = this.active(sessionKey);
    if (busy) return { busy };
    const o: Order = { id: `obra-${this.newId()}`, sessionKey, text, phase: 'talking', name: clip(text, 40), progress: 0, decisions: 0 };
    this.orders.push(o);
    this.save();
    return {
      events: [gameEvent('game:notice', { message: `Encargo: «${clip(text, 80)}»` }), ...this.t.goTo(sessionKey, undefined, 'Pensando el encargo')],
      calls: [this.say(o, talkMessage(text, this.repo?.url))],
    };
  }

  /** A `chat` event: a turn ending is where orders move on. */
  async chat(e: ChatEvent): Promise<Step> {
    const o = this.active(e.sessionKey);
    // One decision at a time: a second turn end (or a duplicate event) waits for the answer.
    if (!o || o.decision || o.phase === 'confirming' || e.state === 'status' || e.state === 'delta') return none();
    const text = e.text ?? (e.state === 'final' ? '' : `Se ha parado: ${e.errorMessage ?? (e.state === 'aborted' ? 'cancelado' : 'error')}`);
    if (o.phase === 'talking') {
      const plan = e.state === 'final' ? readPlan(text) : undefined;
      if (plan) {
        o.name = plan.name;
        o.plan = plan.plan;
        o.phase = 'confirming';
        return this.decide(o, `¿Construimos «${o.name}»?`, clip(plan.plan, 300), [
          { id: 'build', label: '¡A construir!' },
          { id: 'change', label: 'Cambiar algo', input: '¿Qué cambiamos o añadimos?' },
          { id: 'discard', label: 'Descartar' },
        ], 'build');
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

  /** The player answered one of the orders' decisions. */
  async answer(a: LocalAnswer): Promise<Step> {
    const o = this.orders.find((x) => x.decision?.id === a.interruptId);
    if (!o) return none();
    delete o.decision;
    const choice = a.choice ?? (o.phase === 'building' ? 'continue' : 'discard');
    switch (choice) {
      case 'build':
        return this.build(o);
      case 'change':
        o.phase = 'talking';
        return this.send(o, `Quiero cambiar esto del plan: «${a.text ?? 'nada concreto'}». Si hace falta, pregúntame con ask_user; después termina con el PLAN: actualizado, igual que antes.`, 'Rehaciendo el plan');
      case 'reply':
        return this.send(o, a.text ?? 'Sigue.', o.phase === 'building' ? `Construyendo ${o.name}` : 'Pensando el encargo');
      case 'plan':
        return this.send(o, 'Con lo que sabes, propón ya el plan: termina tu turno con PLAN: y el nombre, y debajo lo que incluye.', 'Pensando el plan');
      case 'continue':
        return this.send(o, 'Sigue con la construcción. Cuando esté subido a main, termina con CONSTRUIDO:.', `Construyendo ${o.name}`);
      default:
        o.phase = 'discarded';
        this.save();
        return { events: [gameEvent('game:notice', { message: `Encargo descartado: «${o.name}»` }), ...this.t.goTo(o.sessionKey, undefined, 'En el campamento')], calls: [] };
    }
  }

  private async build(o: Order): Promise<Step> {
    o.phase = 'building';
    o.kind = classify(o.text, o.name, o.plan ?? '');
    o.tile = this.freeSite();
    o.progress = 0;
    const sha = await this.repo?.head();
    if (sha) o.baseSha = sha;
    this.save();
    return {
      events: [
        gameEvent('game:module_planned', { moduleId: o.id, name: o.name, kind: o.kind, tile: o.tile }),
        gameEvent('game:module_progress', { moduleId: o.id, progress: 0 }),
        ...(o.plan ? [gameEvent('game:module_report', { moduleId: o.id, plan: o.plan })] : []),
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
        gameEvent('game:module_completed', { moduleId: o.id }),
        ...(await this.report(o)),
        gameEvent('game:notice', { message: `«${o.name}» construido: ${clip(summary, 200)}` }),
        ...this.t.goTo(o.sessionKey, undefined, 'En el campamento'),
      ],
      calls: [],
    };
  }

  private decide(o: Order, question: string, risk: string | undefined, options: DecisionOption[], recommended: string): Step {
    o.decisions += 1;
    const spec: Parameters<typeof decisionInterrupt>[0] = { id: `${o.id}/${o.decisions}`, question, kind: 'build', options, recommended };
    if (risk) spec.risk = risk;
    if (o.phase === 'building') spec.moduleId = o.id;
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
    const r: Parameters<typeof gameEvent<'game:module_report'>>[1] = { moduleId: o.id };
    if (o.plan) r.plan = o.plan;
    if (o.summary) r.summary = o.summary;
    if (o.changes) r.changes = o.changes;
    if (o.headSha && this.repo?.webUrl) r.url = this.repo.webUrl(o.baseSha, o.headSha);
    return [gameEvent('game:module_report', r)];
  }

  /** Finished orders whose report never reached the map (built before reports existed). */
  async backfill(): Promise<AguiEvent[]> {
    const out: AguiEvent[] = [];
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

  /** After a restart: raise the open decisions again, and put the units back at their sites. */
  reopen(): AguiEvent[] {
    const out: AguiEvent[] = [];
    for (const o of this.orders) {
      if (o.phase === 'done' || o.phase === 'discarded') continue;
      if (o.phase === 'building') out.push(...this.t.goTo(o.sessionKey, o.tile, `Construyendo ${o.name}`));
      if (o.decision) out.push(...this.t.ask(o.sessionKey, o.decision));
    }
    return out;
  }

  private send(o: Order, message: string, activity: string): Step {
    this.save();
    return { events: this.t.goTo(o.sessionKey, o.phase === 'building' ? o.tile : undefined, activity), calls: [this.say(o, message)] };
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

function talkMessage(text: string, repo: string | undefined): string {
  return [
    `[Prompt & Conquer] Encargo nuevo de Javi: «${text}»`,
    '',
    repo ? `Repo del proyecto: ${repo} (rama main).` : '',
    'Antes de escribir código, acordad qué se construye:',
    '1. Pregúntame lo que necesites con ask_user, en rondas de 1 a 3 preguntas, con 2 a 4 opciones cortas en español y la recomendada primero. Puedes mirar el repo, pero no lo cambies todavía.',
    '2. Cuando lo tengas claro, termina tu turno con una línea que empiece por «PLAN:» seguida de un nombre corto (2 a 4 palabras) y, debajo, de 3 a 5 líneas con lo que incluye. No empieces a construir hasta que te diga adelante.',
  ].filter((l, i) => l !== '' || i === 1).join('\n');
}

function buildMessage(name: string, repo: string | undefined): string {
  return [
    `Adelante con «${name}».`,
    repo ? `Constrúyelo en ${repo}: clónalo en tu workspace si no lo tienes, haz commits y push a main.` : 'Constrúyelo, con commits, y súbelo.',
    'Si te atascas o hay que decidir algo, pregúntame con ask_user.',
    'Cuando esté construido y subido, termina tu turno con una línea que empiece por «CONSTRUIDO:» y, en una frase, qué hay y cómo probarlo.',
  ].join('\n');
}
