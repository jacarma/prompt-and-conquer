import type { BaseId, Design, EmblemId } from '@pac/protocol';
import type { Tuning } from './tuning.ts';
import { bodyKey } from './tuning.ts';

/**
 * A building's pieces, from its design and a seed. Pure (no three.js): what
 * goes where, in the models' own units; world3d.ts loads, scales and places.
 * Models live in public/models/<kit>/<name>.glb (Kenney, CC0).
 */

export interface Piece {
  /** Model path under public/models, without .glb. */
  model: string;
  /** Height of its base, in model units. */
  y: number;
  /** Turn around its vertical axis, in radians, so its front faces the camera (+z). */
  rotY?: number;
}

export interface Blueprint {
  /** Bottom to top. */
  body: Piece[];
  /** On the roof, if any. */
  emblem?: string;
  /** A clock on the front, at this fraction of the height. */
  clockAt?: number;
  /** Its largest radius, in tiles: a clock tower's is big, a shop sign's small. */
  clockMax?: number;
  /** A clock on a post on the roof (any building but a tower, when there is no emblem). */
  roofClock?: boolean;
}

/** Heights of the stackable castle pieces (measured from the GLBs). */
const H: Record<string, number> = {
  'castle/tower-square-base': 1.01,
  'castle/tower-square-mid': 1.01,
  'castle/tower-square-mid-windows': 1.01,
  'castle/tower-hexagon-base': 1.31,
  'castle/tower-hexagon-mid': 0.46,
  'castle/tower-square-top-roof-high': 1.35,
  'castle/tower-square-top-roof-rounded': 0.95,
  'castle/tower-hexagon-roof': 0.83,
};

/** Kits whose buildings have their front (door, shop window) towards -z: turned round to face the camera. */
const FACES_AWAY = /^(commercial|suburban)\//;

const range = (prefix: string, letters: string) => [...letters].map((l) => `${prefix}${l}`);

/** Whole buildings by size (1–4), from short to tall. Several per size: the seed picks one. */
const PREFABS: Record<Exclude<BaseId, 'torre' | 'castillo'>, string[][]> = {
  tienda: [range('commercial/building-', 'ce'), range('commercial/building-', 'abdh'), range('commercial/building-', 'fgijk'), range('commercial/building-', 'lmn')],
  casa: [range('suburban/building-type-', 'aghim'), range('suburban/building-type-', 'cjlpq'), range('suburban/building-type-', 'bdekort'), range('suburban/building-type-', 'fnsu')],
  oficina: [['commercial/building-i'], ['commercial/building-l', 'commercial/building-skyscraper-a'], range('commercial/building-skyscraper-', 'bce'), ['commercial/building-skyscraper-d']],
  bloque: [['modular/building-sample-house-a'], ['modular/building-sample-tower-b', 'modular/building-sample-house-b'], ['modular/building-sample-tower-a', 'modular/building-sample-house-c'], ['modular/building-sample-tower-c', 'modular/building-sample-tower-d']],
};

const EMBLEM_MODEL: Record<Exclude<EmblemId, 'nada'>, string> = {
  tomate: 'food/tomato', manzana: 'food/apple', sandia: 'food/watermelon', zanahoria: 'food/carrot', seta: 'food/mushroom',
  uvas: 'food/grapes', queso: 'food/cheese', pan: 'food/loaf-baguette', pizza: 'food/pizza', hamburguesa: 'food/burger',
  sushi: 'food/sushi-salmon', tarta: 'food/cake-birthday', helado: 'food/ice-cream', donut: 'food/donut', huevo: 'food/egg',
  pez: 'food/fish', cafe: 'food/cup-coffee', vino: 'food/glass-wine', olla: 'food/pot-stew', sarten: 'food/frying-pan',
  barco_pirata: 'pirate/ship-pirate-large', cofre: 'pirate/chest', canon: 'pirate/cannon', barril: 'pirate/barrel',
  botella: 'pirate/bottle-large', palmera: 'pirate/palm-straight', bote: 'pirate/boat-row-small', torre_vigia: 'pirate/tower-watch',
  velero: 'watercraft/boat-sail-a', pesquero: 'watercraft/boat-fishing-small', carguero: 'watercraft/ship-cargo-a',
  crucero: 'watercraft/ship-ocean-liner', boya: 'watercraft/buoy-flag',
  ambulancia: 'car/ambulance', bomberos: 'car/firetruck', policia: 'car/police', taxi: 'car/taxi', furgoneta: 'car/delivery',
  camion_basura: 'car/garbage-truck', tractor: 'car/tractor', coche_carreras: 'car/race', camion: 'car/truck', cono: 'car/cone',
  locomotora: 'train/train-locomotive-a', tranvia: 'train/train-tram-classic', tren_bala: 'train/train-electric-bullet-a',
  catapulta: 'castle/siege-catapult', trebuchet: 'castle/siege-trebuchet', bandera: 'castle/flag', puerta_castillo: 'pirate/castle-gate',
};

