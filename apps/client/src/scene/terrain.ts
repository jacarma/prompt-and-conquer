import * as THREE from 'three';
import type { ModelName, Models } from './models.ts';
import { Cell, cellAt, fbm, levelAt } from '@pac/protocol';
import type { WorldMap } from '@pac/protocol';
import { heightAt } from './heightfield.ts';
import type { HeightField } from './heightfield.ts';

/** Height of one terrain step (a cliff piece is 1 tall: scaled to this). */
export const STEP = 0.5;
/** The lowlands, where the base, its buildings and the ports stand: one step up. */
export const GROUND_Y = STEP;
/** The sea and lakes: a little below the lowlands (walls go on below it, out of sight). */
export const WATER_Y = STEP - 0.2;
/** Chunk size in tiles: each chunk is culled as a whole. */
export const CHUNK = 16;

/**
 * Converts tiles to world positions. Absolute tiles index the map; relative
 * tiles (what game events use) are offsets from the base, so the backend never
 * needs to know how the map was generated.
 */
export class Layout {
  readonly map: WorldMap;
  constructor(map: WorldMap) { this.map = map; }
  abs(x: number, z: number, y = GROUND_Y): THREE.Vector3 {
    return new THREE.Vector3(x - (this.map.w - 1) / 2, y, z - (this.map.d - 1) / 2);
  }
  rel(x: number, z: number, y = GROUND_Y): THREE.Vector3 {
    return this.abs(this.map.base.x + x, this.map.base.z + z, y);
  }
  /** Half extents of the map in world units, for clamping the camera. */
  get half() { return { x: this.map.w / 2, z: this.map.d / 2 }; }
}

/** `sy`: vertical scale on top of `s`. */
/** `sy`, `sz`: extra scales along the piece's own height and depth (before turning it). */
export interface Placement { name: ModelName; x: number; z: number; y: number; rot: number; s: number; sy?: number; sz?: number }

// The four sides, as offsets. Kenney's pieces face +z at rotation 0; a rotation
// by θ turns +z into (sin θ, cos θ).
type Dir = readonly [number, number];
const SIDES: readonly Dir[] = [[0, 1], [1, 0], [0, -1], [-1, 0]];

/**
 * Ground pieces for the path, by the sides they open to at rotation 0
 * (+z, +x, -z, -x as bits 1, 2, 4, 8). Read from the models' geometry.
 */
const STRAIGHT = 1 | 4, BEND = 1 | 2, END = 1, SPLIT = 1 | 2 | 8, CROSS = 15;
function channel(open: number): { name: ModelName; rot: number } | undefined {
  const pieces: [number, ModelName][] = [[STRAIGHT, 'nature/ground_pathStraight'], [BEND, 'nature/ground_pathBend'], [END, 'nature/ground_pathEnd'], [SPLIT, 'nature/ground_pathCross'], [CROSS, 'nature/ground_pathCross']];
  for (const [mask, name] of pieces) {
    let m = mask;
    for (let q = 0; q < 4; q++) {
      // Each quarter turn moves every opening one side on: +z → +x → -z → -x.
      if (m === open) return { name, rot: q * Math.PI / 2 };
      m = ((m << 1) | (m >> 3)) & 15;
    }
  }
  return undefined;
}

/**
 * What stands on the land, deterministic per map: the path through the pass
 * (Kenney's Nature Kit pieces) and what grows. The ground itself is one mesh
 * (landmesh.ts); rivers are its own channels.
 *
 * Things stand where the height field (heightfield.ts) has a terrace under
 * them, at its height: never in water or on a slope (the field's channels and
 * slopes wander off the tile grid).
 */
