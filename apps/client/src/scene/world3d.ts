import * as THREE from 'three';
import type { Agent, Module, Port, WorldState } from '@pac/protocol';
import type { ModelName, Models } from './models.ts';
import { loadedPieces, preloadPieces } from './models.ts';
import { blueprint, modelsOf, seedOf } from './buildings.ts';
import type { Blueprint } from './buildings.ts';
import { assembleBuilding } from './assemble.ts';
import type { Tuning } from './tuning.ts';
import { emptyTuning } from './tuning.ts';
import { GROUND_Y, Layout, buildChunks, decorate, waterPlane } from './terrain.ts';
import { generateWorld } from './worldgen.ts';
import type { WorldOpts } from './worldgen.ts';

const TILT = 0.94; // camera pitch, ~54º: the classic RTS 3/4 view
const IDLE_MS = 12000; // stop rendering after this long without anything to show
const FRAME_MS = 33; // animation cap: 30 fps
const ZOOM_MIN = 1.2, ZOOM_MAX = 14; // close enough to read an emblem on a phone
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
const PORT_MODELS = ['pirate/tower-watch', 'watercraft/boat-sail-a'];
const WATER_Y = 0.06;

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
 * A unit. At a building site it works: it hops between points around the
 * building, turns to it, and welds (a flickering spark and a warm light).
 */
interface Drone {
  obj: THREE.Object3D;
  target: THREE.Vector3;
  phase: number;
  spark: THREE.Mesh;
  light: THREE.PointLight;
  /** The middle of the building it works on, if any. */
  work?: THREE.Vector3 | undefined;
  /** Current point around the building, and when to move on. */
  spot: THREE.Vector3;
  nextSpot: number;
}
const TAP_PX = 8; // a pointer that moved less than this is a tap, not a drag

/**
 * The 3D map. Knows nothing about agents or protocols beyond WorldState:
 * `sync(state)` makes the scene match it, and it renders only on demand.
 */
export class World3D {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  private target: THREE.Vector3;
  private sun: THREE.DirectionalLight;
  readonly layout: Layout;
  private zoom = 4.6;
  private offset = new THREE.Vector3(0, Math.sin(TILT), Math.cos(TILT)).multiplyScalar(30);
  private modules = new Map<string, { sig: string; obj: THREE.Object3D; top: number }>();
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
  /** The port was tapped. */
  onPickPort: () => void = () => {};
  private port: { sig: string; obj: THREE.Object3D } | undefined;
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
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    document.body.prepend(this.renderer.domElement);

    this.scene.background = new THREE.Color('#2a5f86');
    this.scene.add(new THREE.HemisphereLight(0xe4f0ff, 0x4d5c34, 1.3));
    const sun = new THREE.DirectionalLight(0xfff0d4, 2.4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.0008;
    this.sun = sun;
    this.scene.add(sun, sun.target);

    this.scene.add(waterPlane(this.layout));
    this.scene.add(buildChunks(models, decorate(this.layout.map), this.layout));
    this.resize();
    this.bindControls();
    addEventListener('resize', () => { this.resize(); this.wake(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.wake(); });
  }

  /** Makes the scene match the world state. Cheap to call on every change. */
  sync(state: WorldState): void {
    this.lastState = state;
    for (const [id, cur] of this.modules) {
      if (state.modules[id]) continue;
      // Gone (an order discarded before it was built).
      this.scene.remove(cur.obj);
      this.modules.delete(id);
      this.shadowsDirty = true;
    }
    for (const m of Object.values(state.modules)) {
      // Finished and designed: its own building. Otherwise (or while its pieces load): the generic stack.
      const bp = m.status === 'done' && m.report?.design ? blueprint(m.report.design, seedOf(m.id), this.tuning) : undefined;
      const pieces = bp ? loadedPieces(modelsOf(bp)) : undefined;
      if (bp && !pieces) this.load(modelsOf(bp));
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
      this.modules.set(m.id, { sig, obj, top });
      this.shadowsDirty = true;
    }
    for (const a of Object.values(state.agents)) {
      // A building under construction where the unit stands: it works on it,
      // unless it is waiting for the player (then it just hovers, with a «?»).
      // Units only go to a building to work on it: a new one, or one being improved.
      const site = Object.values(state.modules).find((m) => m.tile.x === a.tile.x && m.tile.z === a.tile.z);
      const asking = state.decisions.some((d) => d.threadId === a.id);
      const top = site ? this.modules.get(site.id)?.top ?? GROUND_Y + moduleStack(site).length * FLOOR_H : undefined;
      const work = site && !asking ? this.layout.rel(site.tile.x, site.tile.z, (GROUND_Y + top!) / 2) : undefined;
      this.syncAgent(a, work, top);
    }
    this.syncPort(state.port);
    this.wake();
  }

  private syncAgent(a: Agent, work: THREE.Vector3 | undefined, siteTop?: number): void {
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
      d = { obj, target, phase: this.drones.size * 1.7, spark, light, spot: target.clone(), nextSpot: 0 };
      this.drones.set(a.id, d);
    }
    d.target.copy(target);
    d.work = work;
    if (!work) { d.spark.visible = false; d.light.intensity = 0; }
  }

