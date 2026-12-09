import * as THREE from 'three';
import { BASES, EMBLEMS, FACADES } from '@pac/protocol';
import type { BaseId, Design, EmblemId, FacadeId } from '@pac/protocol';
import { assembleBuilding } from '../scene/assemble.ts';
import type { Blueprint } from '../scene/buildings.ts';
import { keyOf, modelsOf, variants } from '../scene/buildings.ts';
import { loadedPieces, preloadPieces } from '../scene/models.ts';
import type { BodyTune, EmblemTune, Tuning } from '../scene/tuning.ts';
import { authHeaders } from '../backend.ts';
import { readTuning } from '../scene/tuning.ts';

/**
 * The building studio (/estudio): one building on its tile, every combination
 * of the catalog, and sliders to fix where the emblem and the clock go. The
 * tuning is saved to the bridge (buildings.json) and the map builds with it.
 * Same assembly as the map, so what is tuned here is what the map shows.
 */

const TILT = 0.94; // the map's camera pitch
const SPACING = 1.7; // between buildings in the street

type Target = 'emblem' | 'clock' | 'body';

interface Slider { label: string; min: number; max: number; step: number; get: () => number; set: (v: number) => void }

export async function startStudio(root: HTMLElement): Promise<void> {
  const base = new URL(import.meta.env.BASE_URL, location.href);
  const params = new URLSearchParams(location.search);
  let tuning: Tuning = await fetch(new URL('buildings.json', base), { cache: 'no-store', headers: authHeaders() }).then((r) => r.json()).then(readTuning, () => readTuning(null));
  // Looking at a body creates an empty entry; only real values count as changes.
  const clean = (t: Tuning): Tuning => {
    const out: Tuning = { bodies: {}, emblems: {} };
    for (const [k, v] of Object.entries(t.bodies)) {
      const b: BodyTune = { ...v };
      for (const f of ['emblem', 'clock'] as const) if (b[f] && !Object.keys(b[f]!).length) delete b[f];
      if (Object.keys(b).length) out.bodies[k] = b;
    }
    for (const [k, v] of Object.entries(t.emblems)) if (Object.keys(v).length) out.emblems[k] = v;
    return out;
  };
  let saved = JSON.stringify(clean(tuning));

  const pick = <T extends string>(v: string | null, ok: Record<string, unknown>, d: T): T => (v && Object.hasOwn(ok, v) ? (v as T) : d);
  const design: Design = {
    base: pick<BaseId>(params.get('base'), BASES, 'shop'),
    emblem: pick<EmblemId>(params.get('emblem'), EMBLEMS, 'tomato'),
    facade: pick<FacadeId>(params.get('facade'), FACADES, 'clock'),
    size: (Math.min(4, Math.max(1, Number(params.get('size')) || 2)) as Design['size']),
  };
  let variant = Number(params.get('v')) || 0;
  let street = params.get('street') === '1';
  let target: Target = 'emblem';

  // --- Scene: the map's light and camera, one tile, render on demand.
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  root.querySelector('.stage')!.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#2a5f86');
  scene.add(new THREE.HemisphereLight(0xe4f0ff, 0x4d5c34, 1.3));
  const sun = new THREE.DirectionalLight(0xfff0d4, 2.4);
  sun.position.set(-6, 12, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8 });
  scene.add(sun);
  const ground = new THREE.Mesh(new THREE.BoxGeometry(60, 0.2, 60), new THREE.MeshStandardMaterial({ color: 0x58b97a }));
  ground.position.y = -0.1;
  ground.receiveShadow = true;
  scene.add(ground);
  const tileMark = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12 }));
  tileMark.rotation.x = -Math.PI / 2;
  tileMark.position.y = 0.005;
  scene.add(tileMark);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  let azimuth = 0, zoom = 2.2;
  const lookAt = new THREE.Vector3(0, 0.8, 0);
  const world = new THREE.Group();
  scene.add(world);
  let built: { bp: Blueprint; obj: THREE.Object3D; x: number }[] = [];

  const stage = root.querySelector<HTMLElement>('.stage')!;
  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    renderer.setSize(w, h);
    Object.assign(cam, { left: -zoom, right: zoom, top: (zoom * h) / w, bottom: (-zoom * h) / w });
    const off = new THREE.Vector3(Math.sin(azimuth) * Math.cos(TILT), Math.sin(TILT), Math.cos(azimuth) * Math.cos(TILT)).multiplyScalar(30);
    cam.position.copy(lookAt).add(off);
    cam.lookAt(lookAt);
    cam.updateProjectionMatrix();
    draw();
  }
  let pending = false;
  function draw() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; renderer.render(scene, cam); });
  }

  // --- Building(s).
  const current = (): Blueprint[] => variants(design);
  async function rebuild() {
    const all = current();
    variant = Math.min(variant, all.length - 1);
    const shown = street ? all.map((bp, i) => ({ bp, x: (i - (all.length - 1) / 2) * SPACING })) : [{ bp: all[variant]!, x: 0 }];
    const need = [...new Set(shown.flatMap((s) => modelsOf(s.bp)))];
    status('Cargando piezas…');
    await preloadPieces(need);
    const pieces = loadedPieces(need)!;
    world.clear();
    built = shown.map(({ bp, x }) => {
      const a = assembleBuilding(bp, pieces, tuning);
      a.obj.position.x = x;
      a.obj.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
      world.add(a.obj);
      return { bp, obj: a.obj, x };
    });
    const tallest = Math.max(...built.map((b) => new THREE.Box3().setFromObject(b.obj).max.y));
    lookAt.set(0, tallest / 2, 0);
    zoom = street ? Math.max(2.2, (all.length * SPACING) / 2 + 0.6) : Math.max(1.6, tallest * 0.75 + 0.6);
    tileMark.visible = !street;
    resize();
    render();
  }

  // --- Panel.
  const $ = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const chips = (el: HTMLElement, items: [string, string][], isOn: (id: string) => boolean, onPick: (id: string) => void) => {
    el.replaceChildren(...items.map(([id, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = label;
      b.setAttribute('aria-pressed', String(isOn(id)));
      b.addEventListener('click', () => onPick(id));
      return b;
    }));
  };
  const status = (t: string) => { $('.st-status').textContent = t; };
  const bodyTune = (): BodyTune => (tuning.bodies[keyOf(current()[variant]!)] ??= {});
  const emblemPath = (): string | undefined => current()[variant]!.emblem;
  const emblemTune = (): EmblemTune | undefined => { const p = emblemPath(); return p ? (tuning.emblems[p] ??= {}) : undefined; };

  function sliders(): Slider[] {
    if (target === 'emblem') {
      const b = bodyTune(), e = emblemTune();
      if (!e) return [];
      const em = () => (b.emblem ??= {});
      return [
        { label: 'Altura (en este edificio)', min: -1, max: 1, step: 0.01, get: () => b.emblem?.dy ?? 0, set: (v) => { em().dy = v; } },
        { label: 'Delante / detrás', min: -0.7, max: 0.7, step: 0.01, get: () => b.emblem?.dz ?? 0, set: (v) => { em().dz = v; } },
        { label: 'Izquierda / derecha', min: -0.7, max: 0.7, step: 0.01, get: () => b.emblem?.dx ?? 0, set: (v) => { em().dx = v; } },
        { label: 'Tamaño (este emblema, en todos)', min: 0.3, max: 3, step: 0.05, get: () => e.scale ?? 1, set: (v) => { e.scale = v; } },
        { label: 'Giro (este emblema)', min: -3.14, max: 3.14, step: 0.05, get: () => e.rot ?? 0, set: (v) => { e.rot = v; } },
        { label: 'Hundir / subir (este emblema)', min: -0.5, max: 0.5, step: 0.01, get: () => e.dy ?? 0, set: (v) => { e.dy = v; } },
      ];
    }
    if (target === 'clock') {
      const b = bodyTune();
      if (current()[variant]!.clockAt === undefined) return [];
      const c = () => (b.clock ??= {});
      return [
        { label: 'Altura', min: -2, max: 2, step: 0.01, get: () => b.clock?.dy ?? 0, set: (v) => { c().dy = v; } },
        { label: 'Izquierda / derecha', min: -0.7, max: 0.7, step: 0.01, get: () => b.clock?.dx ?? 0, set: (v) => { c().dx = v; } },
        { label: 'Pegado a la pared', min: -0.7, max: 0.4, step: 0.01, get: () => b.clock?.dz ?? 0, set: (v) => { c().dz = v; } },
        { label: 'Tamaño', min: 0.03, max: 0.4, step: 0.005, get: () => b.clock?.r ?? 0.1, set: (v) => { c().r = v; } },
      ];
    }
    const b = bodyTune();
    return [{ label: 'Escala del edificio', min: 0.5, max: 2, step: 0.02, get: () => b.scale ?? 1, set: (v) => { b.scale = v; } }];
  }

  let tuneTimer = 0;
  function render() {
    const all = current();
    const bp = all[variant]!;
    chips($('.st-base'), Object.keys(BASES).map((id) => [id, id]), (id) => id === design.base, (id) => { design.base = id as BaseId; variant = 0; void rebuild(); });
    chips($('.st-size'), ['1', '2', '3', '4'].map((n) => [n, n]), (n) => Number(n) === design.size, (n) => { design.size = Number(n) as Design['size']; variant = 0; void rebuild(); });
    chips($('.st-facade'), Object.keys(FACADES).map((id) => [id, id]), (id) => id === design.facade, (id) => { design.facade = id as FacadeId; void rebuild(); });
    const sel = $<HTMLSelectElement>('.st-emblem');
    if (!sel.options.length) for (const id of Object.keys(EMBLEMS)) sel.add(new Option(id, id));
    sel.value = design.emblem;
    $('.st-variant').textContent = street ? `Calle: ${all.length} variantes · toca una` : `Variante ${variant + 1} / ${all.length}`;
    $('.st-model').textContent = keyOf(bp).replace(/[a-z]+\//g, '').replace(/\+/g, ' + ');
    const off = tuning.bodies[keyOf(bp)]?.off === true;
    $<HTMLButtonElement>('.st-off').setAttribute('aria-pressed', String(off));
    $<HTMLButtonElement>('.st-street').setAttribute('aria-pressed', String(street));
    chips($('.st-target'), [['emblem', 'Emblema'], ['clock', 'Reloj'], ['body', 'Edificio']], (id) => id === target, (id) => { target = id as Target; render(); });
    const list = sliders();
    $('.st-sliders').replaceChildren(...(list.length ? list.map((s) => {
      const row = document.createElement('label');
      row.className = 'sl';
      const name = document.createElement('span');
      const val = document.createElement('b');
      const input = document.createElement('input');
      Object.assign(input, { type: 'range', min: String(s.min), max: String(s.max), step: String(s.step), value: String(s.get()) });
      const show = () => { name.textContent = s.label; val.textContent = Number(input.value).toFixed(2); };
      show();
      input.addEventListener('input', () => {
        s.set(Number(input.value));
        show();
        dirty();
        // Rebuild at most every 60 ms while dragging.
        clearTimeout(tuneTimer);
        tuneTimer = window.setTimeout(() => void rebuild(), 60);
      });
      row.append(name, val, input);
      return row;
    }) : [Object.assign(document.createElement('p'), { className: 'st-none', textContent: target === 'emblem' ? 'Este edificio no tiene emblema.' : 'Este edificio no tiene reloj.' })]));
    dirty();
  }
  function dirty() {
    const changed = JSON.stringify(clean(tuning)) !== saved;
    $<HTMLButtonElement>('.st-save').disabled = !changed;
    status(changed ? 'Cambios sin guardar' : 'Guardado');
  }

  $('.st-prev').addEventListener('click', () => { const n = current().length; variant = (variant + n - 1) % n; void rebuild(); });
  $('.st-next').addEventListener('click', () => { variant = (variant + 1) % current().length; void rebuild(); });
  $<HTMLSelectElement>('.st-emblem').addEventListener('change', (e) => { design.emblem = (e.target as HTMLSelectElement).value as EmblemId; void rebuild(); });
  $('.st-street').addEventListener('click', () => { street = !street; void rebuild(); });
  $('.st-off').addEventListener('click', () => { const b = bodyTune(); if (b.off) delete b.off; else b.off = true; render(); });
  $('.st-dice').addEventListener('click', () => {
    const any = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]!;
    design.base = any(Object.keys(BASES)) as BaseId;
    design.size = any([1, 2, 3, 4] as const);
    design.emblem = any(Object.keys(EMBLEMS)) as EmblemId;
    design.facade = any(Object.keys(FACADES)) as FacadeId;
    variant = Math.floor(Math.random() * 8);
    street = false;
    void rebuild();
  });
  $('.st-reset').addEventListener('click', () => {
    const b = bodyTune();
    if (target === 'emblem') { delete b.emblem; const p = emblemPath(); if (p) delete tuning.emblems[p]; }
    if (target === 'clock') delete b.clock;
    if (target === 'body') delete b.scale;
    void rebuild();
  });
  $('.st-save').addEventListener('click', async () => {
    // Only what was tuned goes in the file.
    const body = JSON.stringify(clean(tuning));
    status('Guardando…');
    const r = await fetch(new URL('buildings.json', base), { method: 'PUT', headers: authHeaders({ 'content-type': 'application/json' }), body }).catch(() => null);
    if (r?.ok) { saved = body; render(); status('Guardado: el mapa lo usará al recargar'); }
    else status(r?.status === 401 ? 'No se pudo guardar: este dispositivo no está emparejado' : 'No se pudo guardar (¿el estudio está servido por el bridge?)');
  });
  $('.st-view').addEventListener('click', () => { azimuth = 0; resize(); });

  // --- Touch: drag turns the building, pinch zooms, a tap in the street picks a variant.
  const cv = renderer.domElement;
  const ptrs = new Map<number, { x: number; y: number }>();
  let pinch0 = 0, zoom0 = zoom, down: { x: number; y: number } | null = null;
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    down = ptrs.size === 1 ? { x: e.clientX, y: e.clientY } : null;
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a!.x - b!.x, a!.y - b!.y); zoom0 = zoom; }
  });
  cv.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    if (ptrs.size === 1) azimuth -= (e.clientX - p.x) * 0.01;
    p.x = e.clientX; p.y = e.clientY;
    if (ptrs.size === 2 && pinch0) { const [a, b] = [...ptrs.values()]; zoom = Math.min(12, Math.max(0.8, (zoom0 * pinch0) / Math.hypot(a!.x - b!.x, a!.y - b!.y))); }
    resize();
  });
  const up = (e: PointerEvent) => {
    const tap = down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8;
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch0 = 0;
    down = null;
    if (tap && street) {
      const r = cv.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), cam);
      const hit = ray.intersectObjects(built.map((b) => b.obj), true)[0];
      const i = hit ? built.findIndex((b) => { let o: THREE.Object3D | null = hit.object; while (o && o !== b.obj) o = o.parent; return o === b.obj; }) : -1;
      if (i >= 0) { variant = i; street = false; void rebuild(); }
    }
  };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', (e) => { e.preventDefault(); zoom = Math.min(12, Math.max(0.8, zoom * (e.deltaY > 0 ? 1.1 : 0.9))); resize(); }, { passive: false });
  addEventListener('resize', resize);

  await rebuild();
}
