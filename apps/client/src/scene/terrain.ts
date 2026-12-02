import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ModelName, Models } from './models.ts';

/** Map size in tiles. x grows east, z grows south. */
export const MAP_W = 9;
export const MAP_D = 16;
export const GROUND_Y = 0.2;

/** Tile → world position (tile centre, at ground level unless y is given). */
export function tileToWorld(x: number, z: number, y = GROUND_Y): THREE.Vector3 {
  return new THREE.Vector3(x - (MAP_W - 1) / 2, y, z - (MAP_D - 1) / 2);
}

export interface PlaceOpts { y?: number; rot?: number; s?: number; ox?: number; oz?: number }

export function placeModel(models: Models, name: ModelName, x: number, z: number, o: PlaceOpts = {}): THREE.Object3D {
  const m = models[name].clone(true);
  m.position.copy(tileToWorld(x, z, o.y ?? 0)).add(new THREE.Vector3(o.ox ?? 0, 0, o.oz ?? 0));
  m.rotation.y = o.rot ?? 0;
  m.scale.setScalar(o.s ?? 1);
  return m;
}

/** Where things live on a fresh map. Modules are placed inside BASE by events. */
export const RIVER_X = 6;
export const PATH_Z = 11;
export const isBase = (x: number, z: number) => x >= 1 && x <= 5 && z >= 9 && z <= 13;
export const isMarket = (x: number, z: number) => x >= 7 && z >= 7 && z <= 9;

/**
 * Builds the virgin land: mountains to the north, forests, a river and a
 * crystal field (the unexplored market) across it. Deterministic per seed.
 */
export function buildTerrain(models: Models, seed = 11): THREE.Group {
  const g = new THREE.Group();
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)] as T;
  const add = (n: ModelName, x: number, z: number, o?: PlaceOpts) => g.add(placeModel(models, n, x, z, o));
  const quarter = () => Math.floor(rnd() * 4) * Math.PI / 2;

  for (let z = 0; z < MAP_D; z++) for (let x = 0; x < MAP_W; x++) {
    if (x === RIVER_X) { add('tile-river-straight', x, z); continue; }
    if (z === PATH_Z && x >= 2 && x <= 5) { add(x === 2 ? 'tile-end' : 'tile-straight', x, z, { rot: Math.PI / 2 }); continue; }
    if (z === 0 && x <= 5) {
      add('tile', x, z); add('cliff_block_rock', x, z, { y: GROUND_Y });
      if (rnd() < 0.7) add(pick(['rock_tallA', 'rock_tallC'] as const), x, z, { y: 1.2, s: 0.8, rot: rnd() * 6 });
      continue;
    }
    if (z === 1 && x <= 5) {
      add(pick(['tile-rock', 'tile-hill'] as const), x, z);
      if (rnd() < 0.5) add('rock_tallC', x, z, { y: 0.4, s: 0.6, rot: rnd() * 6, ox: 0.2 });
      continue;
    }
    if (z === 2 && x <= 4) {
      add(x < 2 ? 'tile-hill' : 'tile', x, z);
      if (x >= 2) add('rock_largeA', x, z, { y: GROUND_Y, s: 0.6, rot: rnd() * 6 });
      continue;
    }
    if (isMarket(x, z)) { add('tile-crystal', x, z, { rot: quarter() }); continue; }
    const dense = (x >= 7 && z <= 5) || (x <= 1 && z >= 3 && z <= 8) || z >= 14;
    if (dense && !isBase(x, z)) { add(pick(['tile-tree-quad', 'tile-tree-quad', 'tile-tree-double', 'tile-tree'] as const), x, z, { rot: quarter() }); continue; }
    add('tile', x, z);
    if (isBase(x, z)) continue;
    const r = rnd();
    if (r < 0.3) add(pick(['tree_pineTallA', 'tree_pineRoundC', 'tree_default', 'tree_oak'] as const), x, z, { y: GROUND_Y, s: 0.5, rot: rnd() * 6, ox: rnd() * 0.4 - 0.2, oz: rnd() * 0.4 - 0.2 });
    else if (r < 0.42) add(pick(['flower_yellowA', 'flower_redA', 'plant_bush'] as const), x, z, { y: GROUND_Y, s: 0.7, rot: rnd() * 6 });
  }
  // The agents' camp
  add('tent_detailedOpen', 2, 12, { y: GROUND_Y, s: 0.6, rot: 0.3 });
  add('campfire_logs', 3, 12, { y: GROUND_Y, s: 0.9 });
  add('log_stack', 5, 13, { y: GROUND_Y, s: 0.5, rot: 1.2 });
  return g;
}

/**
 * Merges static meshes by material: a few dozen draw calls instead of
 * hundreds. Returns the original group if anything can't be merged.
 */
export function mergeStatic(group: THREE.Group): THREE.Object3D {
  group.updateMatrixWorld(true);
  const byMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();
  let unmergeable = false;
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if (Array.isArray(o.material)) { unmergeable = true; return; }
    const geo = (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld);
    const list = byMaterial.get(o.material) ?? [];
    list.push(geo);
    byMaterial.set(o.material, list);
  });
  if (unmergeable) return group;
  const out = new THREE.Group();
  for (const [mat, list] of byMaterial) {
    const first = list[0];
    if (!first) continue;
    const keys = Object.keys(first.attributes).filter((k) => list.every((g) => g.getAttribute(k)));
    const mixed = list.some((g) => g.index) && !list.every((g) => g.index);
    const clean = list.map((g) => {
      const h = mixed && g.index ? g.toNonIndexed() : g;
      for (const k of Object.keys(h.attributes)) if (!keys.includes(k)) h.deleteAttribute(k);
      return h;
    });
    const merged = mergeGeometries(clean, false);
    if (!merged) return group;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    out.add(mesh);
  }
  return out;
}
