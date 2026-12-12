import * as THREE from 'three';
import type { WorldState } from '@pac/protocol';
import type { PortKind, World3D } from '../scene/world3d.ts';
import { t } from '../i18n.ts';

type Project = (p: THREE.Vector3) => { x: number; y: number };

/**
 * HTML labels and markers pinned to the 3D map. Data only ever reaches the
 * DOM through textContent: names and messages come from agents.
 */
export function createOverlay(
  root: HTMLElement,
  world: World3D,
  getState: () => WorldState,
  onMarker: (decisionId: string | null, incidentMessage?: string) => void,
  onModule: (moduleId: string) => void,
  onPort: (kind: PortKind) => void = () => {},
  onShip: () => void = () => {},
) {
  const layout = world.layout;
  const els = new Map<string, HTMLElement>();
  let seen = new Set<string>();

  const el = (key: string, make: () => HTMLElement): HTMLElement => {
    seen.add(key);
    let e = els.get(key);
    if (!e) { e = make(); root.appendChild(e); els.set(key, e); }
    return e;
  };
  const div = (cls: string) => () => { const d = document.createElement('div'); d.className = cls; return d; };
  /** The point is the label's top (default), its bottom, or its middle. */
  const at = (e: HTMLElement, p: { x: number; y: number }, anchor: boolean | 'middle' = false) => {
    e.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, ${anchor === 'middle' ? '-50%' : anchor ? '-100%' : '0'})`;
  };
  // Where buildings' names go: on their front like a shop sign; ?labels=floor | roof to compare.
  const q = new URLSearchParams(location.search).get('labels');
  const where = q === 'floor' || q === 'roof' ? q : 'facade';
  /** Each label's size, measured again only when its text changes (measuring forces a layout). */
  const sizes = new WeakMap<HTMLElement, { text: string; w: number; h: number }>();
  const sizeOf = (e: HTMLElement) => {
    const t = e.textContent ?? '';
    let s = sizes.get(e);
    if (s?.text !== t) { s = { text: t, w: e.offsetWidth, h: e.offsetHeight }; sizes.set(e, s); }
    return s;
  };
  const text = (e: HTMLElement, t: string) => { if (e.firstChild?.textContent !== t) { e.replaceChildren(document.createTextNode(t)); } };

  function marker(key: string, kind: 'ask' | 'fire', label: string, onClick: () => void) {
    return el(key, () => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `mark ${kind}`;
      b.setAttribute('aria-label', label);
      const s = document.createElement('span');
      s.className = 'px';
      s.textContent = kind === 'ask' ? '?' : '!';
      b.appendChild(s);
      b.addEventListener('click', onClick);
      return b;
    });
  }

  function update(project: Project) {
    const state = getState();
    seen = new Set();
    // Buildings' names, to sort out after placing them: where on screen, and how far from the camera.
    const names: { e: HTMLElement; x: number; y: number; dist: number }[] = [];

    for (const m of Object.values(state.modules)) {
      // A button: tapping a building's name opens what it is and what was done.
      const tag = el(`mod:${m.id}`, () => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset['module'] = m.id;
        b.addEventListener('click', () => onModule(m.id));
        return b;
      });
      const fire = m.incidents.length > 0;
      tag.className = `tag px pick${fire ? ' fire' : ''}${m.status === 'done' ? '' : ' wip'}`;
      // No percentage: an agent's work can't be measured honestly before it's done.
      text(tag, m.status === 'done' ? m.name.toUpperCase() : `${m.name.toUpperCase()} · ${t('EN OBRA')}`);
      const spot = world.labelSpot(state, m.id, where) ?? layout.rel(m.tile.x, m.tile.z + 0.55, 0.15);
      const p = project(spot);
      const s = sizeOf(tag);
      // Its box's middle, whatever point it hangs from.
      const y = where === 'roof' ? p.y - s.h / 2 : where === 'facade' ? p.y : p.y + s.h / 2;
      names.push({ e: tag, x: p.x, y, dist: world.camDistance(spot) });
      at(tag, p, where === 'roof' ? true : where === 'facade' ? 'middle' : false);

      // Questions are shown on the unit that asks them; the building only shows fires.
      const top = world.moduleTop(state, m.id);
      if (top && fire) {
        const mk = marker(`mark:${m.id}:fire`, 'fire', `Incidente en ${m.name}`, () => {
          const s = getState();
          const d = s.decisions.find((x) => x.moduleId === m.id);
          onMarker(d?.interruptId ?? null, s.modules[m.id]?.incidents[0]?.message);
        });
        at(mk, project(top), true);
      }
    }

    // Two names that overlap: only the nearer one shows (nearest first, each against those already shown).
    const shown: { x: number; y: number; w: number; h: number }[] = [];
    for (const n of names.sort((a, b) => a.dist - b.dist)) {
      const { w, h } = sizeOf(n.e);
      const hit = shown.some((r) => Math.abs(r.x - n.x) * 2 < r.w + w && Math.abs(r.y - n.y) * 2 < r.h + h);
      n.e.classList.toggle('hid', hit);
      if (!hit) shown.push({ x: n.x, y: n.y, w, h });
    }

    // Units: what each one is doing right now (so a long job visibly isn't stuck), and a «?» when it waits for you.
    for (const a of Object.values(state.agents)) {
      const pos = world.dronePos(a.id);
      if (!pos) continue;
      if (a.activity && a.activity !== t('En el campamento')) {
        const tag = el(`act:${a.id}`, div('tag act'));
        text(tag, a.activity);
        at(tag, project(pos.clone().setY(pos.y - 0.35)));
      }
      const decision = state.decisions.find((d) => d.threadId === a.id);
      if (decision) {
        const mk = marker(`mark:agent:${a.id}`, 'ask', t('El agente te pregunta algo'), () => {
          onMarker(getState().decisions.find((d) => d.threadId === a.id)?.interruptId ?? null);
        });
        at(mk, project(pos.clone().setY(pos.y + 0.3)), true);
      }
    }

    const discovered = Object.values(state.territories);
    for (const ter of discovered) {
      const tag = el(`ter:${ter.id}`, div('tag px'));
      text(tag, ter.name.toUpperCase());
      const pos = layout.rel(ter.tile.x, ter.tile.z, 1.0);
      at(tag, project(pos));
      const decision = state.decisions.find((d) => d.territoryId === ter.id);
      if (decision) {
        const mk = marker(`mark:ter:${ter.id}`, 'ask', t('Decisión sobre {name}', { name: ter.name }), () => onMarker(decision.interruptId));
        at(mk, project(pos.clone().setY(1.6)), true);
      }
    }
    // The ways out of the peninsula, until something is built there.
    const { harbor, pass } = layout.map;
    const harborUsed = discovered.some((ter) => ter.tile.x === harbor.x - layout.map.base.x && ter.tile.z === harbor.z - layout.map.base.z);
    if (!harborUsed && !state.port) {
      const coast = el('way:harbor', div('tag px fog'));
      text(coast, t('COSTA · SIN PUERTO'));
      at(coast, project(layout.abs(harbor.x, harbor.z, 0.6)));
    }
    // The ports, once opened (closed ones too): their name and state; tapping opens their card.
    const p = state.port, r = state.remote;
    const ports: [PortKind, string, string | undefined][] = [
      ['preview', t('PUERTO PREVIEW'), !p ? undefined
        : p.state === 'closed' ? t('CERRADO') : p.state === 'ready' ? t('ABIERTO') : p.state === 'building' ? t('PREPARANDO')
        : p.state === 'failed' ? t('AVERIADO') : t('SIN NADA QUE MOSTRAR')],
      ['github', t('PUERTO GITHUB'), !r ? undefined
        : r.state === 'closed' ? t('CERRADO') : r.state === 'copying' ? t('COPIANDO') : r.state === 'failed' ? t('NO SE PUDO COPIAR') : t('AL DÍA')],
    ];
    for (const [kind, name, state2] of ports) {
      if (!state2) continue;
      const tag = el(`port:${kind}`, () => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tag px pick two';
        b.addEventListener('click', () => onPort(kind));
        return b;
      });
      tag.classList.toggle('shut', state2 === t('CERRADO'));
      text(tag, `${name}\n${state2}`);
      const spot = world.portTile(kind);
      at(tag, project(layout.abs(spot.x, spot.z, 1.9)), true);
    }
    // The ship's name opens the world's rules (the town hall's laws).
    const ship = el('ship', () => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tag px pick';
      b.addEventListener('click', onShip);
      return b;
    });
    text(ship, state.queue ? t('NAVE · {n} EN COLA', { n: state.queue }) : t('NAVE'));
    ship.classList.toggle('hid', world.landingNow);
    at(ship, project(world.shipLabelSpot()));
    const gate = el('way:pass', div('tag px fog'));
    text(gate, t('PASO · SIN DEFENSAS'));
    at(gate, project(layout.abs(pass.x, layout.map.rangeEnd, 0.6)));

    for (const [key, e] of els) if (!seen.has(key)) { e.remove(); els.delete(key); }
  }

  return { update };
}
