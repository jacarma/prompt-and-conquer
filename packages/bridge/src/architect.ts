import type { BaseId, CatalogEntry, Design, EmblemId, FacadeId, ModuleKind } from '@pac/protocol';
import { BASES, EMBLEMS, FACADES, isBase, isEmblem, isFacade } from '@pac/protocol';

/**
 * The architect picks how a building looks from what was asked and agreed.
 * It never sees code and the agent never sees it: the building's looks cost
 * the real work nothing. Every architect answers from the catalog only.
 */

export interface Brief {
  /** The player's order. */
  text: string;
  /** The agent's name for it and its plan, if there is one yet. */
  name?: string;
  plan?: string;
  /** The keyword guess (see orders.ts), for the base when nothing else says. */
  kind?: ModuleKind;
}

export type Looks = Omit<Design, 'size'>;

export interface Architect {
  readonly name: string;
  design(brief: Brief): Promise<Looks>;
}

/** Whole words for short tags («pan» is not «pantalla»), word starts for longer ones (stems). */
function matches(text: string, tag: string): number {
  const t = tag.toLowerCase();
  const re = new RegExp(`(^|[^a-záéíóúüñ])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${t.length < 5 ? '(?![a-záéíóúüñ])' : ''}`, 'g');
  return text.match(re)?.length ?? 0;
}

/** The entry whose tags appear most; the player's words count double. */
function best<K extends string>(catalog: Record<K, CatalogEntry>, order: string, rest: string): K | undefined {
  let top: K | undefined;
  let score = 0;
  for (const id of Object.keys(catalog) as K[]) {
    const s = catalog[id].tags.reduce((n, tag) => n + 2 * matches(order, tag) + matches(rest, tag), 0);
    if (s > score) { score = s; top = id; }
  }
  return top;
}

const BASE_FOR_KIND: Record<ModuleKind, BaseId> = { web: 'tienda', auth: 'castillo', api: 'oficina', data: 'bloque', payments: 'tienda', infra: 'torre' };

/** Always there: tags in the catalog. Knows «pomodoro» only because the tomato's tags say so. */
export const keywordArchitect: Architect = {
  name: 'palabras',
  async design(b) {
    const order = b.text.toLowerCase();
    const rest = `${b.name ?? ''}\n${b.plan ?? ''}`.toLowerCase();
    return {
      base: best(BASES, order, rest) ?? BASE_FOR_KIND[b.kind ?? 'web'],
      emblem: best(EMBLEMS, order, rest) ?? 'nada',
      facade: best(FACADES, order, rest) ?? 'nada',
    };
  },
};

export interface ClassifierOptions {
  /** e.g. https://api.featherless.ai/v1/classifier */
  url: string;
  model: string;
  key?: string;
  /**
   * Below this the emblem is left out. «Nothing» is not offered as a candidate
   * (offered, it wins every time); a weak best guess is how nothing shows.
   */
  minConfidence?: number;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const criteria = (c: Record<string, CatalogEntry>) => Object.fromEntries(Object.entries(c).map(([id, e]) => [id, e.description]));
const withoutNothing = (c: Record<string, CatalogEntry>) => Object.fromEntries(Object.entries(c).filter(([id]) => id !== 'nada'));
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * A decision model behind a classifier API (Featherless «Simple Jev» format:
 * `choice` questions with candidates, answers with probabilities). One call,
 * three questions; the answer can only be a catalog id. Any failure falls back
 * to keywords, so a building always gets built.
 */
export function classifierArchitect(o: ClassifierOptions, fallback: Architect = keywordArchitect): Architect {
  const get = o.fetch ?? fetch;
  const min = o.minConfidence ?? 0.5;
  return {
    name: `clasificador ${o.model}`,
    async design(b) {
      const state = [`Encargo: ${clip(b.text, 500)}`, b.name ? `Nombre: ${b.name}` : '', b.plan ? `Plan:\n${clip(b.plan, 600)}` : ''].filter(Boolean).join('\n');
      const body = {
        model: o.model,
        state,
        questions: {
          base: { type: 'choice', instructions: 'Esto es algo que se va a construir en software. ¿Qué tipo de edificio lo representa mejor en el mapa de un juego?', criteria: criteria(BASES) },
          emblem: { type: 'choice', instructions: '¿Qué objeto, puesto en el tejado como emblema, recuerda mejor a esto?', criteria: criteria(withoutNothing(EMBLEMS)) },
          facade: { type: 'choice', instructions: '¿Qué se cuelga en la fachada? Un reloj solo si tiene que ver con el tiempo.', criteria: criteria(FACADES) },
        },
      };
      try {
        const r = await get(o.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(o.key ? { authorization: `Bearer ${o.key}` } : {}) },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(o.timeoutMs ?? 10_000),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const a = ((await r.json()) as { answers?: Record<string, { choice?: unknown; confidence?: unknown }> }).answers ?? {};
        const pick = <T>(q: string, valid: (v: unknown) => v is T, none: T): T | undefined => {
          const x = a[q];
          if (!x || !valid(x.choice)) return undefined;
          return q === 'emblem' && typeof x.confidence === 'number' && x.confidence < min ? none : x.choice;
        };
        const kw = await fallback.design(b);
        return {
          base: pick<BaseId>('base', isBase, kw.base) ?? kw.base,
          emblem: pick<EmblemId>('emblem', isEmblem, 'nada') ?? kw.emblem,
          facade: pick<FacadeId>('facade', isFacade, 'nada') ?? kw.facade,
        };
      } catch {
        return fallback.design(b);
      }
    },
  };
}
