import * as THREE from 'three';
import type { Agent, Module, WorldState } from '@pac/protocol';
import { archLight } from '@pac/protocol';
import type { ModelName, Models } from './models.ts';
import { loadedPieces, preloadPieces } from './models.ts';
import { blueprint, modelsOf, seedOf } from './buildings.ts';
import type { Blueprint } from './buildings.ts';
import { assembleBuilding } from './assemble.ts';
import type { Tuning } from './tuning.ts';
import { emptyTuning } from './tuning.ts';
import { GROUND_Y, Layout, STEP, WATER_Y, buildChunks, decorate, earthPatches, waterPlane } from './terrain.ts';
import type { Prop } from './terrain.ts';
import { landMesh } from './landmesh.ts';
import { heightField } from './heightfield.ts';
import { Cell, cellAt, generateWorld, portTiles } from '@pac/protocol';
import type { WorldOpts } from '@pac/protocol';

// Looking at the map nearly from the front, from above, through a narrow lens.
const TILT = THREE.MathUtils.degToRad(40); // camera pitch above the horizon
/** Turn around the vertical: a little, so buildings show a side as well as their front; ?yaw=0 face-on, ?yaw=45 corner-on as in Kenney's scenes. */
const YAW = THREE.MathUtils.degToRad(Number(new URLSearchParams(location.search).get('yaw') ?? 15));
/** Vertical field of view: narrow, so the perspective adds depth without bending the map much. */
const FOV = 22;
/** How far (in tiles, each way) from a building's centre trees and rocks are cleared: its tile and a little of the next. */
const PROP_CLEAR = 0.9;
const IDLE_MS = 12000; // stop rendering after this long without anything to show
const FRAME_MS = 33; // animation cap: 30 fps
const ZOOM_MIN = 1.2, ZOOM_MAX = 9; // close enough to read an emblem on a phone
const SHADOW_MAX_ZOOM = 9; // further out, shadows cost more than they add
const SUN_OFFSET = new THREE.Vector3(-6, 12, 5);

export interface FrameInfo { fps: number; calls: number; idle: boolean }

/** Which pieces a module is made of, bottom to top, for its current status. */
function moduleStack(m: Module): ModelName[] {
  if (m.status === 'planned') return ['wood-structure'];
  if (m.status === 'building') {
    const floors = m.progress >= 50 ? ['tower-square-bottom-a', 'tower-square-middle-a'] as const : ['tower-square-bottom-a'] as const;
    return [...floors, 'wood-structure'];
  }
  switch (m.kind) {
    case 'web': return ['tower-square-bottom-a', 'tower-square-roof-a'];
    case 'auth': return ['tower-square-bottom-a', 'tower-square-middle-a', 'tower-square-top-a'];
    case 'api': return ['tower-square-bottom-a', 'tower-square-middle-a', 'tower-square-roof-a'];
    default: return ['tower-square-bottom-a', 'tower-square-middle-a', 'tower-square-middle-a', 'tower-square-roof-a'];
  }
}
const FLOOR_H = 0.5;
/** The ports on the coast: what each one is made of, and how its state looks. */
export type PortKind = 'preview' | 'github';
const PORT_SHIP: Record<PortKind, string> = { preview: 'watercraft/boat-sail-a', github: 'watercraft/ship-cargo-a' };
/** The lighthouse's stripes: red for the preview, dark for GitHub. */
const PORT_STRIPE: Record<PortKind, number> = { preview: 0xd2412f, github: 0x2f3437 };
const mat = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...extra });
const WOOD = mat(0x8a5a32), WHITE = mat(0xf1ede4), LAMP = mat(0xffe08a, { emissive: 0xffc23d, emissiveIntensity: 0.9 });

/**
 * The townhall ship: the mothership the colony landed in, where drones
 * rest and from which they set out. From simple shapes: a disc on three legs,
 * a dome, a ring of lights, a ramp down towards the camera. Base at y = 0.
 */
function makeShip(): { obj: THREE.Group; top: number; ramp: THREE.Object3D; lights: THREE.MeshStandardMaterial } {
  const obj = new THREE.Group();
  const hull = mat(0xc9ccd1, { metalness: 0.35, roughness: 0.5 });
  const band = mat(0x3c7bd9, { metalness: 0.2 });
  const glass = mat(0x9fd6ff, { roughness: 0.15, metalness: 0.1, emissive: 0x2a6fa8, emissiveIntensity: 0.35 });
  const light = mat(0xfff1b8, { emissive: 0x7fe3ff, emissiveIntensity: 1 });
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    obj.add(mesh);
    return mesh;
  };
  add(new THREE.CylinderGeometry(0.95, 0.62, 0.14, 28), hull, 0, 0.34, 0);
  add(new THREE.CylinderGeometry(0.97, 0.97, 0.06, 28), band, 0, 0.44, 0);
  add(new THREE.CylinderGeometry(0.55, 0.95, 0.18, 28), hull, 0, 0.56, 0);
  add(new THREE.SphereGeometry(0.4, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), glass, 0, 0.64, 0);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    add(new THREE.SphereGeometry(0.035, 8, 6), light, Math.cos(a) * 0.96, 0.44, Math.sin(a) * 0.96);
  }
  // Three legs, splayed, with feet.
  for (let i = 0; i < 3; i++) {
    const a = Math.PI / 6 + (i / 3) * Math.PI * 2;
    const leg = add(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 8), hull, Math.cos(a) * 0.72, 0.17, Math.sin(a) * 0.72);
    leg.rotation.set(Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35);
    add(new THREE.CylinderGeometry(0.08, 0.08, 0.03, 10), band, Math.cos(a) * 0.8, 0.015, Math.sin(a) * 0.8);
  }
  // The ramp, down to the ground on the camera's side: hinged at the hull, so it can open.
  const ramp = new THREE.Group();
  ramp.position.set(0, 0.29, 0.52);
  ramp.rotation.x = RAMP_DOWN;
  obj.add(ramp);
  const plank = add(new THREE.BoxGeometry(0.34, 0.03, 0.62), band, 0, 0, 0.31);
  obj.remove(plank);
  ramp.add(plank);
  return { obj, top: 1.04, ramp, lights: light };
}
/** The ramp's angle: down to the ground, or shut against the hull. */
const RAMP_DOWN = 0.46, RAMP_UP = -1.1;

/**
 * The landing, when a world is founded: the camera starts far out, showing the
 * land; the mothership comes in high, circling down over the camp as if
 * choosing where to set down, while the camera closes in; it hovers a moment,
 * comes straight down, slowing; dust when it touches down; then its lights
 * come on and the ramp opens. Times in ms from the start, lengths in tiles.
 */
