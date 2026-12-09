/**
 * Procedural map: a peninsula closed to the north by a mountain range with a
 * single pass. The player starts in a clearing inside; the sea and the pass
 * are the ways out to "the world" (public sites, sales channels…).
 *
 * Pure and deterministic per seed: no three.js here, so it can be tested
 * and previewed in Node (see test/worldgen.test.ts and scripts/preview-map.ts).
 */

export const Cell = {
  Sea: 0,
  River: 1,
  Lake: 2,
  Mountain: 3,
  Hill: 4,
  Forest: 5,
  Meadow: 6,
  Base: 7,
  Pass: 8,
} as const;
export type Cell = (typeof Cell)[keyof typeof Cell];

export const isWater = (c: Cell) => c === Cell.Sea || c === Cell.River || c === Cell.Lake;

export interface WorldMap {
  w: number;
  d: number;
  seed: number;
  cells: Uint8Array;
  /** 0–1 inside mountains: how deep into the range, used to size the peaks. */
  elevation: Float32Array;
  /**
   * Height of each tile, in steps: 0 is the water (sea, lakes), 1 the
   * lowlands (where the base, rivers and the pass are), 2 hills, 3 and 4 the
   * range. Cliffs fill the difference between neighbours.
   */
  level: Uint8Array;
  /** Centre of the player's clearing, in absolute tiles. */
  base: { x: number; z: number };
  /** Where the pass crosses the range. */
  pass: { x: number; z: number };
  /** Southern edge of the mountain range (rows above it are the border). */
  rangeEnd: number;
  /** The stretch of east coast closest to the base: the natural site for a first port. */
  harbor: { x: number; z: number };
}

export interface WorldOpts {
  w?: number;
  d?: number;
  seed?: number;
  baseRadius?: number;
}

// --- deterministic value noise -------------------------------------------