/** A small, stable number from a string (FNV-1a): same building, same look. */
export function seedOf(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

function stack(models: string[]): Piece[] {
  let y = 0;
  return models.map((model) => {
    const p = { model, y };
    y += H[model] ?? 1;
    return p;
  });
}

/** Bodies marked «off» in the studio are never picked, unless nothing else is left. */
export function blueprint(d: Design, seed: number, tuning?: Tuning): Blueprint {
  const s = Math.max(1, Math.min(4, d.size)) - 1;
  let body: Piece[];
  let clockAt = 0.62;
  if (d.base === 'torre') {
    // Square tower: a floor more per size, up to three (taller dwarfs everything else); windows at random.
    const mids = Array.from({ length: Math.min(s, 2) }, (_, i) => ((seed >> i) & 1 ? 'castle/tower-square-mid-windows' : 'castle/tower-square-mid'));
    body = stack(['castle/tower-square-base', ...mids, seed & 4 ? 'castle/tower-square-top-roof-rounded' : 'castle/tower-square-top-roof-high']);
    // The clock goes in the middle of the last floor below the roof: a clock tower.
    const top = body.at(-1)!;
    clockAt = (body.at(-2)!.y + 0.55) / (top.y + H[top.model]!);
  } else if (d.base === 'castillo') {
    body = stack(['castle/tower-hexagon-base', ...Array.from({ length: s }, () => 'castle/tower-hexagon-mid'), 'castle/tower-hexagon-roof']);
  } else {
    const all = PREFABS[d.base][s]!;
    const on = all.filter((m) => !tuning?.bodies[bodyKey([m])]?.off);
    const choices = on.length ? on : all;
    const model = choices[seed % choices.length]!;
    body = [{ model, y: 0, ...(FACES_AWAY.test(model) ? { rotY: Math.PI } : {}) }];
  }
  const b: Blueprint = { body };
  // Ids from an older catalog may have no model any more: no emblem, not a broken building.
  const emblem = d.emblem !== 'nada' ? (EMBLEM_MODEL as Record<string, string | undefined>)[d.emblem] : undefined;
  if (emblem) b.emblem = emblem;
  else if (d.base === 'castillo') b.emblem = 'castle/flag-pennant';
  if (d.facade === 'reloj') {
    // A tower's face is made for a clock; anywhere else, the façade varies too much: on the roof instead.
    if (d.base === 'torre') {
      b.clockAt = clockAt;
      b.clockMax = 0.16;
    } else if (!b.emblem) {
      b.roofClock = true;
    }
  }
  return b;
}

/** The body's identity, for tuning. */
export const keyOf = (b: Blueprint): string => bodyKey(b.body.map((p) => p.model));

/** Every distinct body a base can have at a size, «off» ones included: the studio's street. */
export function variants(d: Design): Blueprint[] {
  const seen = new Map<string, Blueprint>();
  for (let seed = 0; seed < 16; seed++) {
    const b = blueprint(d, seed);
    if (!seen.has(keyOf(b))) seen.set(keyOf(b), b);
  }
  return [...seen.values()];
}

/** Every model a blueprint needs, to load before building it. */
export function modelsOf(b: Blueprint): string[] {
  return [...new Set([...b.body.map((p) => p.model), ...(b.emblem ? [b.emblem] : [])])];
}