const LAND = {
  high: 4.5, radius: 7, turns: 0.8, spiral: 4200, // in from the edge of the view, round the camp, down to `hover`
  hover: 2.2, wait: 700, // a moment over the spot
  down: 1800, dust: 900, lights: 300, ramp: [500, 1400], end: 1600, // after the hover: down, then on the ground
  zoom: 9.5, zoomIn: 5200, // the camera: from this far out to where it was
} as const;
const LAND_DOWN = LAND.spiral + LAND.wait;
const LAND_GROUND = LAND_DOWN + LAND.down;
/** A world founded this long ago (or less) lands when it is first shown: right after founding, not later. */
const LAND_RECENT_MS = 120_000;
const easeOut = (x: number) => 1 - (1 - x) ** 3;

/**
 * A port, from simple shapes (no kit has one): a striped lighthouse on the
 * shore and a wooden pier into the sea. Its base at y = 0, the shore at x = 0.
 */
function makePort(kind: PortKind): { obj: THREE.Group; top: number } {
  const obj = new THREE.Group();
  const stripe = mat(PORT_STRIPE[kind]);
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    obj.add(mesh);
    return mesh;
  };
  // Lighthouse: a tapering tower in three bands, the lamp, a cone roof.
  const bands = [[0.2, 0.17, WHITE], [0.17, 0.145, stripe], [0.145, 0.125, WHITE]] as const;
  bands.forEach(([rb, rt, m], i) => add(new THREE.CylinderGeometry(rt, rb, 0.28, 12), m, 0, 0.14 + i * 0.28, 0));
  add(new THREE.CylinderGeometry(0.15, 0.15, 0.04, 12), stripe, 0, 0.86, 0);
  add(new THREE.CylinderGeometry(0.1, 0.1, 0.14, 10), LAMP, 0, 0.95, 0);
  add(new THREE.ConeGeometry(0.15, 0.16, 12), stripe, 0, 1.1, 0);
  // Pier: planks out to sea on posts.
  add(new THREE.BoxGeometry(1.8, 0.05, 0.36), WOOD, 1.25, -0.02, 0.25);
  // Posts down to the water (the shore is a step above it).
  const drop = GROUND_Y - WATER_Y + 0.04;
  for (const x of [0.6, 1.2, 1.8]) for (const z of [0.1, 0.4]) add(new THREE.BoxGeometry(0.06, drop, 0.06), WOOD, x, -drop / 2, z);
  return { obj, top: 1.18 };
}
/** The arch's light: blinking amber while checking, green ✓, red ✕, or dark without pieces. */
export type ArchLook = 'checking' | 'ok' | 'failed' | 'none';
const ARCH_COLOR: Record<ArchLook, number> = { checking: 0xffcf7a, ok: 0x5fd07a, failed: 0xff4a32, none: 0x4a4a46 };
const STONE = mat(0x9a948a);

/**
 * The arch over the preview port's pier: the local CI every version passes
 * before it sails. Two stone posts, a lintel, and its light on top; ✓ or ✕
 * above the light, so it doesn't read by colour alone. In the port's frame
 * (makePort's). `lamp`: the light's material, which blinks while checking.
 */
function makeArch(look: ArchLook): { obj: THREE.Group; lamp: THREE.MeshBasicMaterial; sign: THREE.Group } {
  const obj = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    obj.add(mesh);
    return mesh;
  };
  const x = 0.62, h = 0.52;
  for (const z of [0.01, 0.49]) add(new THREE.BoxGeometry(0.09, h, 0.09), STONE, x, h / 2, z);
  add(new THREE.BoxGeometry(0.13, 0.08, 0.6), STONE, x, h + 0.04, 0.25);
  const lamp = new THREE.MeshBasicMaterial({ color: ARCH_COLOR[look] });
  add(new THREE.SphereGeometry(0.07, 12, 8), lamp, x, h + 0.15, 0.25).castShadow = false;
  // The symbol: a tick or a cross of two bars, in the lamp's colour.
  const sign = new THREE.Group();
  if (look === 'ok' || look === 'failed') {
    const bars: [number, number, number, number][] = look === 'ok'
      ? [[0.07, -0.03, -0.01, -Math.PI / 4], [0.14, 0.03, 0.02, Math.PI / 3.2]]
      : [[0.17, 0, 0, Math.PI / 4], [0.17, 0, 0, -Math.PI / 4]];
    const m = new THREE.MeshBasicMaterial({ color: ARCH_COLOR[look] });
    for (const [len, bx, by, rot] of bars) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(len, 0.035, 0.02), m);
      bar.position.set(bx, by, 0);
      bar.rotation.z = rot;
      sign.add(bar);
    }
    sign.position.set(x, h + 0.36, 0.25);
    obj.add(sign);
  }
  return { obj, lamp, sign };
}

/** A port's look: its ship docked, out at sea (working), listing (failed), absent, or the whole port closed. */
export type PortLook = 'docked' | 'away' | 'listing' | 'empty' | 'closed';
const CLOSED = new THREE.MeshStandardMaterial({ color: 0x8b8b86, roughness: 0.9 });
const CROSS = new THREE.MeshBasicMaterial({ color: 0xd2412f });

/** Scales a piece so its largest side is `size`, its base at y = 0. */
function fit(o: THREE.Object3D, size: number): THREE.Object3D {
  const box = new THREE.Box3().setFromObject(o);
  const v = box.getSize(new THREE.Vector3());
  const k = size / Math.max(v.x, v.y, v.z);
  o.scale.setScalar(k);
  const g = new THREE.Group();
  o.position.y = -box.min.y * k;
  g.add(o);
  return g;
}

/**
 * Where a drone works: the building's box (world units), from its foot to
 * the top of its body. Drones fly around it, a little off its walls.
 */
interface Site { x0: number; x1: number; z0: number; z1: number; y0: number; y1: number }
/** How far off the walls drones fly (their own size, and a little air). */
const WALL_GAP = 0.2;
const sameSite = (a: Site | undefined, b: Site | undefined) =>
  !!a && !!b && a.x0 === b.x0 && a.x1 === b.x1 && a.z0 === b.z0 && a.z1 === b.z1 && a.y0 === b.y0 && a.y1 === b.y1;

/**
 * A unit. At a building site it works: it goes round the building's walls
 * (never through it) from spot to spot, mostly on the sides the camera
 * sees, turns to the wall and welds (a flickering spark and a warm light).
 */
interface Drone {
  obj: THREE.Object3D;
  target: THREE.Vector3;
  phase: number;
  spark: THREE.Mesh;
  light: THREE.PointLight;
  /** The building it works on, if any. */
  work?: Site | undefined;
  /** Where it is along the walls (a distance round the building's outline, from its front-left corner), where it's going, and at what height. */
  s?: number | undefined;
  sTo: number;
  yTo: number;
  /** When to move on to another spot. */
  nextSpot: number;
  /** A crew drone: it lives in the townhall ship and is hidden there. */
  home?: boolean;
}
const TAP_PX = 8; // a pointer that moved less than this is a tap, not a drag
const LONG_PRESS_MS = 600;

/**
 * The 3D map. Knows nothing about agents or protocols beyond WorldState:
 * `sync(state)` makes the scene match it, and it renders only on demand.
 */
