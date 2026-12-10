import * as THREE from 'three';
import type { Blueprint } from './buildings.ts';
import { keyOf } from './buildings.ts';
import { makeClock } from './clock.ts';
import type { Tuning } from './tuning.ts';

const FOOTPRINT = 1.4; // wider buildings shrink to this (in tiles); narrower keep their size
const EMBLEM_SIZE = 0.42; // the emblem's size on the smallest roofs, in tiles
const EMBLEM_SHARE = 0.4; // on wider roofs, this share of the building's width

export interface Assembled {
  /** The building, its base at y = 0, centred on x/z = 0. */
  obj: THREE.Group;
  /** Its height, emblem included. */
  height: number;
  emblem?: THREE.Object3D;
  clock?: THREE.Object3D;
}

/**
 * A designed building from its blueprint and loaded pieces: the body scaled
 * to its tile, the emblem on the roof, the clock on the front (+z, the face
 * the camera sees), then the studio's tuning on top. The map and the studio
 * both build with this, so what is tuned is what is shown.
 */
export function assembleBuilding(bp: Blueprint, pieces: Map<string, THREE.Object3D>, tuning?: Tuning): Assembled {
  const tune = tuning?.bodies[keyOf(bp)] ?? {};
  const body = new THREE.Group();
  for (const p of bp.body) {
    const piece = pieces.get(p.model)!.clone(true);
    piece.position.set(p.x ?? 0, p.y, p.z ?? 0);
    if (p.rotY) piece.rotation.y = p.rotY;
    body.add(piece);
  }
  const box = new THREE.Box3().setFromObject(body);
  const size = box.getSize(new THREE.Vector3());
  // Only wide buildings shrink, so every kit keeps its proportions and floors look alike.
  const k = Math.min(1, FOOTPRINT / Math.max(size.x, size.z)) * (tune.scale ?? 1);
  body.scale.setScalar(k);
  const obj = new THREE.Group();
  obj.add(body);
  const bodyH = size.y * k;
  // Centred on its own box, wherever the pieces have their origin (the space kit's are two tiles off);
  // from here on, its middle is x = z = 0 and its front is at z = front.
  const mid = box.getCenter(new THREE.Vector3()).multiplyScalar(k);
  body.position.set(-mid.x, 0, -mid.z);
  const centre = new THREE.Vector3(0, mid.y, 0);
  const front = box.max.z * k - mid.z;
  const out: Assembled = { obj, height: bodyH };

  if (bp.emblem) {
    const et = tuning?.emblems[bp.emblem] ?? {};
    const emblem = pieces.get(bp.emblem)!.clone(true);
    const ebox = new THREE.Box3().setFromObject(emblem);
    const eb = ebox.getSize(new THREE.Vector3());
    // Sized by its two largest sides, not the largest: a flag or a catapult
    // would otherwise be all pole or all beam, a speck next to a round emblem.
    const [a = 1, b = 1] = [eb.x, eb.y, eb.z].sort((p, q) => q - p);
    // And with the roof, so one tuning fits a house and a tower.
    const target = Math.max(EMBLEM_SIZE, Math.max(size.x, size.z) * k * EMBLEM_SHARE);
    const es = (target / Math.sqrt(a * b)) * (et.scale ?? 1);
    emblem.scale.setScalar(es);
    // Centred on its own box, wherever the model has its origin (the space kit's are two tiles off),
    // and turned about that centre: a pivot holds it.
    const ec = ebox.getCenter(new THREE.Vector3());
    emblem.position.set(-ec.x * es, 0, -ec.z * es);
    const pivot = new THREE.Group();
    pivot.add(emblem);
    const e = tune.emblem ?? {};
    // Its lowest point on the roof.
    pivot.position.set(centre.x + (e.dx ?? 0), bodyH - 0.02 - ebox.min.y * es + (e.dy ?? 0) + (et.dy ?? 0), centre.z + (e.dz ?? 0));
    pivot.rotation.y = 0.5 + (et.rot ?? 0);
    obj.add(pivot);
    out.emblem = pivot;
    out.height = Math.max(bodyH, pivot.position.y + ebox.max.y * es);
  }
  if (bp.roofClock) {
    // A clock on a short post, facing the camera, where an emblem would stand.
    const c = tune.clock ?? {};
    const r = c.r ?? 0.16;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, 0.04), new THREE.MeshStandardMaterial({ color: 0x4a2f1c }));
    post.position.set(centre.x + (c.dx ?? 0), bodyH + 0.06 + (c.dy ?? 0), centre.z + (c.dz ?? 0));
    const clock = makeClock(r);
    clock.position.set(post.position.x, bodyH + 0.1 + r + (c.dy ?? 0), post.position.z + 0.03);
    obj.add(post, clock);
    out.clock = clock;
    out.height = Math.max(out.height, clock.position.y + r);
  }
  if (bp.clockAt !== undefined) {
    const c = tune.clock ?? {};
    // Sized to the front, never past the blueprint's cap: a sign on a shop, a big face on a tower.
    const clock = makeClock(c.r ?? Math.min(bp.clockMax ?? 0.1, size.x * k * 0.2, bodyH * 0.12));
    clock.position.set(centre.x + (c.dx ?? 0), bodyH * bp.clockAt + (c.dy ?? 0), front + 0.02 + (c.dz ?? 0));
    obj.add(clock);
    out.clock = clock;
  }
  return out;
}
