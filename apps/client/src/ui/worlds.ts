import type { Backend, WorldList } from '../backend.ts';
import { t } from '../i18n.ts';

/**
 * The worlds' card: the one being played, the others, and a new one. Moving
 * restarts the bridge in the other world; the page waits for it and reloads.
 * World names are the player's: textContent only.
 */
export function createWorldsCard(worlds: NonNullable<Backend['worlds']>, toast: (msg: string) => void) {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const card = $('worldsCard'), list = $('worldsList'), name = $<HTMLInputElement>('worldName');
  const make = $<HTMLButtonElement>('worldNew');

  /** Shows the loading screen until the bridge is in another world than `from`, then reloads. */
  async function travel(label: string, from: string) {
    card.classList.remove('on');
    $('load').style.display = '';
    $('lbar').style.width = '100%';
    $('ltxt').textContent = label;
    const until = Date.now() + 60_000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 1500));
      const now = await worlds.list();
      if (now && now.current !== from) break;
    }
    location.reload();
  }

  function render(l: WorldList) {
    list.replaceChildren();
    for (const w of l.worlds) {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = w.name;
      li.append(b);
      if (w.id === l.current) {
        const here = document.createElement('small');
        here.textContent = t('Aquí estás');
        li.append(here);
      } else {
        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'ghost';
        go.textContent = t('Viajar');
        go.addEventListener('click', async () => {
          go.disabled = true;
          const error = await worlds.enter(w.id);
          if (error) { go.disabled = false; return toast(error); }
          void travel(t('Viajando a «{name}»…', { name: w.name }), l.current);
        });
        li.append(go);
      }
      list.append(li);
    }
    make.onclick = async () => {
      make.disabled = true;
      const error = await worlds.create(name.value);
      if (error) { make.disabled = false; return toast(error); }
      void travel(t('Fundando un mundo nuevo…'), l.current);
    };
  }

  $('worldsClose').addEventListener('click', () => card.classList.remove('on'));

  return {
    async open() {
      card.classList.add('on', 'busy');
      const l = await worlds.list();
      card.classList.remove('busy');
      if (!l) { card.classList.remove('on'); return toast(t('No se pudo leer la lista de mundos.')); }
      name.value = '';
      make.disabled = false;
      render(l);
    },
    close: () => card.classList.remove('on'),
    /** The bridge moved to another world (from another device): this page follows. */
    followed() {
      $('load').style.display = '';
      $('ltxt').textContent = t('El juego ha cambiado de mundo. Cargando…');
      setTimeout(() => location.reload(), 2500);
    },
  };
}