  private tuningSig = '';
  /** The studio's tuning (buildings.json): every building is rebuilt with it. */
  setTuning(t: Tuning): void {
    this.tuning = t;
    this.tuningSig = String(seedOf(JSON.stringify(t)));
    if (this.lastState) this.sync(this.lastState);
  }

  /**
   * The port on the coast, once it is open: a watchtower, and its boat. The
   * boat waits at the quay with the version that is up, sails out while a new
   * one is built, and lists to one side when the last one didn't run.
   */
  private syncPort(p: Port | undefined): void {
    const sig = p?.state ?? '';
    if (this.port?.sig === sig) return;
    const pieces = p ? loadedPieces(PORT_MODELS) : undefined;
    if (p && !pieces) return this.load(PORT_MODELS);
    if (this.port) {
      this.scene.remove(this.port.obj);
      this.port = undefined;
      this.shadowsDirty = true;
    }
    if (!p || !pieces) return;
    const { harbor } = this.layout.map;
    const obj = new THREE.Group();
    obj.userData['port'] = true;
    const tower = fit(pieces.get(PORT_MODELS[0]!)!.clone(true), 1.1);
    tower.position.copy(this.layout.abs(harbor.x, harbor.z, GROUND_Y));
    obj.add(tower);
    if (p.state !== 'unsupported') {
      const boat = fit(pieces.get(PORT_MODELS[1]!)!.clone(true), 0.8);
      boat.position.copy(this.layout.abs(harbor.x + (p.state === 'building' ? 3.5 : 1.2), harbor.z + 0.3, WATER_Y - 0.02));
      boat.rotation.y = p.state === 'building' ? -Math.PI / 2 : Math.PI / 2;
      if (p.state === 'failed') boat.rotation.z = 0.35;
      obj.add(boat);
    }
    this.scene.add(obj);
    this.port = { sig, obj };
    this.shadowsDirty = true;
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

  wake(): void {
    this.lastInteract = performance.now();
    this.dirty = true;
    if (!this.running) { this.running = true; requestAnimationFrame(this.loop); }
  }

  private loop = (now: number): void => {
    const drones = [...this.drones.values()];
    const moving = drones.some((d) => d.obj.position.distanceToSquared(d.target) > 0.0004);
    // Working drones keep the scene alive; nothing else animates without input.
    const working = drones.some((d) => d.work);
    const animating = moving || working || now - this.lastInteract < IDLE_MS;
    if (animating && now - this.lastRender >= FRAME_MS) {
      const t = now / 1000;
      for (const d of drones) {
        if (d.work) this.weld(d, now, t);
        else {
          d.obj.position.x += (d.target.x - d.obj.position.x) * 0.05;
          d.obj.position.z += (d.target.z - d.obj.position.z) * 0.05;
          d.obj.position.y = d.target.y + Math.sin(t * 2.2 + d.phase) * 0.06;
          d.obj.rotation.y = t * 0.8 + d.phase;
          d.obj.rotation.z *= 0.9;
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

  /** One frame of work: fly to a spot around the building, then weld there for a while. */
  private weld(d: Drone, now: number, t: number): void {
    const c = d.work!;
    if (now >= d.nextSpot) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.5 + Math.random() * 0.2;
      // Anywhere from the bottom to the top of the building (c is its middle).
      const half = Math.max(0.3, c.y - GROUND_Y);
      d.spot.set(c.x + Math.cos(a) * r, c.y + (Math.random() * 2 - 1) * half * 0.8 + 0.1, c.z + Math.sin(a) * r);
      d.nextSpot = now + 1600 + Math.random() * 1800;
    }
    const p = d.obj.position;
    p.lerp(d.spot, 0.06);
    p.y += Math.sin(t * 9 + d.phase) * 0.004;
    // Face the building and lean into the work.
    d.obj.rotation.y = Math.atan2(c.x - p.x, c.z - p.z);
    const arrived = p.distanceToSquared(d.spot) < 0.004;
    d.obj.rotation.z = THREE.MathUtils.lerp(d.obj.rotation.z, arrived ? 0.25 : 0, 0.1);
    // Welding: a spark between the drone and the wall, flickering.
    const on = arrived && Math.sin(t * 37 + d.phase) + Math.sin(t * 23) > 0.3;
    d.spark.visible = on;
    d.light.intensity = on ? 0.8 + Math.random() * 1.2 : 0;
    if (on) {
      d.spark.position.lerpVectors(p, c, 0.55).setY(p.y - 0.12);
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
    Object.assign(this.cam, { left: -this.zoom, right: this.zoom, top: this.zoom * h / w, bottom: -this.zoom * h / w });
    this.cam.position.copy(this.target).add(this.offset);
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
    const ext = Math.max(this.zoom, (this.zoom * h / w) / Math.sin(TILT)) + 3;
    Object.assign(sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: 60 });
    sun.shadow.camera.updateProjectionMatrix();
    this.shadowsDirty = true;
  }

  /** Which building is under a screen point, if any. */
  private pick(x: number, y: number): void {
    this.raycaster.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1), this.cam);
    const hit = this.raycaster.intersectObjects([...this.modules.values()].map((m) => m.obj).concat(this.port ? [this.port.obj] : []), true)[0];
    let o: THREE.Object3D | null = hit?.object ?? null;
    while (o && o.userData['moduleId'] === undefined && !o.userData['port']) o = o.parent;
    if (o?.userData['port']) this.onPickPort();
    else if (o) this.onPick(o.userData['moduleId'] as string);
  }

  private bindControls(): void {
    const cv = this.renderer.domElement;
    const ptrs = new Map<number, { x: number; y: number }>();
    let down: { x: number; y: number } | null = null;
    let pinch0 = 0, zoom0 = this.zoom;
    const clampZoom = (z: number) => THREE.MathUtils.clamp(z, ZOOM_MIN, ZOOM_MAX);
    const half = this.layout.half;
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      down = ptrs.size === 1 ? { x: e.clientX, y: e.clientY } : null;
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a!.x - b!.x, a!.y - b!.y); zoom0 = this.zoom; }
      this.wake();
    });
    cv.addEventListener('pointermove', (e) => {
      const p = ptrs.get(e.pointerId);
      if (!p) return;
      if (ptrs.size === 1) {
        const k = (2 * this.zoom) / innerWidth;
        this.target.x = THREE.MathUtils.clamp(this.target.x - (e.clientX - p.x) * k, -half.x, half.x);
        this.target.z = THREE.MathUtils.clamp(this.target.z - (e.clientY - p.y) * k / Math.sin(TILT), -half.z, half.z);
      }
      p.x = e.clientX; p.y = e.clientY;
      if (ptrs.size === 2 && pinch0) {
        const [a, b] = [...ptrs.values()];
        this.zoom = clampZoom(zoom0 * pinch0 / Math.hypot(a!.x - b!.x, a!.y - b!.y));
      }
      this.resize();
      this.wake();
    });
    const up = (e: PointerEvent) => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch0 = 0; };
    cv.addEventListener('pointerup', (e) => {
      const tap = down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < TAP_PX;
      down = null;
      up(e);
      if (tap) this.pick(e.clientX, e.clientY);
    });
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom = clampZoom(this.zoom * (e.deltaY > 0 ? 1.1 : 0.9));
      this.resize();
      this.wake();
    }, { passive: false });
  }
}
