import * as THREE from 'three';
import type { ModelName, Models } from './models.ts';
import { Cell, cellAt, fbm, levelAt } from './worldgen.ts';
import type { WorldMap } from './worldgen.ts';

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
export interface Placement { name: ModelName; x: number; z: number; y: number; rot: number; s: number; sy?: number; sz?: number; debugColor?: number }

// The four sides, as offsets. Kenney's pieces face +z at rotation 0; a rotation
// by θ turns +z into (sin θ, cos θ).
type Dir = readonly [number, number];
const SIDES: readonly Dir[] = [[0, 1], [1, 0], [0, -1], [-1, 0]];

/**
 * Ground pieces for paths and rivers, by the sides they open to at rotation 0
 * (+z, +x, -z, -x as bits 1, 2, 4, 8). Read from the models' geometry.
 */
const STRAIGHT = 1 | 4, BEND = 1 | 2, END = 1, SPLIT = 1 | 2 | 8, CROSS = 15;
function channel(open: number, kind: 'river' | 'path'): { name: ModelName; rot: number } | undefined {
  const pieces: [number, ModelName][] = kind === 'river'
    ? [[STRAIGHT, 'nature/ground_riverStraight'], [BEND, 'nature/ground_riverBend'], [END, 'nature/ground_riverEnd'], [SPLIT, 'nature/ground_riverSplit'], [CROSS, 'nature/ground_riverCross']]
    : [[STRAIGHT, 'nature/ground_pathStraight'], [BEND, 'nature/ground_pathBend'], [END, 'nature/ground_pathEnd'], [SPLIT, 'nature/ground_pathCross'], [CROSS, 'nature/ground_pathCross']];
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
 * What stands on each tile, deterministic per map: Kenney's Nature Kit pieces
 * for rivers and the pass's path, and what grows. The ground itself (tops,
 * cliffs) is one mesh: landmesh.ts.
 */