export function decorate(map: WorldMap, field: HeightField): Placement[] {
  let seed = map.seed * 7919 + 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)] as T;
  const out: Placement[] = [];
  const put = (name: ModelName, x: number, z: number, o: Partial<Omit<Placement, 'name' | 'x' | 'z'>> = {}) => {
    let y = o.y ?? 0;
    // The path lies on its own strip; everything else on a terrace, at its height.
    if (!name.startsWith('nature/ground_path')) {
      const h = heightAt(field, x, z);
      if (h < 1 || h !== Math.round(h)) return;
      y = h * STEP;
    }
    out.push({ name, x, z, y, rot: o.rot ?? 0, s: o.s ?? 1, ...(o.sy ? { sy: o.sy } : {}), ...(o.sz ? { sz: o.sz } : {}) });
  };
  const jitter = () => rnd() * 0.5 - 0.25;
  const lv = (x: number, z: number) => levelAt(map, x, z);
  const cell = (x: number, z: number) => cellAt(map, x, z);
  // Bare earth (drawn apart, with soft edges: see earthPatches): nothing grows there.
  const dirtAt = (x: number, z: number) => earthField(map, x, z) > 0;

  for (let z = 0; z < map.d; z++) for (let x = 0; x < map.w; x++) {
    const l = lv(x, z);
    const c = cell(x, z);

    if (l === 0) continue;

    // The pass's path.
    const y = l * STEP;
    if (c === Cell.Pass && x === map.pass.x) {
      let open = 0;
      SIDES.forEach(([dx, dz], i) => { if (dx === 0 && (cell(x, z + dz) === Cell.Pass || lv(x, z + dz) === 1)) open |= 1 << i; });
      const p = channel(open) ?? channel(STRAIGHT)!;
      put(p.name, x, z, { y, rot: p.rot });
    }

    // What grows there (the ground itself is landmesh.ts).
    switch (c) {
      case Cell.Mountain: {
        const e = map.elevation[z * map.w + x] ?? 0;
        const r = rnd();
        if (r < 0.15 + 0.15 * e) put(pick(['nature/stone_tallA', 'nature/stone_tallC', 'nature/stone_tallF'] as const), x + jitter(), z + jitter(), { y, s: 0.5 + e * 0.5 + rnd() * 0.3, rot: rnd() * 6.28 });
        else if (r < 0.55) put(pick(['nature/tree_pineSmallA', 'nature/tree_pineTallB', 'nature/tree_pineTallA'] as const), x + jitter(), z + jitter(), { y, s: 0.5 + rnd() * 0.2, rot: rnd() * 6.28 });
        else if (r < 0.65) put(pick(['nature/stone_smallA', 'nature/stone_smallC'] as const), x + jitter(), z + jitter(), { y, s: 0.8, rot: rnd() * 6.28 });
        break;
      }
      case Cell.Hill: {
        const r = rnd();
        if (r < 0.15) put(pick(['nature/rock_tallA', 'nature/rock_tallC', 'nature/rock_smallA', 'nature/rock_smallB'] as const), x + jitter(), z + jitter(), { y, s: 0.5 + rnd() * 0.3, rot: rnd() * 6.28 });
        else if (r < 0.45) put(pick(['nature/tree_pineTallA', 'nature/tree_pineRoundA', 'nature/tree_cone'] as const), x + jitter(), z + jitter(), { y, s: 0.5 + rnd() * 0.2, rot: rnd() * 6.28 });
        break;
      }
      case Cell.Forest: {
        const trees = 1 + Math.floor(rnd() * 3);
        for (let t = 0; t < trees; t++) {
          put(pick(['nature/tree_default', 'nature/tree_oak', 'nature/tree_detailed', 'nature/tree_fat', 'nature/tree_pineTallA', 'nature/tree_pineRoundA', 'nature/tree_plateau'] as const),
            x + (rnd() - 0.5) * 0.7, z + (rnd() - 0.5) * 0.7, { y, s: 0.45 + rnd() * 0.25, rot: rnd() * 6.28 });
        }
        break;
      }
      case Cell.Meadow: {
        const r = rnd();
        if (dirtAt(x, z)) { if (r < 0.1) put(pick(['nature/rock_smallC', 'nature/stump_round'] as const), x + jitter(), z + jitter(), { y, s: 0.6, rot: rnd() * 6.28 }); break; }
        if (r < 0.1) put(pick(['nature/tree_default', 'nature/tree_oak', 'nature/tree_cone'] as const), x + jitter(), z + jitter(), { y, s: 0.45 + rnd() * 0.2, rot: rnd() * 6.28 });
        else if (r < 0.3) put(pick(['nature/grass', 'nature/grass_large', 'nature/flower_purpleA', 'nature/flower_yellowB', 'nature/plant_bushLarge', 'nature/rock_smallC', 'nature/mushroom_red', 'nature/stump_round'] as const), x + jitter(), z + jitter(), { y, s: 0.6 + rnd() * 0.3, rot: rnd() * 6.28 });
        break;
      }
      default:
        break;
    }
  }
  // Just south of the base centre stands the townhall ship (world3d.ts); a woodpile by it.
  const b = map.base;
  put('log_stack', b.x + 3, b.z + 3, { y: GROUND_Y, s: 0.5, rot: 1.2 });
  return out;
}

