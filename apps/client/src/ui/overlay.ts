import * as THREE from 'three';
import type { WorldState } from '@pac/protocol';
import type { World3D } from '../scene/world3d.ts';

type Project = (p: THREE.Vector3) => { x: number; y: number };

/**
 * HTML labels and markers pinned to the 3D map. Data only ever reaches the
 * DOM through textContent: names and messages come from agents.
 */
export function createOverlay(root: HTMLElement, world: World3D, getState: () => WorldState, onMarker: (decisionId: string | null, incidentMessage?: string) => void) {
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
  const at = (e: HTMLElement, p: { x: number; y: number }, anchorBottom = false) => {
    e.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, ${anchorBottom ? '-100%' : '0'})`;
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

    for (const m of Object.values(state.modules)) {
      const tag = el(`mod:${m.id}`, div('tag px'));
      const fire = m.incidents.length > 0;
      tag.className = `tag px${fire ? ' fire' : ''}`;
      const status = m.status === 'done' ? '' : ` · ${m.progress}%`;
      let label = tag.querySelector<HTMLElement>('.label');
      if (!label) { label = document.createElement('span'); label.className = 'label'; tag.prepend(label); }
      text(label, `${m.name.toUpperCase()}${status}`);
      let bar = tag.querySelector<HTMLElement>('.bar i');
      if (m.status !== 'done') {
        if (!bar) { const b = document.createElement('span'); b.className = 'bar'; bar = document.createElement('i'); b.appendChild(bar); tag.appendChild(b); }
        bar.style.width = `${m.progress}%`;
      } else tag.querySelector('.bar')?.remove();
      at(tag, project(layout.rel(m.tile.x, m.tile.z + 0.55, 0.15)));

      const top = world.moduleTop(state, m.id);
      const decision = state.decisions.find((d) => d.moduleId === m.id);
      if (top && (decision || fire)) {
        const kind = fire ? 'fire' : 'ask';
        const mk = marker(`mark:${m.id}:${kind}`, kind, fire ? `Incidente en ${m.name}` : `Pregunta sobre ${m.name}`, () => {
          const s = getState();
          const d = s.decisions.find((x) => x.moduleId === m.id);
          onMarker(d?.interruptId ?? null, s.modules[m.id]?.incidents[0]?.message);
        });
        at(mk, project(top), true);
      }
    }

    const discovered = Object.values(state.territories);
    for (const t of discovered) {
      const tag = el(`ter:${t.id}`, div('tag px'));
      text(tag, t.name.toUpperCase());
      const pos = layout.rel(t.tile.x, t.tile.z, 1.0);
      at(tag, project(pos));
      const decision = state.decisions.find((d) => d.territoryId === t.id);
      if (decision) {
        const mk = marker(`mark:ter:${t.id}`, 'ask', `Decisión sobre ${t.name}`, () => onMarker(decision.interruptId));
        at(mk, project(pos.clone().setY(1.6)), true);
      }
    }
    // The ways out of the peninsula, until something is built there.
    const { harbor, pass } = layout.map;
    const harborUsed = discovered.some((t) => t.tile.x === harbor.x - layout.map.base.x && t.tile.z === harbor.z - layout.map.base.z);
    if (!harborUsed) {
      const port = el('way:harbor', div('tag px fog'));
      text(port, 'COSTA · SIN PUERTO');
      at(port, project(layout.abs(harbor.x, harbor.z, 0.6)));
    }
    const gate = el('way:pass', div('tag px fog'));
    text(gate, 'PASO · SIN DEFENSAS');
    at(gate, project(layout.abs(pass.x, layout.map.rangeEnd, 0.6)));

    for (const [key, e] of els) if (!seen.has(key)) { e.remove(); els.delete(key); }
  }

  return { update };
}