function hash(x: number, z: number, seed: number): number {
  let h = (x * 374761393 + z * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise(x: number, z: number, seed: number): number {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = smooth(x - xi), zf = smooth(z - zi);
  const a = hash(xi, zi, seed), b = hash(xi + 1, zi, seed);
  const c = hash(xi, zi + 1, seed), d = hash(xi + 1, zi + 1, seed);
  return (a + (b - a) * xf) + ((c + (d - c) * xf) - (a + (b - a) * xf)) * zf;
}

/** Fractal noise in [-1, 1]. */
export function fbm(x: number, z: number, seed: number, octaves = 4): number {
  let sum = 0, amp = 1, norm = 0, f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += (valueNoise(x * f, z * f, seed + i * 101) * 2 - 1) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

// --- generation -------------------------------------------------------------

export function generateWorld(opts: WorldOpts = {}): WorldMap {
  const w = opts.w ?? 48;
  const d = opts.d ?? 64;
  // Shapes were tuned on a 96-wide map: noise is read at that scale, so a smaller map is the same island, smaller.
  const k = w / 96;
  const seed = opts.seed ?? 7;
  const baseR = opts.baseRadius ?? 5;
  const cells = new Uint8Array(w * d).fill(Cell.Sea);
  const elevation = new Float32Array(w * d);
  const idx = (x: number, z: number) => z * w + x;
  const inside = (x: number, z: number) => x >= 0 && z >= 0 && x < w && z < d;
  const set = (x: number, z: number, c: Cell) => { if (inside(x, z)) cells[idx(x, z)] = c; };
  const get = (x: number, z: number): Cell => (inside(x, z) ? (cells[idx(x, z)] as Cell) : Cell.Sea);

  const base = { x: Math.round(w * 0.5), z: Math.round(d * 0.58) };
  const rangeStart = Math.round(d * 0.06);
  const rangeDepth = Math.round(d * 0.1);
  const rangeEnd = rangeStart + rangeDepth;

  // 1. Land: the mainland across the north, a peninsula narrowing to the south.
  for (let z = 0; z < d; z++) {
    const t = z / d;
    const cx = w / 2 + Math.sin(z / k / 23) * w * 0.04 + fbm(0.5, z / k / 30, seed + 7) * w * 0.05;
    const taper = t < 0.25 ? 0.5 : 0.34 * (1 - Math.max(0, (t - 0.72) / 0.24) ** 1.6);
    const hw = w * Math.max(0, taper);
    for (let x = 0; x < w; x++) {
      const edge = hw + fbm(x / k / 14, z / k / 14, seed) * w * 0.07;
      // Keep a sea margin around the peninsula (the mainland may run off the north edge).
      const margin = t >= 0.25 && (x < 2 || x > w - 3 || z > d - 4);
      if (!margin && Math.abs(x - cx) < edge) set(x, z, Cell.Meadow);
    }
  }

  // Smoother coasts: a tile follows most of its neighbours (no one-tile notches or spurs to make cliffs of).
  for (let pass = 0; pass < 2; pass++) {
    const next = cells.slice();
    for (let z = Math.round(d * 0.25); z < d; z++) for (let x = 0; x < w; x++) {
      let land = 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if ((dx || dz) && get(x + dx, z + dz) !== Cell.Sea) land++;
      if (land >= 5) next[idx(x, z)] = Cell.Meadow;
      else if (land <= 3) next[idx(x, z)] = Cell.Sea;
    }
    cells.set(next);
  }

  // 2. The border range, with ragged edges and depth for peak sizes.
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
    if (get(x, z) === Cell.Sea) continue;
    const top = rangeStart + fbm(x / k / 9, 3.3, seed + 11) * 3 * k;
    const bottom = rangeEnd + fbm(x / k / 7, 9.1, seed + 12) * 4 * k;
    if (z >= top && z <= bottom) {
      set(x, z, Cell.Mountain);
      const mid = (top + bottom) / 2, half = (bottom - top) / 2;
      elevation[idx(x, z)] = Math.max(0, 1 - Math.abs(z - mid) / Math.max(1, half));
    } else if (z > bottom && z <= bottom + 3 * k && fbm(x / k / 5, z / k / 5, seed + 13) > -0.1) {
      set(x, z, Cell.Hill);
    }
  }

  // 3. The pass: a 3-wide gap through the range, east of the base.
  const pass = { x: Math.min(w - 4, base.x + Math.round(w * 0.12)), z: Math.round((rangeStart + rangeEnd) / 2) };
  for (let z = 0; z <= rangeEnd + 6; z++) for (let dx = -1; dx <= 1; dx++) {
    const c = get(pass.x + dx, z);
    if (c === Cell.Mountain || c === Cell.Hill) set(pass.x + dx, z, Cell.Pass);
  }

  // 4. Interior hills, lakes and forests.
  for (let z = rangeEnd + Math.round(4 * k); z < d; z++) for (let x = 0; x < w; x++) {
    if (get(x, z) !== Cell.Meadow) continue;
    const h = fbm(x / k / 18, z / k / 18, seed + 21);
    const f = fbm(x / k / 10, z / k / 10, seed + 22);
    if (h > 0.42) set(x, z, Cell.Hill);
    else if (h < -0.45) set(x, z, Cell.Lake);
    else if (f > 0.08) set(x, z, Cell.Forest);
  }
  // The mainland beyond the range is wild forest too.
  for (let z = 0; z < rangeStart + 4; z++) for (let x = 0; x < w; x++) {
    if (get(x, z) === Cell.Meadow && fbm(x / k / 8, z / k / 8, seed + 23) > -0.2) set(x, z, Cell.Forest);
  }

  // No lone hills or puddles: a hill or a lake needs company, or it is meadow.
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
    const c = get(x, z);
    if (c !== Cell.Hill && c !== Cell.Lake) continue;
    let same = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const o = get(x + dx, z + dz);
      if ((dx || dz) && (o === c || (c === Cell.Hill && o === Cell.Mountain))) same++;
    }
    if (same < 3) set(x, z, Cell.Meadow);
  }

  // 5. A river from the range to the sea, west of the base, meandering.
  let rx = base.x - Math.round(w * 0.14);
  // It is born at the foot of the range (a waterfall down its cliff), not in a gorge through it.
  let born = false;
  for (let z = rangeEnd - 1; z < d; z++) {
    if (!born) {
      const here = get(rx, z);
      if (here === Cell.Mountain || here === Cell.Hill) continue;
      born = true;
    }
    rx += Math.round(fbm(rx / k / 6, z / k / 6, seed + 31) * 1.6);
    if (Math.hypot(rx - base.x, z - base.z) < baseR + 4) rx -= 1;
    rx = Math.max(1, Math.min(w - 2, rx));
    const c = get(rx, z);
    if (c === Cell.Sea && z > rangeEnd + 2) break;
    if (c !== Cell.Sea) set(rx, z, Cell.River);
    // Keep the channel continuous when it steps sideways.
    const prev = get(rx, z - 1);
    if (z > rangeEnd && !isWater(prev)) set(rx, z - 1, Cell.River);
  }

  // 6. The base: a round clearing, always dry land, with a ring of meadow.
  for (let z = base.z - baseR - 2; z <= base.z + baseR + 2; z++) for (let x = base.x - baseR - 2; x <= base.x + baseR + 2; x++) {
    const r = Math.hypot(x - base.x, z - base.z);
    if (r <= baseR) set(x, z, Cell.Base);
    else if (r <= baseR + 2 && get(x, z) !== Cell.Sea) set(x, z, Cell.Meadow);
  }

  // 7. Harbor: last dry tile before the sea, heading east from the base.
  let hx = base.x;
  while (hx < w - 1 && get(hx + 1, base.z) !== Cell.Sea) hx++;
  const harbor = { x: hx, z: base.z };

  // 8. Heights: water at 0, the lowlands at 1, hills at 2, the range at 3 (4 at its heart).
  const level = new Uint8Array(w * d);
  for (let i = 0; i < w * d; i++) {
    const c = cells[i] as Cell;
    // The range rises unevenly: a higher step where its heart and the noise agree (no straight terraces).
    const high = (elevation[i] ?? 0) > 0.3 && fbm((i % w) / k / 6, Math.floor(i / w) / k / 6, seed + 51) > 0;
    level[i] = c === Cell.Sea || c === Cell.Lake ? 0 : c === Cell.Hill ? 2 : c === Cell.Mountain ? (high ? 4 : 3) : 1;
  }

  // No saddles: where two diagonal tiles stand higher than the other two of their square, the low ones meet
  // in a point that no cliff can draw (two inner corners touching). The lower of the two low tiles rises.
  const L = (x: number, z: number) => (x < 0 || z < 0 || x >= w || z >= d ? 0 : level[z * w + x]!);
  for (let changed = true, guard = 0; changed && guard < 20; guard++) {
    changed = false;
    for (let z = 0; z + 1 < d; z++) for (let x = 0; x + 1 < w; x++) {
      const a = L(x, z), b = L(x + 1, z), c = L(x, z + 1), e = L(x + 1, z + 1);
      for (const [p, q, lo1, lo2] of [[a, e, [x + 1, z], [x, z + 1]], [b, c, [x, z], [x + 1, z + 1]]] as const) {
        const l1 = L(lo1[0], lo1[1]), l2 = L(lo2[0], lo2[1]);
        if (Math.min(p, q) > Math.max(l1, l2)) {
          // Raise the lower of the two (water stays water: a dry tile rises instead, or none).
          const [tx, tz] = l1 <= l2 ? lo1 : lo2;
          const [ox, oz] = l1 <= l2 ? lo2 : lo1;
          const pick = L(tx, tz) === 0 && L(ox, oz) > 0 ? [ox, oz] : [tx, tz];
          // The camp, the river and the pass stay at the lowlands (buildings, river pieces and the path assume it).
          const kept = (x: number, z: number) => { const k = get(x, z); return k === Cell.Base || k === Cell.River || k === Cell.Pass; };
          if (L(pick[0]!, pick[1]!) === 0 || kept(pick[0]!, pick[1]!)) continue;
          level[pick[1]! * w + pick[0]!] = Math.min(p, q);
          changed = true;
        }
      }
    }
  }

  return { w, d, seed, cells, elevation, level, base, pass, rangeEnd, harbor };
}

/** A tile's height in steps; off the map, the sea's. */
export function levelAt(m: WorldMap, x: number, z: number): number {
  if (x < 0 || z < 0 || x >= m.w || z >= m.d) return 0;
  return m.level[z * m.w + x] ?? 0;
}

export function cellAt(m: WorldMap, x: number, z: number): Cell {
  if (x < 0 || z < 0 || x >= m.w || z >= m.d) return Cell.Sea;
  return m.cells[z * m.w + x] as Cell;
}

const GLYPH: Record<Cell, string> = {
  [Cell.Sea]: '~', [Cell.River]: '=', [Cell.Lake]: 'o', [Cell.Mountain]: '^', [Cell.Hill]: 'n',
  [Cell.Forest]: 'T', [Cell.Meadow]: '.', [Cell.Base]: '#', [Cell.Pass]: '|',
};

/** One character per tile; handy for eyeballing a seed. */
export function toAscii(m: WorldMap, step = 1): string {
  const rows: string[] = [];
  for (let z = 0; z < m.d; z += step) {
    let row = '';
    for (let x = 0; x < m.w; x += step) row += GLYPH[cellAt(m, x, z)];
    rows.push(row);
  }
  return rows.join('\n');
}
