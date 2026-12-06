import type { BaseId, CatalogEntry, Design, EmblemId, ModuleKind } from '@pac/protocol';
import { BASES, EMBLEMS, FACADES, isBase, isEmblem } from '@pac/protocol';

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
  /** Emblems already on the map, and how many times: a project with one theme shouldn't get one emblem. */
  inUse?: Partial<Record<EmblemId, number>>;
}

/**
 * How sure the next-best unused emblem must be to beat repeating the
 * favourite: 0.5 the first time it repeats, then less and less (0.3, 0.18…),
 * so a map drifts to variety without picking things that don't fit.
 */
export const varietyBar = (timesUsed: number): number => 0.5 * 0.6 ** Math.max(0, timesUsed - 1);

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

/** Entries by how many of their tags appear (the player's words count double); only those that match. */
function ranked<K extends string>(catalog: Record<K, CatalogEntry>, order: string, rest: string): [K, number][] {
  return (Object.keys(catalog) as K[])
    .map((id): [K, number] => [id, catalog[id].tags.reduce((n, tag) => n + 2 * matches(order, tag) + matches(rest, tag), 0)])
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1]);
}
const best = <K extends string>(catalog: Record<K, CatalogEntry>, order: string, rest: string): K | undefined => ranked(catalog, order, rest)[0]?.[0];

const BASE_FOR_KIND: Record<ModuleKind, BaseId> = { web: 'tienda', auth: 'castillo', api: 'oficina', data: 'bloque', payments: 'tienda', infra: 'torre' };