export class World3D {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(FOV, 1, 0.5, 400);
  private target: THREE.Vector3;
  private sun: THREE.DirectionalLight;
  readonly layout: Layout;
  /** Half the width of the map seen at the target, in world units: what pinching changes. */
  private zoom = 4.6;
  /** The land mesh (a long press reports on it, in development). */
  private land!: THREE.Mesh;
  private probeMark?: THREE.LineLoop;
  /** From the target towards the camera (unit length; the distance follows the zoom). */
  private offset = new THREE.Vector3(Math.sin(YAW) * Math.cos(TILT), Math.sin(TILT), Math.cos(YAW) * Math.cos(TILT));
  private modules = new Map<string, { sig: string; obj: THREE.Object3D; top: number; box: THREE.Box3 }>();
  /** Trees and rocks, to clear where buildings stand; and the building tiles they were last cleared for. */
  private props: Prop[] = [];
  private cleared = '';
  private lastState: WorldState | null = null;
  private tuning: Tuning = emptyTuning();
  private loading = new Set<string>();
  private drones = new Map<string, Drone>();
  private dirty = true;
  private shadowsDirty = true;
  private running = false;
  private lastInteract = performance.now();
  private lastRender = 0;
  private frames = 0;
  private fpsT = performance.now();
  private v = new THREE.Vector3();
  onFrame: (info: FrameInfo) => void = () => {};
  /** Called when the player taps a building. */
  onPick: (moduleId: string) => void = () => {};
  /** A port was tapped. */
  onPickPort: (kind: PortKind) => void = () => {};
  /** The townhall ship was tapped. */
  onPickShip: () => void = () => {};
  private ship: THREE.Object3D | undefined;
  private ports = new Map<PortKind, { sig: string; obj: THREE.Object3D }>();
  /** The arch's light while it blinks (checking), for the frame loop. */
  private archBlink: THREE.MeshBasicMaterial | undefined;
  /** Where the townhall ship stands (its top: where drones leave from and come back to). */
  private shipTop!: THREE.Vector3;
  /** A camera move under way (zoom out, then in to a spot). */
  private fly: { t0: number; from: THREE.Vector3; to: THREE.Vector3; zoom0: number; zoomTo: number } | undefined;
  /** The mothership landing (see LAND), while it lasts; and whether this world was checked for it. */
  private landing: { t0: number; last: number; dust: THREE.Group; zoom: number } | undefined;
  private landChecked = false;
  private shipParts!: { ramp: THREE.Object3D; lights: THREE.MeshStandardMaterial; ground: THREE.Vector3 };
  private raycaster = new THREE.Raycaster();
  /** Called after each render, to place HTML overlays. */
  onProject: (project: (p: THREE.Vector3) => { x: number; y: number }) => void = () => {};

  private models: Models;

