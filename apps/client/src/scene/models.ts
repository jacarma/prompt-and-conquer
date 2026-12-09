import * as THREE from 'three';
import type { Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/** Kenney Tower Defense Kit + Nature Kit (CC0). Files live in public/models. */
export const MODEL_NAMES = [
  'tile', 'tile-tree', 'tile-tree-double', 'tile-tree-quad', 'tile-rock', 'tile-hill', 'tile-crystal',
  'tile-river-straight', 'tile-straight', 'tile-end',
  'tower-square-bottom-a', 'tower-square-middle-a', 'tower-square-top-a', 'tower-square-roof-a',
  'wood-structure', 'enemy-ufo-a',
  'tree_pineTallA', 'tree_pineRoundC', 'tree_default', 'tree_oak', 'rock_tallA', 'rock_tallB', 'rock_tallD', 'rock_tallG',
  'tent_detailedOpen', 'campfire_logs', 'flower_yellowA', 'flower_redA', 'plant_bush', 'log_stack',
  // The land's details (Nature Kit): rivers, the pass's path, and what grows (the ground is landmesh.ts).
  'nature/ground_grass', 'nature/cliff_half_rock', 'nature/cliff_halfCorner_rock', 'nature/cliff_halfCornerInner_rock', 'nature/cliff_rock', 'nature/cliff_corner_rock', 'nature/cliff_cornerInner_rock', 'nature/cliff_top_rock', 'nature/cliff_cornerTop_rock', 'nature/cliff_cornerInnerTop_rock',
  'nature/ground_pathOpen', 'nature/ground_pathSide', 'nature/ground_pathCorner', 'nature/ground_pathCornerSmall', 'nature/cliff_waterfall_rock',
  'nature/ground_riverStraight', 'nature/ground_riverBend', 'nature/ground_riverEnd', 'nature/ground_riverSplit', 'nature/ground_riverCross',
  'nature/ground_pathStraight', 'nature/ground_pathEnd', 'nature/ground_pathBend', 'nature/ground_pathCross',
  'nature/tree_default', 'nature/tree_oak', 'nature/tree_detailed', 'nature/tree_fat', 'nature/tree_cone', 'nature/tree_pineTallA', 'nature/tree_pineTallB', 'nature/tree_pineRoundA', 'nature/tree_pineSmallA', 'nature/tree_plateau',
  'nature/rock_smallA', 'nature/rock_smallB', 'nature/rock_smallC', 'nature/rock_tallA', 'nature/rock_tallC', 'nature/rock_tallE',
  'nature/stone_tallA', 'nature/stone_tallC', 'nature/stone_tallF', 'nature/stone_smallA', 'nature/stone_smallC',
  'nature/grass', 'nature/grass_large', 'nature/flower_purpleA', 'nature/flower_yellowB', 'nature/mushroom_red', 'nature/plant_bushLarge', 'nature/stump_round',
] as const;

export type ModelName = (typeof MODEL_NAMES)[number];
export type Models = Record<ModelName, Object3D>;

const pieces = new Map<string, Promise<Object3D>>();
const pieceLoader = new GLTFLoader();

/**
 * A building piece from public/models/<kit>/<name>.glb, loaded the first time
 * it is needed (buildings use a few of many) and shared after that. Clone it.
 */
export function loadPiece(path: string): Promise<Object3D> {
  let p = pieces.get(path);
  if (!p) {
    p = pieceLoader.loadAsync(`${import.meta.env.BASE_URL}models/${path}.glb`).then((gltf) => {
      gltf.scene.traverse((o) => {
        if ('isMesh' in o && o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
      });
      return gltf.scene;
    });
    // A failed load is retried next time instead of failing forever.
    p.catch(() => pieces.delete(path));
    pieces.set(path, p);
  }
  return p;
}

/** Already-loaded pieces, without waiting; undefined if any isn't there yet. */
export function loadedPieces(paths: string[]): Map<string, Object3D> | undefined {
  const out = new Map<string, Object3D>();
  for (const path of paths) {
    const obj = settled.get(path);
    if (!obj) return undefined;
    out.set(path, obj);
  }
  return out;
}
const settled = new Map<string, Object3D>();
export async function preloadPieces(paths: string[]): Promise<void> {
  await Promise.all(paths.map(async (path) => settled.set(path, await loadPiece(path))));
}

/** The Nature Kit's pieces (in nature/, and the first few at the top of models/). */
const NATURE = /^(nature\/|tree_|rock_|flower_|plant_|tent_|campfire_|log_)/;

/**
 * Kenney's Nature Kit says every material is fully metallic (with nothing to
 * reflect, that renders dark) and writes its colours as sRGB, where glTF
 * expects linear. As its own previews show them: matte, and those colours.
 */
function naturalLook(root: Object3D): void {
  const done = new Set<THREE.Material>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (done.has(m) || !(m instanceof THREE.MeshStandardMaterial)) continue;
      done.add(m);
      m.metalness = 0;
      m.color.convertSRGBToLinear();
    }
  });
}

export async function loadModels(onProgress: (done: number, total: number) => void): Promise<Models> {
  const loader = new GLTFLoader();
  const out: Partial<Models> = {};
  let done = 0;
  await Promise.all(MODEL_NAMES.map(async (name) => {
    const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/${name}.glb`);
    gltf.scene.traverse((o) => {
      if ('isMesh' in o && o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
    });
    if (NATURE.test(name)) naturalLook(gltf.scene);
    out[name] = gltf.scene;
    onProgress(++done, MODEL_NAMES.length);
  }));
  return out as Models;
}
