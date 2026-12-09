/**
 * The map's tile levels as one continuous height field, which landmesh.ts
 * meshes and decorations stand on.
 *
 * Each tile keeps a flat core at its level; between two tiles the height runs
 * along a straight ramp within EDGE of their border, so a feature one tile wide
 * (a corridor between two terraces) still has a flat floor. The levels are read
 * through a little domain warping, so terrace edges wander instead of following
 * the grid. Rivers are channels down to the water.
 *
 * Pure: no three.js, testable in Node.
 */
import { Cell, cellAt, fbm, levelAt } from './worldgen.ts';
import type { WorldMap } from './worldgen.ts';

export interface HeightField {
  /** Samples per tile. */
  res: number;
  /** Grid size in samples: (map.w * res + 1) × (map.d * res + 1). Sample (i, j) is at tile (i / res - 0.5, j / res - 0.5). */
  cols: number;
  rows: number;
  /** Height in steps: whole steps on terraces (exactly), at least SNAP off them on slopes. */
  height: Float32Array;
}

/** How far terrace edges wander, in tiles. */
const WARP = 0.35;
/** Half the width of the slope between two tiles, in tiles. */
export const EDGE = 0.3;
/** The ground under the pass's path: a little lower than the lowlands (and drawn as earth). */
export const PATH_DIP = 0.85;

/**
 * Near a whole step is on it: the foot and the top of a slope then fall exactly between two samples, and
 * no triangle can be "barely sloped" there (a mesher bridging the foot would break its max error).
 * Every sample is either on a terrace or clearly on the slope.
 */
export const SNAP = 0.12;
const snap = (s: number) => (Math.abs(s - Math.round(s)) < SNAP ? Math.round(s) : s);

/**
 * A straight ramp with sharp knees, not a smoothstep: eased ends are nearly flat, and a mesher bridges
 * them with long slivers reaching out over the flats.
 */
const ramp = (t: number) => Math.min(1, Math.max(0, (t - 0.5 + EDGE) / (2 * EDGE)));

export function heightField(map: WorldMap, res = 6): HeightField {
  const cols = map.w * res + 1, rows = map.d * res + 1;
  const height = new Float32Array(cols * rows);
  // Rivers are water here: a channel down to the water plane.
  const lv = (x: number, z: number) => (cellAt(map, x, z) === Cell.River ? 0 : levelAt(map, x, z));
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const x = i / res - 0.5, z = j / res - 0.5;
    // The tile this sample belongs to (on a border, the one to the low side).
    const tx = Math.min(map.w - 1, Math.round(x)), tz = Math.min(map.d - 1, Math.round(z));
    const c = cellAt(map, tx, tz);
    const near = (r: number) => Math.abs(x - tx) < r && Math.abs(z - tz) < r;
    // Domain warping: read the levels a little off to the side.
    const wx = x + fbm(x * 0.3, z * 0.3, map.seed + 71) * WARP * 2;
    const wz = z + fbm(x * 0.3, z * 0.3, map.seed + 73) * WARP * 2;
    const x0 = Math.floor(wx), z0 = Math.floor(wz);
    const fx = ramp(wx - x0), fz = ramp(wz - z0);
    const top = lv(x0, z0) + (lv(x0 + 1, z0) - lv(x0, z0)) * fx;
    const bot = lv(x0, z0 + 1) + (lv(x0 + 1, z0 + 1) - lv(x0, z0 + 1)) * fx;
    let s = top + (bot - top) * fz;
    // The camp and the pass stay at the lowlands (buildings and the path pieces assume it).
    if (c === Cell.Base || c === Cell.Pass) s = 1;
    // Water tiles stay water, at least around their centre.
    else if (c === Cell.Sea || c === Cell.Lake || (c === Cell.River && near(0.35))) s = Math.min(s, 0.45);
    // A dry tile never sinks under the water at its centre.
    else if (c !== Cell.River && near(0.3)) s = Math.max(s, lv(tx, tz) - 0.45);
    // Under the path's own pieces, a little lower than them (they lie on top).
    height[j * cols + i] = c === Cell.Pass && tx === map.pass.x && near(0.49) ? PATH_DIP : snap(s);
  }
  return { res, cols, rows, height };
}

/** Height in steps under a tile position (nearest sample). */
export function heightAt(f: HeightField, x: number, z: number): number {
  const i = Math.max(0, Math.min(f.cols - 1, Math.round((x + 0.5) * f.res)));
  const j = Math.max(0, Math.min(f.rows - 1, Math.round((z + 0.5) * f.res)));
  return f.height[j * f.cols + i]!;
}
