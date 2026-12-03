import * as THREE from 'three';
import type { ModelName, Models } from './models.ts';
import { Cell, cellAt } from './worldgen.ts';
import type { WorldMap } from './worldgen.ts';

export const GROUND_Y = 0.2;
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

export interface Placement { name: ModelName; x: number; z: number; y: number; rot: number; s: number }

/** What stands on each tile: ground pieces, forests, peaks, the camp. Deterministic per map. */
export function decorate(map: WorldMap): Placement[] {
  let s = map.seed * 7919 + 1;
  const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)] as T;
  const quarter = () => Math.floor(rnd() * 4) * Math.PI / 2;
  const out: Placement[] = [];
  const put = (name: ModelName, x: number, z: number, o: Partial<Omit<Placement, 'name' | 'x' | 'z'>> = {}) =>
    out.push({ name, x, z, y: o.y ?? 0, rot: o.rot ?? 0, s: o.s ?? 1 });
  const jitter = () => rnd() * 0.5 - 0.25;

  for (let z = 0; z < map.d; z++) for (let x = 0; x < map.w; x++) {
    const c = cellAt(map, x, z);
    switch (c) {
      case Cell.Sea: case Cell.River: case Cell.Lake:
        break; // the water plane shows through
      case Cell.Mountain: {
        put(pick(['tile-rock', 'tile-hill'] as const), x, z, { rot: quarter() });
        const e = map.elevation[z * map.w + x] ?? 0;
        if (rnd() < 0.3 + 0.4 * e) {
          put(pick(['rock_tallA', 'rock_tallB'] as const), x + jitter(), z + jitter(), { y: GROUND_Y, s: 1.4 + e * 2.6 + rnd() * 0.6, rot: rnd() * 6.28 });
        }
        break;
      }
      case Cell.Hill:
        put('tile-hill', x, z, { rot: quarter() });
        if (rnd() < 0.12) put(pick(['rock_tallG', 'rock_tallD'] as const), x + jitter(), z + jitter(), { y: GROUND_Y, s: 0.8 + rnd() * 0.6, rot: rnd() * 6.28 });
        break;
      case Cell.Forest:
        put(pick(['tile-tree-quad', 'tile-tree-quad', 'tile-tree-double', 'tile-tree'] as const), x, z, { rot: quarter() });
        break;
      case Cell.Pass:
        put('tile-straight', x, z);
        break;
      case Cell.Base:
        put('tile', x, z);
        break;
      case Cell.Meadow: {
        put('tile', x, z);
        const r = rnd();
        if (r < 0.18) put(pick(['tree_pineTallA', 'tree_pineRoundC', 'tree_default', 'tree_oak'] as const), x + jitter(), z + jitter(), { y: GROUND_Y, s: 0.5, rot: rnd() * 6.28 });
        else if (r < 0.28) put(pick(['flower_yellowA', 'flower_redA', 'plant_bush'] as const), x, z, { y: GROUND_Y, s: 0.7, rot: rnd() * 6.28 });
        break;
      }
    }
  }
  // The agents' camp, just south of the base centre.
  const b = map.base;
  put('tent_detailedOpen', b.x - 1, b.z + 1, { y: GROUND_Y, s: 0.6, rot: 0.3 });
  put('campfire_logs', b.x, b.z + 1, { y: GROUND_Y, s: 0.9 });
  put('log_stack', b.x + 3, b.z + 3, { y: GROUND_Y, s: 0.5, rot: 1.2 });
  return out;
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
    const base = new THREE.Matrix4().compose(layout.abs(p.x, p.z, p.y), q.setFromAxisAngle(up, p.rot), scale.setScalar(p.s));
    for (const part of ps) {
      const gk = `${part.material.uuid}|${attributeSignature(part.geometry)}`;
      let group = chunk.get(gk);
      if (!group) { group = { material: part.material, items: [] }; chunk.set(gk, group); }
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

/** One plane for sea, rivers and lakes: water tiles simply have no ground on top. */
export function waterPlane(layout: Layout): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(layout.map.w + 80, layout.map.d + 80);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#3b7db3', roughness: 0.35, metalness: 0 }));
  mesh.position.y = 0.06;
  mesh.receiveShadow = true;
  return mesh;
}