// --- bare earth ------------------------------------------------------------

/** Tiles bare earth can cover: flat lowland meadow or the camp, not next to a cliff. */
function earthy(map: WorldMap, x: number, z: number): boolean {
  const c = cellAt(map, x, z);
  if (c !== Cell.Meadow && c !== Cell.Base) return false;
  return SIDES.every(([dx, dz]) => levelAt(map, x + dx, z + dz) === 1) && levelAt(map, x, z) === 1;
}

/**
 * Where the ground is bare, as a continuous field (> 0: earth), in tile
 * coordinates: the camp's round clearing, and patches in the meadows.
 */
export function earthField(map: WorldMap, x: number, z: number): number {
  const camp = 5.6 - Math.hypot(x - map.base.x, z - map.base.z);
  const patch = (fbm(x / 3, z / 3, map.seed + 41) - 0.3) * 4;
  return Math.max(camp, patch);
}

/**
 * The bare earth as one flat mesh over the grass, with soft edges: marching
 * squares over the field at the tiles' corners, cut where the field crosses
 * zero (so its outline curves, never in right angles).
 */
export function earthPatches(map: WorldMap, layout: Layout, field: HeightField): THREE.Mesh {
  // The field at each tile corner; off-limits corners (touching a tile it can't cover) are negative.
  const W = map.w + 1, D = map.d + 1;
  const v = new Float32Array(W * D);
  for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) {
    const ok = earthy(map, i - 1, j - 1) && earthy(map, i, j - 1) && earthy(map, i - 1, j) && earthy(map, i, j)
      // and the land really is the lowlands there (its edges wander off the tiles).
      && heightAt(field, i - 0.5, j - 0.5) === 1;
    v[j * W + i] = ok ? earthField(map, i - 0.5, j - 0.5) : -1;
  }
  const pos: number[] = [];
  const y = GROUND_Y + 0.003;
  for (let z = 0; z < map.d; z++) for (let x = 0; x < map.w; x++) {
    // The tile's corners, around: (-,-) (+,-) (+,+) (-,+).
    const cs: [number, number, number][] = [[x - 0.5, z - 0.5, v[z * W + x]!], [x + 0.5, z - 0.5, v[z * W + x + 1]!], [x + 0.5, z + 0.5, v[(z + 1) * W + x + 1]!], [x - 0.5, z + 0.5, v[(z + 1) * W + x]!]];
    if (cs.every((c) => c[2] <= 0)) continue;
    // The part of the square where the field is positive (edges cut where it crosses zero).
    const poly: [number, number][] = [];
    for (let k = 0; k < 4; k++) {
      const a = cs[k]!, b = cs[(k + 1) % 4]!;
      if (a[2] > 0) poly.push([a[0], a[1]]);
      if ((a[2] > 0) !== (b[2] > 0)) {
        const t = a[2] / (a[2] - b[2]);
        poly.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    for (let k = 1; k + 1 < poly.length; k++) {
      for (const p of [poly[0]!, poly[k + 1]!, poly[k]!]) {
        const w = layout.abs(p[0], p[1], y);
        pos.push(w.x, w.y, w.z);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: DIRT, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  mesh.receiveShadow = true;
  return mesh;
}

// --- rendering ---------------------------------------------------------------

interface Part { geometry: THREE.BufferGeometry; material: THREE.Material; matrix: THREE.Matrix4 }

/** A model's meshes with their transforms relative to the model root. */
function partsOf(root: THREE.Object3D): Part[] {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const parts: Part[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return;
    let geometry = o.geometry as THREE.BufferGeometry;
    if (!geometry.index) {
      // BatchedMesh needs every geometry indexed alike.
      geometry = geometry.clone();
      geometry.setIndex([...Array(geometry.getAttribute('position').count).keys()]);
    }
    parts.push({ geometry, material: o.material as THREE.Material, matrix: inv.clone().multiply(o.matrixWorld) });
  });
  return parts;
}

function attributeSignature(g: THREE.BufferGeometry): string {
  return Object.keys(g.attributes).sort().map((k) => {
    const a = g.getAttribute(k) as THREE.BufferAttribute;
    return `${k}:${a.itemSize}:${a.array.constructor.name}:${a.normalized}`;
  }).join(',');
}

/**
 * Builds the static world as chunks. Each chunk holds one BatchedMesh per
 * material: geometry is stored once per chunk, every instance shares it, and
 * chunks off screen are culled whole. Cost per frame depends on what is
 * visible, not on the size of the map.
 */
/** A placed prop, to hide later: where it stands (absolute tiles) and its instances in the chunks. */
export interface Prop { x: number; z: number; ids: [THREE.BatchedMesh, number][] }

export function buildChunks(models: Models, placements: Placement[], layout: Layout): { obj: THREE.Group; props: Prop[] } {
  const parts = new Map<ModelName, Part[]>();
  const chunks = new Map<string, Map<string, { material: THREE.Material; items: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; prop: Prop }[] }>>();
  const props: Prop[] = [];
  const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), scale = new THREE.Vector3();

  for (const p of placements) {
    let ps = parts.get(p.name);
    if (!ps) { ps = partsOf(models[p.name]); parts.set(p.name, ps); }
    const key = `${Math.floor(p.x / CHUNK)},${Math.floor(p.z / CHUNK)}`;
    let chunk = chunks.get(key);
    if (!chunk) { chunk = new Map(); chunks.set(key, chunk); }
    const prop: Prop = { x: p.x, z: p.z, ids: [] };
    props.push(prop);
    const base = new THREE.Matrix4().compose(layout.abs(p.x, p.z, p.y), q.setFromAxisAngle(up, p.rot), scale.set(p.s, p.s * (p.sy ?? 1), p.s * (p.sz ?? 1)));
    for (const part of ps) {
      const material = part.material;
      const gk = `${material.uuid}|${attributeSignature(part.geometry)}`;
      let group = chunk.get(gk);
      if (!group) { group = { material, items: [] }; chunk.set(gk, group); }
      group.items.push({ geometry: part.geometry, matrix: base.clone().multiply(part.matrix), prop });
    }
  }

  const out = new THREE.Group();
  for (const chunk of chunks.values()) {
    for (const { material, items } of chunk.values()) {
      const unique = [...new Set(items.map((i) => i.geometry))];
      const vertices = unique.reduce((n, g) => n + g.getAttribute('position').count, 0);
      const indices = unique.reduce((n, g) => n + (g.index?.count ?? 0), 0);
      const bm = new THREE.BatchedMesh(items.length, vertices, indices, material);
      const ids = new Map(unique.map((g) => [g, bm.addGeometry(g)]));
      for (const it of items) {
        const id = bm.addInstance(ids.get(it.geometry)!);
        bm.setMatrixAt(id, it.matrix);
        it.prop.ids.push([bm, id]);
      }
      bm.perObjectFrustumCulled = false; // the chunk is culled as a whole; skip per-instance work
      bm.sortObjects = false;
      bm.castShadow = true;
      bm.receiveShadow = true;
      bm.computeBoundingBox();
      bm.computeBoundingSphere();
      out.add(bm);
    }
  }
  return { obj: out, props };
}

/** The kit's dirt (its paths and cliffs), for bare ground. */
const DIRT = new THREE.Color().setRGB(0.886, 0.514, 0.341, THREE.SRGBColorSpace);

/** One plane for the sea and lakes (rivers bring their own water): water tiles simply have no ground on top. */
export function waterPlane(layout: Layout): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(layout.map.w + 80, layout.map.d + 80);
  geo.rotateX(-Math.PI / 2);
  // The kit's water, a little deeper for the open sea.
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.5, 0.86, 0.96, THREE.SRGBColorSpace), roughness: 0.35, metalness: 0 }));
  mesh.position.y = WATER_Y;
  mesh.receiveShadow = true;
  return mesh;
}
