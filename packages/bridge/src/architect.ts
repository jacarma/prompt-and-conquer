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

/** An entry's tags and its id's own words («ice_cream» → «ice cream»), so English orders match too. */
const tagsOf = (id: string, e: CatalogEntry): string[] => (id === 'none' ? e.tags : [id.replace(/_/g, ' '), ...e.tags]);

/** Entries by how many of their tags appear (the player's words count double); only those that match. */
function ranked<K extends string>(catalog: Record<K, CatalogEntry>, order: string, rest: string): [K, number][] {
  return (Object.keys(catalog) as K[])
    .map((id): [K, number] => [id, tagsOf(id, catalog[id]).reduce((n, tag) => n + 2 * matches(order, tag) + matches(rest, tag), 0)])
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1]);
}
const best = <K extends string>(catalog: Record<K, CatalogEntry>, order: string, rest: string): K | undefined => ranked(catalog, order, rest)[0]?.[0];

const BASE_FOR_KIND: Record<ModuleKind, BaseId> = { web: 'shop', auth: 'castle', api: 'office', data: 'apartments', payments: 'shop', infra: 'hangar' };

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
      emblem: (fresh ?? emblems[0])?.[0] ?? 'none',
      facade: best(FACADES, order, rest) ?? 'none',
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

/** What a classifier reads for each id: its description, or the id in words. */
const criteria = (c: Record<string, CatalogEntry>) => Object.fromEntries(Object.entries(c).map(([id, e]) => [id, e.description ?? id.replace(/_/g, ' ')]));
const withoutNothing = (c: Record<string, CatalogEntry>) => Object.fromEntries(Object.entries(c).filter(([id]) => id !== 'none'));
/** A classifier question takes at most this many candidates: more go through rounds. */
export const CLASSIFIER_MAX = 50;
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
  /**
   * The emblem among any number of candidates: in groups of at most
   * CLASSIFIER_MAX (in parallel), then a final among each group's pick.
   * The final's confidence is the answer's: it is the one asked of all.
   */
  async function pickEmblem(state: string, question: string, candidates: Record<string, string>): Promise<Answer | undefined> {
    const ids = Object.keys(candidates);
    const ask1 = async (group: string[]) => (await ask(state, { emblem: { type: 'choice', instructions: question, criteria: Object.fromEntries(group.map((id) => [id, candidates[id]!])) } }))['emblem'];
    if (ids.length <= CLASSIFIER_MAX) return ask1(ids);
    const groups: string[][] = [];
    const n = Math.ceil(ids.length / CLASSIFIER_MAX);
    for (let g = 0; g < n; g++) groups.push(ids.filter((_, i) => i % n === g));
    const winners = (await Promise.all(groups.map(ask1))).map((a) => a?.choice).filter((c): c is string => typeof c === 'string' && Object.hasOwn(candidates, c));
    return winners.length ? pickEmblem(state, question, Object.fromEntries(winners.map((id) => [id, candidates[id]!]))) : undefined;
  }
  return {
    name: `clasificador ${o.model}`,
    async design(b) {
      const state = [`Order: ${clip(b.text, 500)}`, b.name ? `Name: ${b.name}` : '', b.plan ? `Plan:\n${clip(b.plan, 600)}` : ''].filter(Boolean).join('\n');
      const all = criteria(withoutNothing(EMBLEMS));
      const emblemQ = 'Which object, standing on the roof as its emblem, best brings this to mind?';
      try {
        const kw = await fallback.design(b);
        const fav = await pickEmblem(state, emblemQ, all);
        let emblem: EmblemId = kw.emblem;
        if (fav && isEmblem(fav.choice)) {
          const used = b.inUse?.[fav.choice] ?? 0;
          emblem = conf(fav) >= min ? fav.choice : 'none';
          if (used > 0) {
            // Already on the map: ask again without what the map has. The model spreads its
            // confidence over what's left, so the next-best gets a real score, not leftovers.
            const unused = Object.fromEntries(Object.entries(all).filter(([id]) => !b.inUse?.[id as EmblemId]));
            if (Object.keys(unused).length >= 2) {
              const alt = await pickEmblem(state, emblemQ, unused);
              // Its only bar is the variety bar, which drops with each repeat.
              if (alt && isEmblem(alt.choice) && conf(alt) >= varietyBar(used)) emblem = alt.choice;
            }
          }
        }
        // Body and clock together: they don't touch the emblem.
        const rest = await ask(state, {
          base: { type: 'choice', instructions: 'This is something about to be built in software. Which kind of building best stands for it on a game map?', criteria: criteria(BASES) },
          // A yes/no apart from the emblem: offered as an emblem, the clock takes everything about time.
          time: { type: 'noul', instructions: 'Is it mostly about time, hours, dates or deadlines?' },
        });
        const time = rest['time']?.noul;
        return {
          base: isBase(rest['base']?.choice) ? rest['base']!.choice : kw.base,
          emblem,
          facade: typeof time === 'number' ? (time >= 0.9 ? 'clock' : 'none') : kw.facade,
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
  // One line per entry; an emblem's id is its whole description unless it needs more.
  const list = (c: Record<string, CatalogEntry>) => Object.entries(c).map(([id, e]) => `- ${id}${e.description ? `: ${e.description}` : ''}`).join('\n');
  const plain = (c: Record<string, CatalogEntry>) => Object.entries(c).map(([id, e]) => (e.description ? `${id} (${e.description})` : id)).join(', ');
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
        'You are the architect of a strategy game: everything built in a software project is a building on the map, and you choose how it looks. You write no code and no prose: only the JSON asked for.',
        '',
        `Order (the player may write in any language): ${clip(b.text, 500)}`,
        b.name ? `Name: ${b.name}` : '',
        b.plan ? `Plan:\n${clip(b.plan, 600)}` : '',
        '',
        `base, the kind of building:\n${list(BASES)}`,
        '',
        `emblem, the object on the roof that best brings the order to mind; «none» if nothing really fits:\n${plain(EMBLEMS)}`,
        '',
        'emblem2: your second choice of emblem, not the same as the first.',
        inUse ? `Emblems already on the map (and how many times): ${inUse}. Better not to repeat them if another one fits.` : '',
        'clock: true only if it is mostly about time, hours, dates or deadlines.',
      ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
      try {
        const r = (await choose(prompt, schema)) as { base?: unknown; emblem?: unknown; emblem2?: unknown; clock?: unknown };
        const kw = await fallback.design(b);
        let emblem: EmblemId = isEmblem(r.emblem) ? r.emblem : kw.emblem;
        const second = isEmblem(r.emblem2) ? r.emblem2 : undefined;
        const used = (id: EmblemId) => (id === 'none' ? 0 : b.inUse?.[id] ?? 0);
        if (second && second !== 'none' && used(emblem) > 0 && used(second) < used(emblem)) emblem = second;
        return {
          base: isBase(r.base) ? r.base : kw.base,
          emblem,
          facade: typeof r.clock === 'boolean' ? (r.clock ? 'clock' : 'none') : kw.facade,
        };
      } catch {
        return fallback.design(b);
      }
    },
  };
}
