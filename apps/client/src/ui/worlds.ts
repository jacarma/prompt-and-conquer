import { createWorld, fetchWorlds } from '../backend.ts';
import type { WorldInfo } from '../backend.ts';
import { currentLang, t } from '../i18n.ts';

/**
 * The worlds' screen: where the game opens. A card per world (what is going
 * on there, without entering) and one to found a new one. Every world keeps
 * working while you look at another. Entering is a page of its own (`?w=<id>`).
 * World names are the player's: textContent only.
 */
export function showWorldsScreen(root: string, toast: (msg: string) => void, onUnpaired: () => void): void {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const screen = $('worldsScreen'), list = $('worldsList');
  document.body.classList.add('worlds-on');
  screen.hidden = false;
  $('load').style.display = 'none';

  const enter = (id: string) => { location.search = `?w=${encodeURIComponent(id)}`; };
  const ago = (iso: string) => {
    const s = (new Date(iso).getTime() - Date.now()) / 1000;
    const f = new Intl.RelativeTimeFormat(currentLang(), { numeric: 'auto' });
    const a = Math.abs(s);
    return a < 60 ? f.format(Math.round(s), 'second') : a < 3600 ? f.format(Math.round(s / 60), 'minute') : a < 86400 ? f.format(Math.round(s / 3600), 'hour') : f.format(Math.round(s / 86400), 'day');
  };
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) => {
    const e = document.createElement(tag);
    e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  function worldCard(w: WorldInfo): HTMLElement {
    const s = w.summary;
    const b = el('button', 'wcard');
    b.type = 'button';
    b.addEventListener('click', () => enter(w.id));
    const head = el('div', 'whead');
    head.append(el('b', 'px', w.name));
    if (s?.decisions) head.append(el('span', 'wask', String(s.decisions)));
    b.append(head);
    const state = !s ? '' : s.working === 1 ? t('1 dron trabajando') : s.working ? t('{n} drones trabajando', { n: s.working }) : s.awake ? t('En reposo') : t('Dormido');
    const line = el('div', `wstate${s?.working ? ' busy' : s?.awake ? '' : ' off'}`);
    line.append(el('i', 'light'), el('span', '', state));
    b.append(line);
    if (s) {
      const bits = [
        s.buildings === 1 ? t('1 edificio') : t('{n} edificios', { n: s.buildings }),
        ...(s.decisions ? [s.decisions === 1 ? t('1 decisión pendiente') : t('{n} decisiones pendientes', { n: s.decisions })] : []),
        ...(s.queue ? [t('{n} en cola', { n: s.queue })] : []),
      ];
      b.append(el('small', 'wstats', bits.join(' · ')));
      if (s.last) b.append(el('small', 'wlast', t('Última actividad: {when}', { when: ago(s.last) })));
    }
    return b;
  }

  function newCard(): HTMLElement {
    const c = el('div', 'wcard wnew');
    c.append(el('b', 'px', t('MUNDO NUEVO')));
    c.append(el('small', 'wstats', t('Empieza vacío: un proyecto nuevo, con su repo, sus drones y su mapa.')));
    const name = el('input', 'txt');
    name.maxLength = 40;
    name.placeholder = t('Nombre (si quieres)');
    name.autocomplete = 'off';
    const go = el('button', 'go', t('Fundarlo'));
    go.type = 'button';
    go.addEventListener('click', async () => {
      go.disabled = true;
      const r = await createWorld(root, name.value);
      if ('error' in r) { go.disabled = false; return toast(r.error); }
      enter(r.id);
    });
    c.append(name, go);
    return c;
  }

  let typing = false;
  async function refresh(): Promise<void> {
    const l = await fetchWorlds(root);
    if (l === 'unpaired') return onUnpaired();
    if (!l) { if (!list.childElementCount) toast(t('No se pudo leer la lista de mundos.')); return; }
    // Don't wipe a name being typed.
    if (typing) return;
    // Most recent activity first.
    const ws = [...l.worlds].sort((a, b) => (b.summary?.last ?? b.created).localeCompare(a.summary?.last ?? a.created));
    list.replaceChildren(...ws.map(worldCard), newCard());
    const input = list.querySelector('input');
    input?.addEventListener('focus', () => { typing = true; });
    input?.addEventListener('blur', () => { typing = false; });
  }
  void refresh();
  // What the other worlds are doing, while this screen is open.
  setInterval(() => void refresh(), 5_000);
}