/** Always there: tags in the catalog. Knows «pomodoro» only because the tomato's tags say so. */
export const keywordArchitect: Architect = {
  name: 'palabras',
  async design(b) {
    const order = b.text.toLowerCase();
    const rest = `${b.name ?? ''}\n${b.plan ?? ''}`.toLowerCase();
    // Variety: an unused emblem that also matches beats repeating one already on the map.
    const emblems = ranked(EMBLEMS, order, rest);
    const fresh = emblems.find(([id]) => !b.inUse?.[id]);
    return {
      base: best(BASES, order, rest) ?? BASE_FOR_KIND[b.kind ?? 'web'],
      emblem: (fresh ?? emblems[0])?.[0] ?? 'nada',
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
  // Measured on the Featherless demo: real hits come out above ~0.45, «nothing fits» below.
  const min = o.minConfidence ?? 0.45;
  type Answer = { choice?: unknown; confidence?: unknown; noul?: unknown };
  const conf = (x: Answer | undefined) => (typeof x?.confidence === 'number' ? x.confidence : 0);
  /**
   * One request. Questions in the same request share context and sway each
   * other (the base's descriptions moved the emblem by ±0.3), so the emblem
   * is always asked on its own.
   */
  async function ask(state: string, questions: Record<string, object>): Promise<Record<string, Answer>> {
    const r = await get(o.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(o.key ? { authorization: `Bearer ${o.key}` } : {}) },
      body: JSON.stringify({ model: o.model, state, questions }),
      signal: AbortSignal.timeout(o.timeoutMs ?? 10_000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return ((await r.json()) as { answers?: Record<string, Answer> }).answers ?? {};
  }
  return {
    name: `clasificador ${o.model}`,
    async design(b) {
      const state = [`Encargo: ${clip(b.text, 500)}`, b.name ? `Nombre: ${b.name}` : '', b.plan ? `Plan:\n${clip(b.plan, 600)}` : ''].filter(Boolean).join('\n');
      const all = withoutNothing(EMBLEMS);
      const emblemQ = '¿Qué objeto, puesto en el tejado como emblema, recuerda mejor a esto?';
      try {
        const kw = await fallback.design(b);
        const fav = (await ask(state, { emblem: { type: 'choice', instructions: emblemQ, criteria: criteria(all) } }))['emblem'];
        let emblem: EmblemId = kw.emblem;
        if (fav && isEmblem(fav.choice)) {
          const used = b.inUse?.[fav.choice] ?? 0;
          emblem = conf(fav) >= min ? fav.choice : 'nada';
          if (used > 0) {
            // Already on the map: ask again without what the map has. The model spreads its
            // confidence over what's left, so the next-best gets a real score, not leftovers.
            const unused = Object.fromEntries(Object.entries(all).filter(([id]) => !b.inUse?.[id as EmblemId]));
            if (Object.keys(unused).length >= 2) {
              const alt = (await ask(state, { emblem: { type: 'choice', instructions: emblemQ, criteria: criteria(unused) } }))['emblem'];
              // Its only bar is the variety bar, which drops with each repeat.
              if (alt && isEmblem(alt.choice) && conf(alt) >= varietyBar(used)) emblem = alt.choice;
            }
          }
        }
        // Body and clock together: they don't touch the emblem.
        const rest = await ask(state, {
          base: { type: 'choice', instructions: 'Esto es algo que se va a construir en software. ¿Qué tipo de edificio lo representa mejor en el mapa de un juego?', criteria: criteria(BASES) },
          // A yes/no apart from the emblem: offered as an emblem, the clock takes everything about time.
          time: { type: 'noul', instructions: '¿Tiene que ver sobre todo con el tiempo, las horas, las fechas o los plazos?' },
        });
        const time = rest['time']?.noul;
        return {
          base: isBase(rest['base']?.choice) ? rest['base']!.choice : kw.base,
          emblem,
          facade: typeof time === 'number' ? (time >= 0.9 ? 'reloj' : 'nada') : kw.facade,
        };
      } catch {
        return fallback.design(b);
      }
    },
  };
}

/**
 * The agent's own model as architect, through the harness: one question,
 * a JSON answer that can only hold catalog ids (the schema's enums). It asks
 * for a second emblem too, for variety: when the favourite is already on the
 * map and the second is less so, the second wins. Any failure falls back to
 * keywords, so a building always gets built.
 */
export function modelArchitect(choose: (prompt: string, schema: object) => Promise<unknown>, fallback: Architect = keywordArchitect): Architect {
  const list = (c: Record<string, CatalogEntry>) => Object.entries(c).map(([id, e]) => `- ${id}: ${e.description}`).join('\n');
  const emblems = Object.keys(EMBLEMS);
  const schema = {
    type: 'object',
    properties: {
      base: { type: 'string', enum: Object.keys(BASES) },
      emblem: { type: 'string', enum: emblems },
      emblem2: { type: 'string', enum: emblems },
      clock: { type: 'boolean' },
    },
    required: ['base', 'emblem', 'emblem2', 'clock'],
    additionalProperties: false,
  };
  return {
    name: 'el modelo del agente',
    async design(b) {
      const inUse = Object.entries(b.inUse ?? {}).filter(([, n]) => n).map(([id, n]) => `${id} (${n})`).join(', ');
      const prompt = [
        'Eres el arquitecto de un juego de estrategia: cada cosa que se construye en un proyecto de software es un edificio del mapa, y tú eliges cómo es. No escribes código ni texto: solo el JSON pedido.',
        '',
        `Encargo: ${clip(b.text, 500)}`,
        b.name ? `Nombre: ${b.name}` : '',
        b.plan ? `Plan:\n${clip(b.plan, 600)}` : '',
        '',
        `base, el tipo de edificio:\n${list(BASES)}`,
        '',
        `emblem, el objeto que va en el tejado y que mejor recuerda al encargo; «nada» si ninguno encaja de verdad:\n${list(EMBLEMS)}`,
        '',
        'emblem2: tu segunda opción de emblema, distinta de la primera.',
        inUse ? `Emblemas que ya hay en el mapa (y cuántas veces): ${inUse}. Mejor que no se repitan si hay otro que encaje.` : '',
        'clock: true solo si tiene que ver sobre todo con el tiempo, las horas, las fechas o los plazos.',
      ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
      try {
        const r = (await choose(prompt, schema)) as { base?: unknown; emblem?: unknown; emblem2?: unknown; clock?: unknown };
        const kw = await fallback.design(b);
        let emblem: EmblemId = isEmblem(r.emblem) ? r.emblem : kw.emblem;
        const second = isEmblem(r.emblem2) ? r.emblem2 : undefined;
        const used = (id: EmblemId) => (id === 'nada' ? 0 : b.inUse?.[id] ?? 0);
        if (second && second !== 'nada' && used(emblem) > 0 && used(second) < used(emblem)) emblem = second;
        return {
          base: isBase(r.base) ? r.base : kw.base,
          emblem,
          facade: typeof r.clock === 'boolean' ? (r.clock ? 'reloj' : 'nada') : kw.facade,
        };
      } catch {
        return fallback.design(b);
      }
    },
  };
}
