import * as THREE from 'three';
import Delatin from 'delatin';
import { PATH_DIP, SNAP } from './heightfield.ts';
import type { HeightField } from './heightfield.ts';

/**
 * The land as one mesh: the height field (heightfield.ts) approximated by
 * delatin (Garland–Heckbert) with as few triangles as MAX_ERROR allows,
 * flat-shaded, one solid colour per triangle, in the Nature Kit's colours.
 * Along the map's border a skirt of earth runs down below the water, so land
 * that runs off the map ends in a cliff, not in a hole.
 */

export interface LandOpts {
  /** Height of a step. */
  step: number;
  /** Where the lowest ground (and the skirt) ends: below the water. */
  floor: number;
  /** Tile → world position. */
  at: (x: number, z: number, y: number) => THREE.Vector3;
}

/** Most a triangle may stray from the field, in steps. */
const MAX_ERROR = 0.04;

const srgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
const GRASS = srgb(0.173, 0.847, 0.722);
const GRASS_HIGH = srgb(0.2, 0.8, 0.64);
const DIRT = srgb(0.886, 0.514, 0.341);
const SAND = srgb(0.93, 0.8, 0.6);

/** Steps → world height: whole steps from the lowlands up, the shore sloping down to the floor below the water. */
// A hair under the path pieces that lie on the lowlands.
const worldY = (h: number, o: LandOpts) => (h < 1 ? o.floor + h * (o.step - o.floor) : h * o.step) - 0.01;

/**
 * One solid colour per triangle, from its corners' heights (no blending between corners, so nothing
 * smears across the flats and every change of colour falls on a triangle edge, as in the flat shading):
 * sand under the water; earth if it spans more than FLAT of a step (a slope) or lies between two terrace
 * heights (a ledge partway up a slope); grass otherwise.
 */
// Between 0 (a terrace) and SNAP (the least a sample on a slope is off one): see heightfield.ts.
const FLAT = SNAP / 2;
function triangleColour(ha: number, hb: number, hc: number): THREE.Color {
  const max = Math.max(ha, hb, hc), min = Math.min(ha, hb, hc);
  if (max < 0.85) return SAND;
  const dip = Math.fround(PATH_DIP);
  if ((ha === dip || hb === dip || hc === dip) && max - min <= 0.2) return DIRT;
  if (max - min > FLAT) return DIRT;
  const mean = (ha + hb + hc) / 3;
  if (Math.abs(mean - Math.round(mean)) > 0.05) return DIRT;
  return Math.round(mean) >= 3 ? GRASS_HIGH : GRASS;
}