  constructor(models: Models, worldOpts: WorldOpts = {}) {
    this.models = models;
    this.layout = new Layout(generateWorld(worldOpts));
    this.target = this.layout.rel(0, 1.5, 0);
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // ?debug=noshadow: to tell rendering artefacts from geometry.
    this.renderer.shadowMap.enabled = new URLSearchParams(location.search).get('debug') !== 'noshadow';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    document.body.prepend(this.renderer.domElement);

    this.scene.background = new THREE.Color('#2a5f86');
    // Ambient as in Kenney's scenes: a cool sky and a light, bluish-grey bounce (not a dark ground).
    this.scene.add(new THREE.HemisphereLight(0xe4f0ff, 0xa9b1c5, 1.1));
    const sun = new THREE.DirectionalLight(0xfff0d4, 2.4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.0008;
    this.sun = sun;
    this.scene.add(sun, sun.target);

    this.scene.add(waterPlane(this.layout));
    const map = this.layout.map;
    // The land: one height field, meshed (landmesh.ts); on it the path through the pass, what grows and bare earth.
    const field = heightField(map);
    this.land = landMesh(field, { step: STEP, floor: WATER_Y - 0.1, at: (x, z, y) => this.layout.abs(x, z, y) });
    this.scene.add(this.land);
    const chunks = buildChunks(models, decorate(map, field), this.layout);
    this.props = chunks.props;
    this.scene.add(chunks.obj);
    this.scene.add(earthPatches(map, this.layout, field));
    // The townhall ship, on the camp: where the agents' drones rest.
    const ship = makeShip();
    ship.obj.position.copy(this.layout.rel(0, 1.4, GROUND_Y));
    ship.obj.rotation.y = 0.2;
    ship.obj.userData['ship'] = true;
    this.ship = ship.obj;
    this.shipParts = { ramp: ship.ramp, lights: ship.lights, ground: ship.obj.position.clone() };
    // Unseen until the world's history comes in: a world just founded lands it, any other shows it.
    // (A world with no history at all, from before founding was an event, shows it after a moment.)
    ship.obj.visible = false;
    setTimeout(() => { if (!this.ship!.visible && !this.landing) { this.ship!.visible = true; this.wake(); } }, 2000);
    this.scene.add(ship.obj);
    this.shipTop = this.layout.rel(0, 1.4, GROUND_Y + ship.top);
    this.resize();
    this.bindControls();
    addEventListener('resize', () => { this.resize(); this.wake(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.wake(); });
  }

  /** Makes the scene match the world state. Cheap to call on every change. */
  sync(state: WorldState): void {
    this.lastState = state;
    // A world just founded: the mothership lands, once (the first time its founding is seen, if recent).
    if (!this.landChecked && state.founded !== undefined) {
      this.landChecked = true;
      if (Date.now() - state.founded < LAND_RECENT_MS) this.startLanding();
    }
    const known = state.founded !== undefined || state.log.length > 0 || Object.keys(state.agents).length > 0 || Object.keys(state.modules).length > 0;
    if (known && !this.landing) this.ship!.visible = true;
    for (const [id, cur] of this.modules) {
      if (state.modules[id]) continue;
      // Gone (an order discarded before it was built).
      this.scene.remove(cur.obj);
      this.modules.delete(id);
      this.shadowsDirty = true;
    }
    for (const m of Object.values(state.modules)) {
      // Finished and designed: its own building. Otherwise (or while its pieces load): the generic stack.
      // Its pieces load as soon as the design is known, during the works, so that once finished it doesn't
      // stand for a moment as the generic tower.
      const designed = m.report?.design ? blueprint(m.report.design, seedOf(m.id), this.tuning) : undefined;
      const designedPieces = designed ? loadedPieces(modelsOf(designed)) : undefined;
      if (designed && !designedPieces) this.load(modelsOf(designed));
      const bp = m.status === 'done' ? designed : undefined;
      const pieces = bp ? designedPieces : undefined;
      const stack = moduleStack(m);
      const sig = bp && pieces ? `design:${JSON.stringify(m.report!.design)}:${this.tuningSig}` : stack.join('|');
      const cur = this.modules.get(m.id);
      if (cur?.sig === sig) continue;
      if (cur) this.scene.remove(cur.obj);
      let obj: THREE.Group;
      let top: number;
      if (bp && pieces) {
        const built = assembleBuilding(bp, pieces, this.tuning);
        obj = built.obj;
        obj.position.copy(this.layout.rel(m.tile.x, m.tile.z, GROUND_Y));
        top = GROUND_Y + built.height;
      } else {
        obj = new THREE.Group();
        stack.forEach((name, i) => {
          const piece = this.models[name].clone(true);
          piece.position.copy(this.layout.rel(m.tile.x, m.tile.z, GROUND_Y + i * FLOOR_H));
          obj.add(piece);
        });
        top = GROUND_Y + stack.length * FLOOR_H;
      }
      obj.userData['moduleId'] = m.id;
      this.scene.add(obj);
      obj.updateMatrixWorld(true);
      this.modules.set(m.id, { sig, obj, top, box: new THREE.Box3().setFromObject(obj) });
      this.shadowsDirty = true;
    }
    this.clearProps(state);
    for (const a of Object.values(state.agents)) {
      // A building under construction where the unit stands: it works on it,
      // unless it is waiting for the player (then it just hovers, with a «?»).
      // Units only go to a building to work on it: a new one, or one being improved.
      const site = Object.values(state.modules).find((m) => m.tile.x === a.tile.x && m.tile.z === a.tile.z);
      const asking = state.decisions.some((d) => d.threadId === a.id);
      const top = site ? this.modules.get(site.id)?.top ?? GROUND_Y + moduleStack(site).length * FLOOR_H : undefined;
      const work = site && !asking ? this.siteOf(site, top!) : undefined;
      this.syncAgent(a, work, top);
      this.syncHelpers(a.id, work, a.helpers ?? 0);
    }
    const previewLook: PortLook | undefined = !state.port ? undefined
      : state.port.state === 'closed' ? 'closed' : state.port.state === 'building' ? 'away' : state.port.state === 'failed' ? 'listing' : state.port.state === 'unsupported' ? 'empty' : 'docked';
    const githubLook: PortLook | undefined = !state.remote ? undefined
      : state.remote.state === 'closed' ? 'closed' : state.remote.state === 'copying' ? 'away' : state.remote.state === 'failed' ? 'listing' : 'docked';
    // The preview port always has an arch; its light, from the pieces of the version it is on.
    const archLook: ArchLook = archLight(state.port?.arch) ?? 'none';
    this.syncPort('preview', previewLook, previewLook && previewLook !== 'closed' ? archLook : undefined);
    this.syncPort('github', githubLook);
    this.wake();
  }

  /** A building's box for drones to work around: its walls, from the ground to the top of its body (not its emblem). */
  private siteOf(m: Module, top: number): Site {
    const b = this.modules.get(m.id)?.box;
    const c = this.layout.rel(m.tile.x, m.tile.z);
    return b
      ? { x0: b.min.x, x1: b.max.x, z0: b.min.z, z1: b.max.z, y0: GROUND_Y, y1: top }
      : { x0: c.x - 0.35, x1: c.x + 0.35, z0: c.z - 0.35, z1: c.z + 0.35, y0: GROUND_Y, y1: top };
  }

  private syncAgent(a: Agent, work: Site | undefined, siteTop?: number): void {
    // Hover beside the building, above it if it is tall.
    const target = this.layout.rel(a.tile.x, a.tile.z, Math.max(1.5, (siteTop ?? 0) + 0.3)).add(new THREE.Vector3(0.35, 0, 0.25));
    let d = this.drones.get(a.id);
    if (!d) {
      const obj = this.models['enemy-ufo-a'].clone(true);
      obj.scale.setScalar(0.28);
      obj.traverse((o) => { o.castShadow = false; });
      obj.position.copy(target);
      const spark = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff1a8 }));
      spark.visible = false;
      // Always in the scene (intensity 0 when idle): adding lights later would recompile every material.
      const light = new THREE.PointLight(0xffb84d, 0, 1.6, 2);
      this.scene.add(obj, spark, light);
      d = { obj, target, phase: this.drones.size * 1.7, spark, light, sTo: 0, yTo: 0, nextSpot: 0 };
      this.drones.set(a.id, d);
    }
    d.target.copy(target);
    this.setWork(d, work);
  }

  private tuningSig = '';
  /** The studio's tuning (buildings.json): every building is rebuilt with it. */
  setTuning(t: Tuning): void {
    this.tuning = t;
    this.tuningSig = String(seedOf(JSON.stringify(t)));
    if (this.lastState) this.sync(this.lastState);
  }

  /** Looks at an absolute tile, from `zoom` (half the width seen). For checking the map by hand (?at=x,z&zoom=…). */
  lookAt(x: number, z: number, zoom?: number): void {
    this.target.copy(this.layout.abs(x, z, 0));
    if (zoom) this.zoom = zoom;
    this.resize();
    this.wake();
  }

  /** Under the townhall ship's ramp, for its label (like the buildings' names, below: the drones rest above). */
  shipLabelSpot(): THREE.Vector3 {
    return this.shipTop.clone().setZ(this.shipTop.z + 1.25).setY(GROUND_Y);
  }

  /** Where each port stands: the harbor, and the next stretch of coast for GitHub's. */
  portTile(kind: PortKind): { x: number; z: number } {
    return portTiles(this.layout.map)[kind];
  }

  /** The middle of a port, for the camera. */
  portCentre(kind: PortKind): THREE.Vector3 {
    const t = this.portTile(kind);
    return this.layout.abs(t.x + 0.6, t.z, GROUND_Y + 0.4);
  }

  /**
   * A port on the coast, once it has been opened: a watchtower and its ship.
   * The ship waits at the quay, sails out while the port works (its crew drone
   * busy at the tower), lists when the last try failed. Closed: all grey,
   * with a red cross over it, until it opens again.
   */
  private syncPort(kind: PortKind, look: PortLook | undefined, arch?: ArchLook): void {
    this.syncCrew(kind, look === 'away');
    const cur = this.ports.get(kind);
    const sig = `${look ?? ''}/${arch ?? ''}`;
    if (cur?.sig === sig) return;
    const paths = [PORT_SHIP[kind]];
    const pieces = look ? loadedPieces(paths) : undefined;
    if (look && !pieces) return this.load(paths);
    if (cur) {
      this.scene.remove(cur.obj);
      this.ports.delete(kind);
      this.shadowsDirty = true;
    }
    if (kind === 'preview') this.archBlink = undefined;
    if (!look || !pieces) return;
    const at = this.portTile(kind);
    const obj = new THREE.Group();
    obj.userData['port'] = kind;
    const port = makePort(kind);
    // The preview's arch (closed, it shows grey like the rest of the port).
    if (kind === 'preview') {
      const a = makeArch(arch ?? 'none');
      a.sign.rotation.set(-TILT, YAW, 0, 'YXZ');
      port.obj.add(a.obj);
      if (arch === 'checking') this.archBlink = a.lamp;
    }
    port.obj.position.copy(this.layout.abs(at.x + 0.1, at.z, GROUND_Y));
    obj.add(port.obj);
    if (look !== 'empty') {
      const ship = fit(pieces.get(PORT_SHIP[kind])!.clone(true), kind === 'github' ? 1.0 : 0.8);
      // Moored along the pier, or out at sea while the port works.
      ship.position.copy(this.layout.abs(at.x + (look === 'away' ? 3.8 : 1.45), at.z + (look === 'away' ? 0.3 : 0.85), WATER_Y - 0.02));
      ship.rotation.y = look === 'away' ? -Math.PI / 2 : Math.PI / 2;
      if (look === 'listing') ship.rotation.z = 0.35;
      obj.add(ship);
    }
    if (look === 'closed') {
      obj.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = CLOSED; });
      // A big red X over the port, clear of the lighthouse, facing the camera.
      const x = new THREE.Group();
      for (const a of [Math.PI / 4, -Math.PI / 4]) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.13, 0.05), CROSS);
        bar.rotation.z = a;
        x.add(bar);
      }
      x.position.copy(this.layout.abs(at.x + 0.7, at.z + 0.6, GROUND_Y + port.top + 0.55));
      // Facing the camera.
      x.rotation.set(-TILT, YAW, 0, 'YXZ');
      obj.add(x);
    }
    this.scene.add(obj);
    this.ports.set(kind, { sig, obj });
    this.shadowsDirty = true;
  }

  /** A port's crew drone (yellow): it works at the tower while the port really works. */
  private syncCrew(kind: PortKind, working: boolean): void {
    const at = this.portTile(kind);
    // The tower: a thin box, low down.
    const c = this.layout.abs(at.x + 0.1, at.z, GROUND_Y);
    this.syncMini(`crew:${kind}`, working ? { x0: c.x - 0.2, x1: c.x + 0.2, z0: c.z - 0.2, z1: c.z + 0.2, y0: GROUND_Y + 0.3, y1: GROUND_Y + 0.9 } : undefined, 0xf2c230, kind === 'github' ? 4.1 : 3.1);
  }

  /** An agent's helpers (its subagents, light blue): small drones working at its building with it. */
  private syncHelpers(agentId: string, work: Site | undefined, count: number): void {
    for (let i = 0; i < 3; i++) this.syncMini(`helper:${agentId}:${i}`, work && i < count ? work : undefined, 0x6ec6ff, 1.3 + i * 2.1);
  }

  /**
   * A small drone that isn't an agent of its own: it comes out of the
   * townhall ship to work at `work`, and goes back in (hidden there) without it.
   */
  private syncMini(id: string, work: Site | undefined, color: number, phase: number): void {
    let d = this.drones.get(id);
    if (!work && !d) return;
    if (!d) {
      const obj = this.models['enemy-ufo-a'].clone(true);
      obj.scale.setScalar(0.18);
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
      obj.traverse((o) => { o.castShadow = false; if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = m; });
      obj.position.copy(this.shipTop);
      const spark = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff1a8 }));
      spark.visible = false;
      const light = new THREE.PointLight(0xffb84d, 0, 1.4, 2);
      this.scene.add(obj, spark, light);
      d = { obj, target: this.shipTop.clone(), phase, spark, light, sTo: 0, yTo: 0, nextSpot: 0, home: true };
      this.drones.set(id, d);
    }
    if (work) d.obj.visible = true;
    d.target.copy(work ? new THREE.Vector3((work.x0 + work.x1) / 2, (work.y0 + work.y1) / 2, (work.z0 + work.z1) / 2) : this.shipTop);
    this.setWork(d, work);
  }

  /** A drone's site: a new one starts it off again, from the nearest wall. */
  private setWork(d: Drone, work: Site | undefined): void {
    if (!sameSite(d.work, work)) { d.s = undefined; d.nextSpot = 0; }
    d.work = work;
    if (!work) { d.spark.visible = false; d.light.intensity = 0; }
  }

  /** Zooms out, then in to `to`: where something just happened (a port opened or closed). */
  flyTo(to: THREE.Vector3): void {
    this.fly = { t0: performance.now(), from: this.target.clone(), to: to.clone(), zoom0: this.zoom, zoomTo: 2.8 };
    this.wake();
  }

  /**
   * One frame of the camera's move: out until both ends show, then in to the
   * spot, eased (1.6 s in all).
   */
  private stepFly(now: number): void {
    const f = this.fly!;
    const k = Math.min(1, (now - f.t0) / 1600);
    const ease = (x: number) => x * x * (3 - 2 * x);
    const far = Math.max(f.zoom0, Math.min(ZOOM_MAX, f.from.distanceTo(f.to) * 0.7 + 5));
    if (k < 0.45) {
      const a = ease(k / 0.45);
      this.zoom = THREE.MathUtils.lerp(f.zoom0, far, a);
      this.target.lerpVectors(f.from, f.to, a * 0.5);
    } else {
      const a = ease((k - 0.45) / 0.55);
      this.zoom = THREE.MathUtils.lerp(far, f.zoomTo, a);
      this.target.lerpVectors(f.from, f.to, 0.5 + a * 0.5);
    }
    this.resize();
    if (k >= 1) this.fly = undefined;
  }

  /** Loads a building's pieces, then redraws: buildings are worth waiting for, the map isn't. */
  private load(paths: string[]): void {
    const key = paths.join('|');
    if (this.loading.has(key)) return;
    this.loading.add(key);
    preloadPieces(paths)
      .then(() => { if (this.lastState) this.sync(this.lastState); })
      .catch(() => {})
      .finally(() => this.loading.delete(key));
  }

  /** Where a unit is right now, for its labels. */
  dronePos(agentId: string): THREE.Vector3 | null {
    return this.drones.get(agentId)?.obj.position ?? null;
  }

  /** Top of a module, for markers. */
  moduleTop(state: WorldState, moduleId: string): THREE.Vector3 | null {
    const m = state.modules[moduleId];
    if (!m) return null;
    const top = this.modules.get(moduleId)?.top ?? GROUND_Y + moduleStack(m).length * FLOOR_H;
    return this.layout.rel(m.tile.x, m.tile.z, top + 0.3);
  }

  /**
   * Where a building's name goes: on the ground at the foot of its front,
   * on its front like a shop sign, or above its roof. The front is the side
   * that faces the camera; the height is the body's, not its emblem's.
   */
  labelSpot(state: WorldState, moduleId: string, where: 'floor' | 'facade' | 'roof'): THREE.Vector3 | null {
    const m = state.modules[moduleId];
    const b = this.modules.get(moduleId);
    if (!m || !b) return null;
    const c = b.box.getCenter(new THREE.Vector3());
    const front = new THREE.Vector3(this.offset.x, 0, this.offset.z).normalize();
    // From the centre out to the box's side, along the camera's direction on the ground.
    const half = b.box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    const reach = Math.min(half.x / Math.max(1e-6, Math.abs(front.x)), half.z / Math.max(1e-6, Math.abs(front.z)));
    const at = c.addScaledVector(front, reach + 0.05);
    if (where === 'roof') return at.set(c.x, b.top + 0.1, c.z);
    if (where === 'facade') return at.setY(GROUND_Y + (b.top - GROUND_Y) * 0.65);
    return at.setY(GROUND_Y + 0.15);
  }

  /**
   * Trees and rocks give way to buildings: what stands on a building's tile
   * is hidden (and back if the building goes). Only when the tiles change.
   */
  private clearProps(state: WorldState): void {
    const sites = Object.values(state.modules).map((m) => ({ x: this.layout.map.base.x + m.tile.x, z: this.layout.map.base.z + m.tile.z }));
    const key = sites.map((s) => `${s.x},${s.z}`).sort().join(';');
    if (key === this.cleared) return;
    this.cleared = key;
    for (const p of this.props) {
      const show = !sites.some((s) => Math.abs(p.x - s.x) < PROP_CLEAR && Math.abs(p.z - s.z) < PROP_CLEAR);
      for (const [bm, id] of p.ids) if (bm.getVisibleAt(id) !== show) bm.setVisibleAt(id, show);
    }
    this.shadowsDirty = true;
  }

  /** Whether the mothership is not down yet (unseen, or landing): its label waits. */
  get landingNow(): boolean {
    return !!this.landing || !this.ship?.visible;
  }

  /** Starts the landing: the ship up in the sky, lights off, ramp shut. */
  private startLanding(): void {
    const dust = new THREE.Group();
    const puff = new THREE.MeshStandardMaterial({ color: 0xe2c9a0, roughness: 1, transparent: true, opacity: 0 });
    for (let i = 0; i < 10; i++) {
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), puff);
      const a = (i / 10) * Math.PI * 2;
      p.userData['dir'] = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      dust.add(p);
    }
    dust.position.copy(this.shipParts.ground);
    dust.visible = false;
    this.scene.add(dust);
    this.landing = { t0: performance.now(), last: performance.now(), dust, zoom: this.zoom };
    this.ship!.visible = true;
    this.stepLanding(this.landing.t0);
    this.wake();
  }

  /** One frame of the landing. */
  private stepLanding(now: number): void {
    const l = this.landing!;
    // A stalled frame (models loading, the page just opened) pauses the landing rather than skipping part of it.
    if (now - l.last > 500) l.t0 += now - l.last - 33;
    l.last = now;
    const t = now - l.t0;
    const ship = this.ship!, { ramp, lights, ground } = this.shipParts;
    const smooth = (x: number) => x * x * (3 - 2 * x);
    if (t < LAND.spiral) {
      // A spiral in: wide and high at first, narrowing and lower, still turning as it reaches the spot.
      const k = t / LAND.spiral;
      const r = LAND.radius * (1 - smooth(k));
      const a = 2.4 + k * LAND.turns * Math.PI * 2;
      ship.position.set(ground.x + Math.cos(a) * r, ground.y + LAND.hover + (LAND.high - LAND.hover) * (1 - easeOut(k)), ground.z + Math.sin(a) * r);
    } else if (t < LAND_DOWN) {
      // Hovering: a slight bob.
      ship.position.copy(ground).setY(ground.y + LAND.hover + Math.sin((t - LAND.spiral) / 110) * 0.04);
    } else {
      const k = Math.min(1, (t - LAND_DOWN) / LAND.down);
      ship.position.copy(ground).setY(ground.y + LAND.hover * (1 - easeOut(k)));
    }
    const spin = 1 - easeOut(Math.min(1, t / LAND_GROUND));
    ship.rotation.y = 0.2 + spin * 6;
    // The camera: far out at first, back to where it was by the time the ship hovers.
    this.zoom = THREE.MathUtils.lerp(Math.max(LAND.zoom, l.zoom), l.zoom, smooth(Math.min(1, t / LAND.zoomIn)));
    this.resize();
    // Dust: puffs from under the ship, outwards, fading.
    const d = (t - LAND_GROUND) / LAND.dust;
    l.dust.visible = d > 0 && d < 1;
    if (l.dust.visible) {
      for (const p of l.dust.children) {
        p.position.copy(p.userData['dir'] as THREE.Vector3).multiplyScalar(0.7 + d * 0.9).setY(0.08 + d * 0.15);
        p.scale.setScalar(0.6 + d * 1.2);
      }
      ((l.dust.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).opacity = 0.7 * (1 - d);
    }
    lights.emissiveIntensity = t < LAND_GROUND + LAND.lights ? 0.15 : 1;
    const r = Math.min(1, Math.max(0, (t - LAND_GROUND - LAND.ramp[0]) / (LAND.ramp[1] - LAND.ramp[0])));
    ramp.rotation.x = RAMP_UP + (RAMP_DOWN - RAMP_UP) * easeOut(r);
    this.shadowsDirty = true;
    // The drones wait inside until it is down.
    for (const dr of this.drones.values()) if (!dr.home) dr.obj.visible = false;
    if (t >= LAND_GROUND + LAND.end) this.endLanding();
  }

  /** The landing is over (or skipped with a tap): everything where it stays. */
  private endLanding(): void {
    const l = this.landing;
    if (!l) return;
    this.landing = undefined;
    this.zoom = l.zoom;
    this.resize();
    const ship = this.ship!, { ramp, lights, ground } = this.shipParts;
    ship.position.copy(ground);
    ship.rotation.y = 0.2;
    ramp.rotation.x = RAMP_DOWN;
    lights.emissiveIntensity = 1;
    this.scene.remove(l.dust);
    for (const dr of this.drones.values()) if (!dr.home) dr.obj.visible = true;
    this.shadowsDirty = true;
    this.wake();
  }

  /** How far a point is from the camera: nearer labels win. */
  camDistance(p: THREE.Vector3): number {
    return this.cam.position.distanceTo(p);
  }

  wake(): void {
    this.lastInteract = performance.now();
    this.dirty = true;
    if (!this.running) { this.running = true; requestAnimationFrame(this.loop); }
  }

  private loop = (now: number): void => {
    const drones = [...this.drones.values()];
    const moving = drones.some((d) => d.obj.visible && d.obj.position.distanceToSquared(d.target) > 0.0004);
    // Working drones keep the scene alive; nothing else animates without input.
    const working = drones.some((d) => d.work) || !!this.archBlink;
    const animating = moving || working || !!this.fly || !!this.landing || now - this.lastInteract < IDLE_MS;
    if (animating && now - this.lastRender >= FRAME_MS) {
      const t = now / 1000;
      if (this.fly) this.stepFly(now);
      if (this.landing) this.stepLanding(now);
      // The arch checking: its light blinks (about once a second).
      if (this.archBlink) this.archBlink.color.setHex(Math.sin(t * 6) > 0 ? ARCH_COLOR.checking : 0x6b5a33);
      for (const d of drones) {
        if (d.work) this.weld(d, now, t);
        else {
          d.obj.position.x += (d.target.x - d.obj.position.x) * 0.05;
          d.obj.position.z += (d.target.z - d.obj.position.z) * 0.05;
          d.obj.position.y = d.target.y + Math.sin(t * 2.2 + d.phase) * 0.06;
          d.obj.rotation.y = t * 0.8 + d.phase;
          d.obj.rotation.z *= 0.9;
          if (d.home && d.obj.position.distanceToSquared(d.target) < 0.01) d.obj.visible = false;
        }
      }
      this.dirty = true;
    }
    if (this.dirty && now - this.lastRender >= 16) {
      if (this.shadowsDirty) { this.renderer.shadowMap.needsUpdate = true; this.shadowsDirty = false; }
      this.renderer.render(this.scene, this.cam);
      this.onProject((p) => this.project(p));
      this.dirty = false;
      this.lastRender = now;
      this.frames++;
    }
    if (now - this.fpsT >= 1000) {
      this.onFrame({ fps: this.frames, calls: this.renderer.info.render.calls, idle: false });
      this.frames = 0;
      this.fpsT = now;
    }
    if (!animating && !this.dirty) {
      this.running = false;
      this.onFrame({ fps: 0, calls: this.renderer.info.render.calls, idle: true });
      return;
    }
    requestAnimationFrame(this.loop);
  };

  /**
   * One frame of work. The drone's path is the outline of the building's box
   * pushed out by WALL_GAP: it slides along it (the short way round, corners
   * included) to a spot on a wall, eased, and welds there for a while. A
   * drone coming from elsewhere joins the outline at its nearest point.
   */
  private weld(d: Drone, now: number, t: number): void {
    const w = d.work!;
    const x0 = w.x0 - WALL_GAP, x1 = w.x1 + WALL_GAP, z0 = w.z0 - WALL_GAP, z1 = w.z1 + WALL_GAP;
    const W = x1 - x0, D = z1 - z0, P = 2 * (W + D);
    // The four walls, going round: front (+z), right (+x), back (-z), left (-x); each one's start along the outline.
    const walls = [
      { nx: 0, nz: 1, s0: 0, len: W },
      { nx: 1, nz: 0, s0: W, len: D },
      { nx: 0, nz: -1, s0: W + D, len: W },
      { nx: -1, nz: 0, s0: 2 * W + D, len: D },
    ];
    const along = (s: number): [number, number] => {
      s = ((s % P) + P) % P;
      if (s < W) return [x0 + s, z1];
      if ((s -= W) < D) return [x1, z1 - s];
      if ((s -= D) < W) return [x1 - s, z0];
      return [x0, z0 + (s - W)];
    };
    const p = d.obj.position;
    if (d.s === undefined) {
      // The nearest point of the outline to where the drone is now.
      const cx = THREE.MathUtils.clamp(p.x, x0, x1), cz = THREE.MathUtils.clamp(p.z, z0, z1);
      const options: [number, number][] = [
        [cx - x0, Math.hypot(p.x - cx, p.z - z1)],
        [W + (z1 - cz), Math.hypot(p.x - x1, p.z - cz)],
        [W + D + (x1 - cx), Math.hypot(p.x - cx, p.z - z0)],
        [2 * W + D + (cz - z0), Math.hypot(p.x - x0, p.z - cz)],
      ];
      d.s = options.reduce((a, b) => (b[1] < a[1] ? b : a))[0];
      d.sTo = d.s;
      d.yTo = THREE.MathUtils.clamp(p.y, w.y0 + 0.15, Math.max(w.y0 + 0.15, w.y1 - 0.1));
    }
    if (now >= d.nextSpot) {
      // A wall, mostly one the camera sees (and longer walls more), then a spot on it, away from the corners.
      const look = new THREE.Vector2(this.offset.x, this.offset.z).normalize();
      const weights = walls.map((f) => Math.max(0.1, f.nx * look.x + f.nz * look.y) * f.len);
      let r = Math.random() * weights.reduce((a, b) => a + b, 0);
      const f = walls.find((_, i) => (r -= weights[i]!) <= 0) ?? walls[0]!;
      d.sTo = f.s0 + f.len * (0.15 + Math.random() * 0.7);
      d.yTo = w.y0 + 0.15 + Math.random() * Math.max(0, w.y1 - w.y0 - 0.25);
      d.nextSpot = now + 1600 + Math.random() * 1800;
    }
    // Round the outline the short way, eased; the drone follows the point there.
    const left = ((d.sTo - d.s) % P + P * 1.5) % P - P / 2;
    d.s += Math.sign(left) * Math.min(Math.abs(left), Math.max(Math.abs(left) * 0.06, 0.004));
    const [tx, tz] = along(d.s);
    p.x += (tx - p.x) * 0.15;
    p.z += (tz - p.z) * 0.15;
    p.y += (d.yTo - p.y) * 0.06 + Math.sin(t * 9 + d.phase) * 0.004;
    // Face the wall (the nearest point of the building) and lean into the work.
    const wall = new THREE.Vector3(THREE.MathUtils.clamp(p.x, w.x0, w.x1), p.y, THREE.MathUtils.clamp(p.z, w.z0, w.z1));
    d.obj.rotation.y = Math.atan2(wall.x - p.x, wall.z - p.z);
    const arrived = Math.abs(left) < 0.02 && Math.abs(d.yTo - p.y) < 0.05 && Math.hypot(tx - p.x, tz - p.z) < 0.05;
    d.obj.rotation.z = THREE.MathUtils.lerp(d.obj.rotation.z, arrived ? 0.25 : 0, 0.1);
    // Welding: a spark between the drone and the wall, flickering.
    const on = arrived && Math.sin(t * 37 + d.phase) + Math.sin(t * 23) > 0.3;
    d.spark.visible = on;
    d.light.intensity = on ? 0.8 + Math.random() * 1.2 : 0;
    if (on) {
      d.spark.position.lerpVectors(p, wall, 0.6).setY(p.y - 0.12);
      d.spark.scale.setScalar(0.6 + Math.random() * 0.8);
      d.light.position.copy(d.spark.position);
    }
  }

  private project(p: THREE.Vector3): { x: number; y: number } {
    this.v.copy(p).project(this.cam);
    return { x: (this.v.x + 1) / 2 * innerWidth, y: (1 - this.v.y) / 2 * innerHeight };
  }

  private resize(): void {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    // As far as it takes to see `zoom` to each side of the target.
    const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const dist = this.zoom / (tan * (w / h));
    Object.assign(this.cam, { aspect: w / h, near: Math.max(0.5, dist - 60), far: dist + 120 });
    this.cam.position.copy(this.target).addScaledVector(this.offset, dist);
    this.cam.lookAt(this.target);
    this.cam.updateProjectionMatrix();
    this.followSun(w, h);
  }

  /** The shadow map only covers what the camera sees, so it stays sharp on a big map. */
  private followSun(w: number, h: number): void {
    const sun = this.sun;
    sun.castShadow = this.zoom <= SHADOW_MAX_ZOOM;
    sun.position.copy(this.target).add(SUN_OFFSET);
    sun.target.position.copy(this.target);
    sun.target.updateMatrixWorld();
    // In perspective the top of the screen reaches further than the target's row: a larger box.
    const ext = Math.max(this.zoom, (this.zoom * h / w) / Math.sin(TILT)) * 1.6 + 3;
    Object.assign(sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: 60 });
    sun.shadow.camera.updateProjectionMatrix();
    this.shadowsDirty = true;
  }

  /** Which building (or port, or the ship) is under a screen point, if any. */
  private pick(x: number, y: number): void {
    this.raycaster.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1), this.cam);
    const targets = [...this.modules.values()].map((m) => m.obj).concat([...this.ports.values()].map((p) => p.obj), this.ship ? [this.ship] : []);
    const hit = this.raycaster.intersectObjects(targets, true)[0];
    let o: THREE.Object3D | null = hit?.object ?? null;
    while (o && o.userData['moduleId'] === undefined && !o.userData['port'] && !o.userData['ship']) o = o.parent;
    if (o?.userData['ship']) this.onPickShip();
    else if (o?.userData['port']) this.onPickPort(o.userData['port'] as PortKind);
    else if (o) this.onPick(o.userData['moduleId'] as string);
  }

  /**
   * In development: what a long press on the land reports, to the dev server (POST /__terrain-report, see
   * vite.config.ts): the triangle under the finger (its corners and colour) and the view, so the spot can
   * be found again (?at=x,z&zoom=…). The triangle is outlined in red until the next report.
   */
  private reportTerrain(x: number, y: number): void {
    const mesh = this.land;
    this.raycaster.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1), this.cam);
    const hit = this.raycaster.intersectObject(mesh, false)[0];
    if (hit?.faceIndex === undefined || hit.faceIndex === null) return;
    const probe = (mesh.userData['probe'] as (face: number) => object)(hit.faceIndex);
    const pos = mesh.geometry.getAttribute('position');
    if (this.probeMark) { this.scene.remove(this.probeMark); this.probeMark.geometry.dispose(); }
    const pts = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(pos, hit.faceIndex! * 3 + k).add(new THREE.Vector3(0, 0.02, 0)));
    this.probeMark = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xff2244, depthTest: false }));
    this.probeMark.renderOrder = 10;
    this.scene.add(this.probeMark);
    this.wake();
    const map = this.layout.map;
    const view = { x: +(this.target.x + (map.w - 1) / 2).toFixed(2), z: +(this.target.z + (map.d - 1) / 2).toFixed(2), zoom: +this.zoom.toFixed(2) };
    const report = { time: new Date().toISOString(), url: location.search, seed: map.seed, point: { x: +(hit.point.x + (map.w - 1) / 2).toFixed(3), z: +(hit.point.z + (map.d - 1) / 2).toFixed(3) }, view, ...probe };
    const toast = document.createElement('div');
    toast.style.cssText = 'position:fixed;left:50%;bottom:18%;transform:translateX(-50%);background:#1d2b25;color:#f3ecd9;padding:8px 14px;border-radius:10px;font:14px system-ui;z-index:99;pointer-events:none';
    toast.textContent = 'Enviando…';
    document.body.append(toast);
    fetch('/__terrain-report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(report) })
      .then((r) => { toast.textContent = r.ok ? 'Triangle reported ✓' : 'Couldn\'t report it'; })
      .catch(() => { toast.textContent = 'No se pudo reportar'; })
      .finally(() => setTimeout(() => toast.remove(), 1800));
  }

  private bindControls(): void {
    const cv = this.renderer.domElement;
    const ptrs = new Map<number, { x: number; y: number }>();
    let down: { x: number; y: number } | null = null;
    let pinch0 = 0, zoom0 = this.zoom;
    let press: ReturnType<typeof setTimeout> | undefined, longPressed = false;
    const clampZoom = (z: number) => THREE.MathUtils.clamp(z, ZOOM_MIN, ZOOM_MAX);
    const half = this.layout.half;
    let skipped = false;
    cv.addEventListener('pointerdown', (e) => {
      // A tap during the landing skips it (and does nothing else).
      if (this.landing) { this.endLanding(); skipped = true; return; }
      cv.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      down = ptrs.size === 1 ? { x: e.clientX, y: e.clientY } : null;
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a!.x - b!.x, a!.y - b!.y); zoom0 = this.zoom; }
      // In development, a long, still press on the land reports the triangle under it.
      clearTimeout(press);
      if (down && import.meta.env.DEV) { const at = down; press = setTimeout(() => { longPressed = true; this.reportTerrain(at.x, at.y); }, LONG_PRESS_MS); }
      this.wake();
    });
    cv.addEventListener('pointermove', (e) => {
      const p = ptrs.get(e.pointerId);
      if (!p) return;
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) >= TAP_PX) clearTimeout(press);
      if (ptrs.size === 1) {
        // The ground under the finger follows it: sideways along the screen's right, and up the screen away from the camera.
        const k = (2 * this.zoom) / innerWidth;
        const dx = (e.clientX - p.x) * k, dz = (e.clientY - p.y) * k / Math.sin(TILT);
        this.target.x = THREE.MathUtils.clamp(this.target.x - dx * Math.cos(YAW) - dz * Math.sin(YAW), -half.x, half.x);
        this.target.z = THREE.MathUtils.clamp(this.target.z + dx * Math.sin(YAW) - dz * Math.cos(YAW), -half.z, half.z);
      }
      p.x = e.clientX; p.y = e.clientY;
      if (ptrs.size === 2 && pinch0) {
        const [a, b] = [...ptrs.values()];
        this.zoom = clampZoom(zoom0 * pinch0 / Math.hypot(a!.x - b!.x, a!.y - b!.y));
      }
      this.resize();
      this.wake();
    });
    const up = (e: PointerEvent) => { clearTimeout(press); ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch0 = 0; };
    cv.addEventListener('pointerup', (e) => {
      if (skipped) { skipped = false; return; }
      const tap = down && !longPressed && Math.hypot(e.clientX - down.x, e.clientY - down.y) < TAP_PX;
      down = null;
      longPressed = false;
      up(e);
      if (tap) this.pick(e.clientX, e.clientY);
    });
    cv.addEventListener('pointercancel', up);
    // A long press is ours (it reports the terrain), not the browser's menu.
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom = clampZoom(this.zoom * (e.deltaY > 0 ? 1.1 : 0.9));
      this.resize();
      this.wake();
    }, { passive: false });
  }
}
