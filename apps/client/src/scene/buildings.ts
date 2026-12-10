import { EMBLEMS, migrateDesign } from '@pac/protocol';
import type { BaseId, Design } from '@pac/protocol';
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
  /** Where its origin goes across, in model units (pieces that make a whole together, like a round room's quarters). */
  x?: number;
  z?: number;
}

/** The space kit's round corridor corner: a quarter of a round room, its centre here (model units). */
const QUARTER_CENTRE = { x: 1.5, z: 1.0 };
/** A whole round floor at height y: four quarters turned about their shared centre, each plain or with a window. */
function roundFloor(y: number, windows: (q: number) => boolean): Piece[] {
  return [0, 1, 2, 3].map((q) => {
    const a = (q * Math.PI) / 2, c = Math.cos(a), s = Math.sin(a);
    // Turning by a moves the centre to (x c + z s, -x s + z c): put it back at the origin.
    return {
      model: windows(q) ? 'space/corridor_cornerRoundWindow' : 'space/corridor_cornerRound',
      y, rotY: a,
      x: -(QUARTER_CENTRE.x * c + QUARTER_CENTRE.z * s),
      z: -(-QUARTER_CENTRE.x * s + QUARTER_CENTRE.z * c),
    };
  });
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
  // Space kit: rockets, masts and round modules.
  'space/rocket_finsA': 0.7, 'space/rocket_finsB': 0.7, 'space/rocket_fuelB': 1, 'space/rocket_sidesA': 1, 'space/rocket_sidesB': 1,
  'space/rocket_topA': 0.8, 'space/rocket_topB': 1.1,
  'space/structure_closed': 1, 'space/structure_detailed': 1, 'space/structure_diagonal': 1, 'space/satelliteDish_large': 0.81, 'space/satelliteDish_detailed': 0.62,
  'space/corridor_cornerRound': 1, 'space/corridor_cornerRoundWindow': 1,
  // Pirate kit: the stone watchtower.
  'pirate/tower-base': 2, 'pirate/tower-base-door': 2, 'pirate/tower-middle': 2, 'pirate/tower-middle-windows': 2,
  'pirate/tower-roof': 3.44, 'pirate/tower-top': 2.79, 'pirate/tower-watch': 2.79,
};

/** Kits whose buildings have their front (door, shop window) towards -z: turned round to face the camera. */
const FACES_AWAY = /^(commercial|suburban)\//;

const range = (prefix: string, letters: string) => [...letters].map((l) => `${prefix}${l}`);