export function landMesh(f: HeightField, o: LandOpts): THREE.Mesh {
  const tin = new Delatin(f.height, f.cols, f.rows);
  tin.run(MAX_ERROR);
  const { coords, triangles } = tin;
  const count = triangles.length / 3;
  const H = (k: number) => f.height[coords[2 * k + 1]! * f.cols + coords[2 * k]!]!;
  const colours = Array.from({ length: count }, (_, i) => triangleColour(H(triangles[3 * i]!), H(triangles[3 * i + 1]!), H(triangles[3 * i + 2]!)));

  // Triangles by their edges: for neighbours, and to find the border (an edge with one triangle).
  const byEdge = new Map<number, number[]>();
  const edgeKey = (p: number, q: number) => (p < q ? p * 1e7 + q : q * 1e7 + p);
  for (let i = 0; i < count; i++) for (let e = 0; e < 3; e++) {
    const key = edgeKey(triangles[3 * i + e]!, triangles[3 * i + (e + 1) % 3]!);
    const list = byEdge.get(key);
    if (list) list.push(i); else byEdge.set(key, [i]);
  }

  // No lone triangles: one whose three neighbours are all earth (or all grass) takes their colour.
  // Any threshold leaves a few, at the edge of a slope, whose corners happen to lie close together.
  const isGrass = (c: THREE.Color) => c === GRASS || c === GRASS_HIGH;
  const flipped = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const own = colours[i]!;
    if (own !== DIRT && !isGrass(own)) continue;
    const nb: THREE.Color[] = [];
    for (let e = 0; e < 3; e++) {
      const other = byEdge.get(edgeKey(triangles[3 * i + e]!, triangles[3 * i + (e + 1) % 3]!))!.find((j) => j !== i);
      if (other !== undefined) nb.push(colours[other]!);
    }
    if (nb.length < 3) continue;
    if (isGrass(own) && nb.every((c) => c === DIRT)) { colours[i] = DIRT; flipped[i] = 1; }
    else if (own === DIRT && nb.every(isGrass)) { colours[i] = nb[0]!; flipped[i] = 1; }
  }

  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  const push = (p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color) => { pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); col.push(c.r, c.g, c.b); };
  // For the long-press report (world3d.ts): each triangle's corners (tile x, z, height in steps).
  const corners = new Float32Array(count * 9);
  const vert = (k: number) => {
    const x = coords[2 * k]! / f.res - 0.5, z = coords[2 * k + 1]! / f.res - 0.5, h = H(k);
    return { p: o.at(x, z, worldY(h, o)), x, z, h };
  };
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    let a = vert(triangles[3 * i]!), b = vert(triangles[3 * i + 1]!);
    const c = vert(triangles[3 * i + 2]!);
    n.crossVectors(e1.subVectors(b.p, a.p), e2.subVectors(c.p, a.p));
    if (n.y < 0) { [a, b] = [b, a]; n.negate(); }
    n.normalize();
    [a, b, c].forEach((v, k) => corners.set([v.x, v.z, v.h], i * 9 + k * 3));
    // Flat-shaded and flat-coloured (one normal, one colour per face).
    for (const v of [a, b, c]) push(v.p, n, colours[i]!);
  }

  // The skirt: down from every border edge to the floor, facing out of the map.
  const maxI = f.cols - 1, maxJ = f.rows - 1;
  for (const [key, tris] of byEdge) {
    if (tris.length !== 1) continue;
    const p = Math.floor(key / 1e7), q = key % 1e7;
    const gi = coords[2 * p]!, gj = coords[2 * p + 1]!, hi = coords[2 * q]!, hj = coords[2 * q + 1]!;
    const out = gi === 0 && hi === 0 ? [-1, 0] : gi === maxI && hi === maxI ? [1, 0] : gj === 0 && hj === 0 ? [0, -1] : gj === maxJ && hj === maxJ ? [0, 1] : undefined;
    if (!out) continue;
    const a = vert(p), b = vert(q);
    if (a.h < 0.85 && b.h < 0.85) continue; // under the water: nobody sees it
    const sn = new THREE.Vector3(out[0], 0, out[1]);
    let a1 = a.p, b1 = b.p;
    let a0 = o.at(a.x, a.z, o.floor), b0 = o.at(b.x, b.z, o.floor);
    // Wound to face `sn`.
    if (n.crossVectors(e1.subVectors(b1, a1), e2.subVectors(a0, a1)).dot(sn) < 0) { [a1, b1] = [b1, a1]; [a0, b0] = [b0, a0]; }
    push(a1, sn, DIRT); push(b1, sn, DIRT); push(a0, sn, DIRT);
    push(b1, sn, DIRT); push(b0, sn, DIRT); push(a0, sn, DIRT);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // face (a raycast's faceIndex; the skirt's are past `count`) → what the long-press report says about it.
  mesh.userData['probe'] = (face: number) => face >= count ? { triangle: face, skirt: true } : {
    triangle: face,
    corners: [0, 1, 2].map((k) => ({ x: +corners[face * 9 + k * 3]!.toFixed(3), z: +corners[face * 9 + k * 3 + 1]!.toFixed(3), h: +corners[face * 9 + k * 3 + 2]!.toFixed(3) })),
    colour: colours[face] === DIRT ? 'earth' : isGrass(colours[face]!) ? 'grass' : colours[face] === SAND ? 'sand' : 'other',
    flipped: flipped[face] === 1,
  };
  return mesh;
}
