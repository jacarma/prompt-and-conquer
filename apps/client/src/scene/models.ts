import type { Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/** Kenney Tower Defense Kit + Nature Kit (CC0). Files live in public/models. */
export const MODEL_NAMES = [
  'tile', 'tile-tree', 'tile-tree-double', 'tile-tree-quad', 'tile-rock', 'tile-hill', 'tile-crystal',
  'tile-river-straight', 'tile-straight', 'tile-end',
  'tower-square-bottom-a', 'tower-square-middle-a', 'tower-square-top-a', 'tower-square-roof-a',
  'wood-structure', 'enemy-ufo-a',
  'tree_pineTallA', 'tree_pineRoundC', 'tree_default', 'tree_oak', 'rock_tallA', 'rock_tallC', 'rock_largeA',
  'cliff_block_rock', 'tent_detailedOpen', 'campfire_logs', 'flower_yellowA', 'flower_redA', 'plant_bush', 'log_stack',
] as const;

export type ModelName = (typeof MODEL_NAMES)[number];
export type Models = Record<ModelName, Object3D>;

export async function loadModels(onProgress: (done: number, total: number) => void): Promise<Models> {
  const loader = new GLTFLoader();
  const out: Partial<Models> = {};
  let done = 0;
  await Promise.all(MODEL_NAMES.map(async (name) => {
    const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/${name}.glb`);
    gltf.scene.traverse((o) => {
      if ('isMesh' in o && o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
    });
    out[name] = gltf.scene;
    onProgress(++done, MODEL_NAMES.length);
  }));
  return out as Models;
}