export function decorate(map: WorldMap, opts: { kit?: boolean; debug?: string } = {}): Placement[] {
  let seed = map.seed * 7919 + 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)] as T;
  const out: Placement[] = [];
  const put = (name: ModelName, x: number, z: number, o: Partial<Omit<Placement, 'name' | 'x' | 'z'>> = {}) =>
    (opts.debug === 'nowalls' && name.startsWith('nature/cliff_')) || (opts.debug === 'noground' && name.startsWith('nature/ground_')) ? 0 :
    opts.debug === 'colors' && DEBUG_COLORS[name] !== undefined ? out.push({ name, x, z, y: o.y ?? 0, rot: o.rot ?? 0, s: o.s ?? 1, ...(o.sy ? { sy: o.sy } : {}), debugColor: DEBUG_COLORS[name]! }) :
    out.push({ name, x, z, y: o.y ?? 0, rot: o.rot ?? 0, s: o.s ?? 1, ...(o.sy ? { sy: o.sy } : {}), ...(o.sz ? { sz: o.sz } : {}) });
  const jitter = () => rnd() * 0.5 - 0.25;
  const lv = (x: number, z: number) => levelAt(map, x, z);
  const cell = (x: number, z: number) => cellAt(map, x, z);
  // Bare earth (drawn apart, with soft edges: see earthPatches): nothing grows there.
  const dirtAt = (x: number, z: number) => (opts.kit ? earthTile(x, z) : earthField(map, x, z) > 0);
  // Bare earth as whole tiles (?land=kit): where the field says, on plain lowland, and only in patches
  // the kit's path pieces can draw (no tile with grass on two opposite sides: those go back to grass).
  const earth = new Uint8Array(map.w * map.d);
  for (let z = 0; z < map.d; z++) for (let x = 0; x < map.w; x++) earth[z * map.w + x] = earthy(map, x, z) && earthField(map, x, z) > 0 ? 1 : 0;
  const earthTile = (x: number, z: number) => x >= 0 && z >= 0 && x < map.w && z < map.d && earth[z * map.w + x] === 1;
  for (let changed = true; changed;) {
    changed = false;
    for (let z = 0; z < map.d; z++) for (let x = 0; x < map.w; x++) {
      if (!earthTile(x, z)) continue;
      const g = SIDES.map(([dx, dz]) => !earthTile(x + dx, z + dz));
      const n = g.filter(Boolean).length;
      // Grass on two diagonals of an all-earth tile: no piece draws that either.
      const diag = n === 0 ? [[1, 1], [1, -1], [-1, -1], [-1, 1]].filter(([cx, cz]) => !earthTile(x + cx!, z + cz!)).length : 0;
      if (n >= 3 || (g[0] && g[2]) || (g[1] && g[3]) || diag >= 2) { earth[z * map.w + x] = 0; changed = true; }
    }
  }
  /** The path piece for an earth tile, by its grass sides: all earth, one edge, or an outer corner. */
  const earthPiece = (x: number, z: number): { name: ModelName; rot: number } => {
    const g = SIDES.map(([dx, dz]) => !earthTile(x + dx, z + dz));
    const i = g.indexOf(true);
    if (i < 0) {
      // All earth around, but grass on a diagonal: the inner corner (its grass is at (-x, +z) at rotation 0).
      for (const [cx, cz] of [[1, 1], [1, -1], [-1, -1], [-1, 1]] as const) {
        if (!earthTile(x + cx, z + cz)) return { name: 'nature/ground_pathCornerSmall', rot: Math.atan2(cx, cz) - Math.atan2(-1, 1) };
      }
      return { name: 'nature/ground_pathOpen', rot: 0 };
    }
    if (g.filter(Boolean).length === 1) {
      // The edge's grass is at -z at rotation 0.
      const [dx, dz] = SIDES[i]!;
      return { name: 'nature/ground_pathSide', rot: Math.atan2(-dx, -dz) };
    }
    // Two neighbouring grass sides: the corner's grass is at -x and -z at rotation 0.
    const j = g[(i + 1) % 4] ? i : 3;
    const a = SIDES[j]!, b = SIDES[(j + 1) % 4]!;
    return { name: 'nature/ground_pathCorner', rot: Math.atan2(a[0] + b[0], a[1] + b[1]) - Math.atan2(-1, -1) };
  };

  /**
   * Whether the wall on tile (x, z) facing `d` (towards higher ground) is straight rather than bevelled.
   * A bevel needs room: a single step down, onto ground at least a tile deep, below a ledge at least a
   * tile deep. Otherwise (a drop of more than one step, a terrace only a tile deep, or by a river,
   * whose banks it would cover) every layer of it is straight.
   */
  const straightWall = (x: number, z: number, d: Dir) => {
    const own = lv(x, z), next = lv(x + d[0], z + d[1]);
    return next - own > 1 || cell(x, z) === Cell.River || lv(x + 2 * d[0], z + 2 * d[1]) > next || lv(x - d[0], z - d[1]) < own;
  };

  for (let z = 0; z < map.d; z++) for (let x = 0; x < map.w; x++) {
    const l = lv(x, z);
    const c = cell(x, z);

    // The kit's own way (?land=kit, to compare). Its cliff pieces stand on the LOW tile, their flat back
    // against the higher neighbour and their shaped face (rough, with the grass lip) towards this tile.
    if (opts.kit) {
      const hi = SIDES.map(([dx, dz]) => lv(x + dx, z + dz));
      const top = Math.max(...hi, ...SIDES.map((a, i) => { const b = SIDES[(i + 1) % 4]!; return lv(x + a[0] + b[0], z + a[1] + b[1]); }));
      // A piece that sits in the (-x, +z) corner at rotation 0, turned to the corner (cx, cz).
      const corner = (cx: number, cz: number) => Math.atan2(cx, cz) - Math.atan2(-1, 1);
      for (let k = l; k < top; k++) {
        // Cliff pieces sit a hair low: their tops under the ground above (else their earth backs show along the
        // edge as a thin brown line), their feet under the ground below.
        const y = k * STEP - 0.006;
        const walled = SIDES.map(() => false);
        SIDES.forEach((a, i) => {
          const b = SIDES[(i + 1) % 4]!;
          const la = hi[i]!, lb = hi[(i + 1) % 4]!, ld = lv(x + a[0] + b[0], z + a[1] + b[1]);
          const rot = corner(a[0] + b[0], a[1] + b[1]);
          if (la > k && lb > k) {
            // An inner corner joins this tile's own two walls: straight if either of them is.
            const h = Math.min(la, lb);
            const f = straightWall(x, z, a) || straightWall(x, z, b);
            put(!f ? 'nature/cliff_halfCornerInner_rock' : k === h - 1 ? 'nature/cliff_cornerInnerTop_rock' : 'nature/cliff_cornerInner_rock', x, z, { y, rot, ...(f ? { sy: STEP } : {}) });
            walled[i] = walled[(i + 1) % 4] = true;
          } else if (la <= k && lb <= k && ld > k) {
            // An outer corner joins the neighbours' walls (theirs face the diagonal): straight if either of them is.
            const f = straightWall(x + a[0], z + a[1], b) || straightWall(x + b[0], z + b[1], a);
            put(!f ? 'nature/cliff_halfCorner_rock' : k === ld - 1 ? 'nature/cliff_cornerTop_rock' : 'nature/cliff_corner_rock', x, z, { y, rot, ...(f ? { sy: STEP } : {}) });
          }
        });
        SIDES.forEach((d, i) => {
          const h = hi[i]!;
          if (h <= k || walled[i]) return;
          // Where the river is born: the water falls down the cliff behind it.
          const source = c === Cell.River && !SIDES.some(([dx, dz]) => cell(x + dx, z + dz) === Cell.River && dz < 0) && d[1] < 0;
          const f = straightWall(x, z, d);
          // Straight walls are a whole step tall in the kit (halved to one of ours); the top layer has the grass edge.
          const name = source ? 'nature/cliff_waterfall_rock' : !f ? 'nature/cliff_half_rock' : k === h - 1 ? 'nature/cliff_top_rock' : 'nature/cliff_rock';
          put(name, x, z, { y, rot: Math.atan2(d[0], d[1]), ...(source || f ? { sy: STEP } : {}) });
        });
      }
      if (l >= 1 && !(c === Cell.River || (c === Cell.Pass && x === map.pass.x))) {
        const g = earthTile(x, z) ? earthPiece(x, z) : undefined;
        // A touch bigger than a tile: neighbours overlap instead of leaving hairline cracks (each tile has its own
        // transform, and rounding opens gaps along shared edges through which the walls or the sea show).
        put(g?.name ?? 'nature/ground_grass', x, z, { y: l * STEP, rot: g?.rot ?? 0, s: 1.004 });
        // Along each edge down to lower ground, a thin strip of grass over the joint with the cliff below:
        // the kit's cliff tops end in a sliver of earth at the back, which shows from above as a brown line.
        SIDES.forEach((d) => {
          if (lv(x + d[0], z + d[1]) >= l) return;
          put('nature/ground_grass', x + d[0] * 0.5, z + d[1] * 0.5, { y: l * STEP + 0.003, rot: Math.atan2(d[0], d[1]), sz: 0.16 });
        });
      }
    }
    if (l === 0) continue;
    // A tile with lower ground around it sits where the outline wanders (landmesh.ts): nothing stands there.
    let edge = false;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (lv(x + dx, z + dz) < l) edge = true;


    // The top: a river, the pass's path, or ground.
    const y = l * STEP;
    if (c === Cell.River) {
      let open = 0;
      SIDES.forEach(([dx, dz], i) => { const o = cell(x + dx, z + dz); if (o === Cell.River || o === Cell.Sea || o === Cell.Lake) open |= 1 << i; });
      const p = channel(open, 'river') ?? channel(STRAIGHT, 'river')!;
      put(p.name, x, z, { y, rot: p.rot });
    } else if (c === Cell.Pass && x === map.pass.x) {
      let open = 0;
      SIDES.forEach(([dx, dz], i) => { if (dx === 0 && (cell(x, z + dz) === Cell.Pass || lv(x, z + dz) === 1)) open |= 1 << i; });
      const p = channel(open, 'path') ?? channel(STRAIGHT, 'path')!;
      put(p.name, x, z, { y, rot: p.rot });
    }

    // What grows there (the ground itself is landmesh.ts).
    if (edge) continue;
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

/** ?debug=colors: each kind of cliff piece in a colour of its own, to tell which one an artefact is. */
const DEBUG_COLORS: Partial<Record<string, number>> = {
  'nature/cliff_half_rock': 0xff0000, 'nature/cliff_halfCorner_rock': 0xff8800, 'nature/cliff_halfCornerInner_rock': 0xffff00,
  'nature/cliff_top_rock': 0x0000ff, 'nature/cliff_cornerTop_rock': 0x00ffff, 'nature/cliff_cornerInnerTop_rock': 0xff00ff,
  'nature/cliff_rock': 0x000000, 'nature/cliff_corner_rock': 0x888888, 'nature/cliff_cornerInner_rock': 0xffffff,
  'nature/ground_grass': 0x00aa00,
};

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
export function earthPatches(map: WorldMap, layout: Layout): THREE.Mesh {
  // The field at each tile corner; off-limits corners (touching a tile it can't cover) are negative.
  const W = map.w + 1, D = map.d + 1;
  const v = new Float32Array(W * D);
  for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) {
    const ok = earthy(map, i - 1, j - 1) && earthy(map, i, j - 1) && earthy(map, i - 1, j) && earthy(map, i, j);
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
export function buildChunks(models: Models, placements: Placement[], layout: Layout): THREE.Group {
  const parts = new Map<ModelName, Part[]>();
  const chunks = new Map<string, Map<string, { material: THREE.Material; items: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] }>>();
  const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), scale = new THREE.Vector3();

  for (const p of placements) {
    let ps = parts.get(p.name);
    if (!ps) { ps = partsOf(models[p.name]); parts.set(p.name, ps); }
    const key = `${Math.floor(p.x / CHUNK)},${Math.floor(p.z / CHUNK)}`;
    let chunk = chunks.get(key);
    if (!chunk) { chunk = new Map(); chunks.set(key, chunk); }
    const base = new THREE.Matrix4().compose(layout.abs(p.x, p.z, p.y), q.setFromAxisAngle(up, p.rot), scale.set(p.s, p.s * (p.sy ?? 1), p.s * (p.sz ?? 1)));
    for (const part of ps) {
      const material = p.debugColor !== undefined ? debugMaterial(p.debugColor) : part.material;
      const gk = `${material.uuid}|${attributeSignature(part.geometry)}`;
      let group = chunk.get(gk);
      if (!group) { group = { material, items: [] }; chunk.set(gk, group); }
      group.items.push({ geometry: part.geometry, matrix: base.clone().multiply(part.matrix) });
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
      for (const it of items) bm.setMatrixAt(bm.addInstance(ids.get(it.geometry)!), it.matrix);
      bm.perObjectFrustumCulled = false; // the chunk is culled as a whole; skip per-instance work
      bm.sortObjects = false;
      bm.castShadow = true;
      bm.receiveShadow = true;
      bm.computeBoundingBox();
      bm.computeBoundingSphere();
      out.add(bm);
    }
  }
  return out;
}

const debugMats = new Map<number, THREE.Material>();
const debugMaterial = (c: number) => { let m = debugMats.get(c); if (!m) { m = new THREE.MeshStandardMaterial({ color: c, roughness: 1, metalness: 0 }); debugMats.set(c, m); } return m; };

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