/** Whole buildings by size (1–4), from short to tall. Several per size: the seed picks one. */
type Stacked = 'tower' | 'castle' | 'rocket' | 'tech_tower' | 'lab' | 'watchtower';
const PREFABS: Record<Exclude<BaseId, Stacked>, string[][]> = {
  shop: [range('commercial/building-', 'ce'), range('commercial/building-', 'abdh'), range('commercial/building-', 'fgijk'), range('commercial/building-', 'lmn')],
  house: [range('suburban/building-type-', 'aghim'), range('suburban/building-type-', 'cjlpq'), range('suburban/building-type-', 'bdekort'), range('suburban/building-type-', 'fnsu')],
  office: [['commercial/building-i'], ['commercial/building-l', 'commercial/building-skyscraper-a'], range('commercial/building-skyscraper-', 'bce'), ['commercial/building-skyscraper-d']],
  apartments: [['modular/building-sample-house-a'], ['modular/building-sample-tower-b', 'modular/building-sample-house-b'], ['modular/building-sample-tower-a', 'modular/building-sample-house-c'], ['modular/building-sample-tower-c', 'modular/building-sample-tower-d']],
  // By size of model: the round domes are the smallest, the large hangars the biggest.
  hangar: [[...range('space/hangar_round', 'AB'), 'space/hangar_roundGlass'], range('space/hangar_small', 'AB'), range('space/hangar_large', 'AB'), range('space/hangar_large', 'AB')],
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
export function blueprint(design: Design, seed: number, tuning?: Tuning): Blueprint {
  // Ids renamed since (an «antenna» is a «tech_tower» now) still build.
  const d = migrateDesign(design);
  const s = Math.max(1, Math.min(4, d.size)) - 1;
  let body: Piece[];
  let clockAt = 0.62;
  /** One of two by a bit of the seed. */
  const either = (bit: number, a: string, b: string) => ((seed >> bit) & 1 ? b : a);
  if (d.base === 'tower') {
    // Square tower: a floor more per size, up to three (taller dwarfs everything else); windows at random.
    const mids = Array.from({ length: Math.min(s, 2) }, (_, i) => ((seed >> i) & 1 ? 'castle/tower-square-mid-windows' : 'castle/tower-square-mid'));
    body = stack(['castle/tower-square-base', ...mids, seed & 4 ? 'castle/tower-square-top-roof-rounded' : 'castle/tower-square-top-roof-high']);
    // The clock goes in the middle of the last floor below the roof: a clock tower.
    const top = body.at(-1)!;
    clockAt = (body.at(-2)!.y + 0.55) / (top.y + H[top.model]!);
  } else if (d.base === 'castle') {
    body = stack(['castle/tower-hexagon-base', ...Array.from({ length: s }, () => 'castle/tower-hexagon-mid'), 'castle/tower-hexagon-roof']);
  } else if (d.base === 'rocket') {
    // Fins, a tank more per size, a nose cone.
    const tanks = ['space/rocket_fuelB', 'space/rocket_sidesA', 'space/rocket_sidesB'];
    body = stack([either(0, 'space/rocket_finsA', 'space/rocket_finsB'), ...Array.from({ length: s }, (_, i) => tanks[(seed + i) % tanks.length]!), either(1, 'space/rocket_topA', 'space/rocket_topB')]);
  } else if (d.base === 'tech_tower') {
    // A lattice mast, a section more per size; what's on top is its emblem (its dish if it has none).
    body = stack(['space/structure_closed', ...Array.from({ length: s + 1 }, (_, i) => either(i, 'space/structure_detailed', 'space/structure_diagonal'))]);
  } else if (d.base === 'lab') {
    // Round modules, one more per size, each of four quarters; some with windows.
    body = Array.from({ length: s + 1 }, (_, i) => roundFloor(i * H['space/corridor_cornerRound']!, (q) => ((seed >> (i * 4 + q)) & 1) === 1)).flat();
  } else if (d.base === 'watchtower') {
    // Stone: a door, a floor more per size (two at most), a roof, battlements or a lookout.
    const mids = Array.from({ length: Math.min(s, 2) }, (_, i) => either(i + 1, 'pirate/tower-middle', 'pirate/tower-middle-windows'));
    const tops = ['pirate/tower-roof', 'pirate/tower-top', 'pirate/tower-watch'];
    body = stack([either(0, 'pirate/tower-base-door', 'pirate/tower-base'), ...mids, tops[(seed >> 3) % tops.length]!]);
  } else {
    const all = PREFABS[d.base][s]!;
    const on = all.filter((m) => !tuning?.bodies[bodyKey([m])]?.off);
    const choices = on.length ? on : all;
    const model = choices[seed % choices.length]!;
    body = [{ model, y: 0, ...(FACES_AWAY.test(model) ? { rotY: Math.PI } : {}) }];
  }
  const b: Blueprint = { body };
  // Ids from an older catalog may have no model any more: no emblem, not a broken building.
  const emblem = Object.hasOwn(EMBLEMS, d.emblem) ? (EMBLEMS[d.emblem] as { model: string }).model : undefined;
  if (emblem) b.emblem = emblem;
  else if (d.base === 'castle') b.emblem = 'castle/flag-pennant';
  // A bare mast looks unfinished: with no emblem of its own, its dish.
  else if (d.base === 'tech_tower') b.emblem = 'space/satelliteDish_large';
  if (d.facade === 'clock') {
    // A tower's face is made for a clock; anywhere else, the façade varies too much: on the roof instead.
    if (d.base === 'tower') {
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
