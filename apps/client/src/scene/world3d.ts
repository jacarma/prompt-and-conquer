import * as THREE from 'three';
import type { Agent, Module, WorldState } from '@pac/protocol';
import type { ModelName, Models } from './models.ts';
import { GROUND_Y, Layout, buildChunks, decorate, waterPlane } from './terrain.ts';
import { generateWorld } from './worldgen.ts';
import type { WorldOpts } from './worldgen.ts';

const TILT = 0.94; // camera pitch, ~54º: the classic RTS 3/4 view
const IDLE_MS = 12000; // stop rendering after this long without anything to show
const FRAME_MS = 33; // animation cap: 30 fps
const ZOOM_MIN = 2.2, ZOOM_MAX = 14;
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

interface Drone { obj: THREE.Object3D; target: THREE.Vector3; phase: number }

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
  private modules = new Map<string, { sig: string; obj: THREE.Object3D }>();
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
    for (const m of Object.values(state.modules)) {
      const stack = moduleStack(m);
      const sig = stack.join('|');
      const cur = this.modules.get(m.id);
      if (cur?.sig === sig) continue;
      if (cur) this.scene.remove(cur.obj);
      const obj = new THREE.Group();
      stack.forEach((name, i) => {
        const piece = this.models[name].clone(true);
        piece.position.copy(this.layout.rel(m.tile.x, m.tile.z, GROUND_Y + i * FLOOR_H));
        obj.add(piece);
      });
      this.scene.add(obj);
      this.modules.set(m.id, { sig, obj });
      this.shadowsDirty = true;
    }
    for (const a of Object.values(state.agents)) this.syncAgent(a);
    this.wake();
  }

  private syncAgent(a: Agent): void {
    const target = this.layout.rel(a.tile.x, a.tile.z, 1.5).add(new THREE.Vector3(0.35, 0, 0.25));
    const d = this.drones.get(a.id);
    if (d) { d.target.copy(target); return; }
    const obj = this.models['enemy-ufo-a'].clone(true);
    obj.scale.setScalar(0.28);
    obj.traverse((o) => { o.castShadow = false; });
    obj.position.copy(target);
    this.scene.add(obj);
    this.drones.set(a.id, { obj, target, phase: this.drones.size * 1.7 });
  }

  /** Top of a module, for markers. */
  moduleTop(state: WorldState, moduleId: string): THREE.Vector3 | null {
    const m = state.modules[moduleId];
    if (!m) return null;
    return this.layout.rel(m.tile.x, m.tile.z, GROUND_Y + moduleStack(m).length * FLOOR_H + 0.3);
  }

  wake(): void {
    this.lastInteract = performance.now();
    this.dirty = true;
    if (!this.running) { this.running = true; requestAnimationFrame(this.loop); }
  }

  private loop = (now: number): void => {
    const moving = [...this.drones.values()].some((d) => d.obj.position.distanceToSquared(d.target) > 0.0004);
    const animating = moving || now - this.lastInteract < IDLE_MS;
    if (animating && now - this.lastRender >= FRAME_MS) {
      const t = now / 1000;
      for (const d of this.drones.values()) {
        d.obj.position.x += (d.target.x - d.obj.position.x) * 0.05;
        d.obj.position.z += (d.target.z - d.obj.position.z) * 0.05;
        d.obj.position.y = d.target.y + Math.sin(t * 2.2 + d.phase) * 0.06;
        d.obj.rotation.y = t * 0.8 + d.phase;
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

  private bindControls(): void {
    const cv = this.renderer.domElement;
    const ptrs = new Map<number, { x: number; y: number }>();
    let pinch0 = 0, zoom0 = this.zoom;
    const clampZoom = (z: number) => THREE.MathUtils.clamp(z, ZOOM_MIN, ZOOM_MAX);
    const half = this.layout.half;
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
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
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom = clampZoom(this.zoom * (e.deltaY > 0 ? 1.1 : 0.9));
      this.resize();
      this.wake();
    }, { passive: false });
  }
}
