import * as THREE from 'three';
import { Cell, cellAt, fbm, levelAt } from './worldgen.ts';
import type { WorldMap } from './worldgen.ts';

/**
 * The land as one mesh, in the colours of Kenney's Nature Kit: for every
 * height step, a grass top and earth walls down to the step below, with a
 * small grass lip over the edge.
 *
 * Outlines come from marching squares over the tiles' heights, nudged by a
 * little noise: they wander inside the tiles, so coasts and terraces are
 * never straight runs or right angles, and there are no seams between pieces.
 */

export interface LandOpts {
  /** Height of a step. */
  step: number;
  /** Where the lowest walls end (below the water, out of sight). */
  floor: number;
  /** Tiles whose top a kit piece draws (rivers, the pass's path): no top here. */
  covered: (x: number, z: number) => boolean;
  /** Tile → world position. */
  at: (x: number, z: number, y: number) => THREE.Vector3;
}

const srgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
// The kit's own colours.
const GRASS = srgb(0.173, 0.847, 0.722);
const GRASS_HIGH = srgb(0.2, 0.8, 0.64);
const DIRT = srgb(0.886, 0.514, 0.341);
const DIRT_DARK = srgb(0.62, 0.33, 0.21);

const MAX_LEVEL = 4;
/** How far outlines wander from the tile grid (in field units: ±0.5 is a whole tile's say). */
const WOBBLE = 0.32;
const LIP_OUT = 0.07, LIP_DOWN = 0.07;

export function landMesh(map: WorldMap, o: LandOpts): THREE.Mesh {
  const W = map.w + 1;
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  const push = (p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color) => { pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); col.push(c.r, c.g, c.b); };
  const UP = new THREE.Vector3(0, 1, 0);

  // Corners where a kit piece (river) meets the land: they must be land at the lowlands and nothing higher.
  const nearCovered = (i: number, j: number) => o.covered(i - 1, j - 1) || o.covered(i, j - 1) || o.covered(i - 1, j) || o.covered(i, j);
  const isRiverTile = (x: number, z: number) => cellAt(map, x, z) === Cell.River;
  const nearRiver = (i: number, j: number) => isRiverTile(i - 1, j - 1) || isRiverTile(i, j - 1) || isRiverTile(i - 1, j) || isRiverTile(i, j);

  for (let t = 1; t <= MAX_LEVEL; t++) {
    // The field at each tile corner: > 0 inside this step's ground.
    const v = new Float32Array(W * (map.d + 1));
    for (let j = 0; j <= map.d; j++) for (let i = 0; i <= map.w; i++) {
      let s = 0;
      for (const [dx, dz] of [[-1, -1], [0, -1], [-1, 0], [0, 0]] as const) s += levelAt(map, i + dx, j + dz) >= t ? 0.5 : -0.5;
      s /= 4;
      // A mixed corner wanders; one with all four tiles alike stays put.
      if (Math.abs(s) < 0.5) s += fbm(i * 0.9, j * 0.9, map.seed + 61 + t * 7) * WOBBLE * 2;
      if (nearCovered(i, j) || nearRiver(i, j)) s = t === 1 ? Math.max(s, 0.3) : Math.min(s, -0.3);
      v[j * W + i] = s;
    }
    const y = t * o.step;
    const bottom = t === 1 ? o.floor : (t - 1) * o.step;
    const grass = t >= 3 ? GRASS_HIGH : GRASS;

    for (let z = 0; z < map.d; z++) for (let x = 0; x < map.w; x++) {
      const cs: [number, number, number][] = [[x - 0.5, z - 0.5, v[z * W + x]!], [x + 0.5, z - 0.5, v[z * W + x + 1]!], [x + 0.5, z + 0.5, v[(z + 1) * W + x + 1]!], [x - 0.5, z + 0.5, v[(z + 1) * W + x]!]];
      if (cs.every((c) => c[2] <= 0)) continue;
      // The square's part inside (Sutherland–Hodgman against the field, cut where it crosses zero).
      const poly: { p: [number, number]; cut: boolean }[] = [];
      for (let k = 0; k < 4; k++) {
        const a = cs[k]!, b = cs[(k + 1) % 4]!;
        if (a[2] > 0) poly.push({ p: [a[0], a[1]], cut: false });
        if ((a[2] > 0) !== (b[2] > 0)) {
          const f = a[2] / (a[2] - b[2]);
          poly.push({ p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], cut: true });
        }
      }
      // Top (fan; the polygon goes around the square, so wound for an upward face when reversed).
      if (!(t === 1 && o.covered(x, z))) {
        for (let k = 1; k + 1 < poly.length; k++) {
          for (const q of [poly[0]!, poly[k + 1]!, poly[k]!]) push(o.at(q.p[0], q.p[1], y), UP, grass);
        }
      }
      // Walls: between two consecutive cut points runs the outline.
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k]!, b = poly[(k + 1) % poly.length]!;
        if (!a.cut || !b.cut || poly.length < 3) continue;
        // Going a → b around the square (corners in the order (-,-) (+,-) (+,+) (-,+)), inside is at (-dz, dx): the wall faces (dz, -dx).
        const dx = b.p[0] - a.p[0], dz = b.p[1] - a.p[1];
        const len = Math.hypot(dx, dz);
        if (len < 1e-4) continue;
        const n = new THREE.Vector3(dz / len, 0, -dx / len);
        const a0 = o.at(a.p[0], a.p[1], bottom), b0 = o.at(b.p[0], b.p[1], bottom);
        const a1 = o.at(a.p[0], a.p[1], y), b1 = o.at(b.p[0], b.p[1], y);
        push(a0, n, DIRT_DARK); push(b1, n, DIRT); push(b0, n, DIRT_DARK);
        push(a0, n, DIRT_DARK); push(a1, n, DIRT); push(b1, n, DIRT);
        // The grass lip: a little sloped band out over the wall.
        const out = n.clone().multiplyScalar(LIP_OUT);
        const a2 = a1.clone().add(out).setY(y - LIP_DOWN), b2 = b1.clone().add(out).setY(y - LIP_DOWN);
        const ln = n.clone().add(new THREE.Vector3(0, 1, 0)).normalize();
        push(a1, ln, grass); push(b1, ln, grass); push(b2, ln, grass);
        push(a1, ln, grass); push(b2, ln, grass); push(a2, ln, grass);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
