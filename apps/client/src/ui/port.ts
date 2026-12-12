import type { Port, Remote, WorldState } from '@pac/protocol';
import type { Backend } from '../backend.ts';
import { onThisMachine, pairing } from '../backend.ts';
import { t } from '../i18n.ts';
import type { PortKind } from '../scene/world3d.ts';

/**
 * The ports' dialog: one card per port (the preview, GitHub). From
 * «Explorar», all of them; from a port on the map, only that one. A closed
 * port's card is grey. Each card has ⌖ to go and see the port, and its own
 * actions; closing one asks first.
 *
 * `onAction(kind, true)`: a port was opened or closed (the camera goes to it);
 * `onAction(kind, false)`: just go and look.
 * Logs and errors come from agent-written code: textContent only.
 */
export function createPortCard(
  getState: () => WorldState,
  port: NonNullable<Backend['port']> | undefined,
  toast: (msg: string) => void,
  github: Backend['github'],
  onAction: (kind: PortKind, changed: boolean) => void,
) {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const dialog = $('portCard'), list = $('portList');
  const gh = { card: $('ghCard'), pick: $('ghPick'), pickWarn: $('ghPickWarn'), repo: $<HTMLSelectElement>('ghRepo'), token: $<HTMLInputElement>('ghToken'), warn: $('ghWarn'), go: $<HTMLButtonElement>('ghGo') };
  /** Only this port's card (opened from the map), or all of them. */
  let only: PortKind | undefined;
  /** The port whose «close» is waiting for a yes. */
  let confirming: PortKind | undefined;
  let busy = false;
  /** A port's state: a coloured light next to its name (the word, for screen readers and on long press). */
  type Info = { open: boolean; tone: 'ok' | 'busy' | 'bad' | 'off'; badge: string; title: string; text: string; log?: string[] };
  const sha = (s?: string) => (s ? ` (${s.slice(0, 7)})` : '');

  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const button = (cls: string, text: string, onClick: () => void) => {
    const b = node('button', cls, text);
    b.type = 'button';
    b.disabled = busy;
    b.addEventListener('click', onClick);
    return b;
  };

  /** What a port says about itself: whether it is open, its title and text, and its log. */
  function previewInfo(p: Port | undefined): Info {
    if (!p || p.state === 'closed') {
      return { open: false, tone: 'off', badge: t('CERRADO'), title: t('El puerto está cerrado'), text: t('Ábrelo y cada versión nueva del proyecto se construirá aquí para que la veas y la uses. Solo entran los dispositivos emparejados con el juego.') };
    }
    const log = p.log?.length ? { log: p.log } : {};
    switch (p.state) {
      case 'building': return { open: true, tone: 'busy', badge: t('PREPARANDO'), title: t('Zarpando con la versión nueva{sha}', { sha: sha(p.sha) }), text: t('Se está construyendo. Mientras, se ve la anterior, si la hay.'), ...log };
      case 'ready': return { open: true, tone: 'ok', badge: t('ABIERTO'), title: t('Versión lista{sha}', { sha: sha(p.sha) }), text: p.kind === 'server' ? t('La aplicación está en marcha.') : t('Las páginas están publicadas.'), ...log };
      case 'failed': return { open: true, tone: 'bad', badge: t('AVERIADO'), title: t('La versión{sha} no arranca', { sha: sha(p.sha) }), text: t('{error} Se sigue viendo la anterior, si la hay.', { error: p.error ?? t('Error al construirla.') }), ...log };
      default: return { open: true, tone: 'off', badge: t('SIN NADA QUE MOSTRAR'), title: t('El puerto no sabe qué enseñar'), text: p.error ?? '', ...log };
    }
  }

  function githubInfo(r: Remote | undefined): Info {
    if (!r || r.state === 'closed') {
      return { open: false, tone: 'off', badge: t('CERRADO'), title: r ? t('El puerto de GitHub está cerrado') : t('Sin abrir'), text: t('Cada versión nueva de este mundo, copiada también en un repo tuyo de GitHub. Opcional.') };
    }
    const s = sha(r.sha);
    if (r.state === 'copying') return { open: true, tone: 'busy', badge: t('COPIANDO'), title: t('Copiando'), text: t('Copiando la versión nueva{sha}…', { sha: s }) };
    if (r.state === 'failed') return { open: true, tone: 'bad', badge: t('NO SE PUDO COPIAR'), title: t('No se pudo copiar'), text: t('No se pudo copiar{sha}: {error} Se vuelve a intentar con el próximo cambio.', { sha: s, error: r.error ?? 'error' }) };
    return { open: true, tone: 'ok', badge: t('AL DÍA'), title: t('Al día'), text: r.sha ? t('Copiado en GitHub{sha}.', { sha: s }) : t('Abierto: la próxima versión se copiará en GitHub.') };
  }

  /** One port's card. */
  /** `built`: it has been opened at some point, so it stands on the map (⌖ goes there). */
  function portCard(kind: PortKind, name: string, info: Info, actions: HTMLElement[], built: boolean): HTMLElement {
    const c = node('div', `pcard${info.open ? '' : ' shut'}`);
    const head = node('div', 'phead');
    const names = node('div', 'pname');
    const light = node('span', `light ${info.tone}`);
    light.setAttribute('role', 'img');
    light.setAttribute('aria-label', info.badge);
    light.title = info.badge;
    names.append(light, node('b', 'px', name));
    const goThere = button('icon', '⌖', () => { close(); onAction(kind, false); });
    goThere.setAttribute('aria-label', t('Ir al puerto'));
    goThere.disabled = false;
    head.append(names);
    if (built) head.append(goThere);
    c.append(head, node('h2', '', info.title), node('p', 'risk', info.text));
    if (info.log) c.append(node('pre', 'log', info.log.join('\n')));
    if (actions.length) {
      const row = node('div', 'row');
      row.append(...actions);
      c.append(row);
    }
    return c;
  }

  /** The «close» button, or the yes/no asking for it. */
  function closing(kind: PortKind, label: string, run: () => Promise<string | undefined>, done: string): HTMLElement[] {
    if (confirming !== kind) return [button('ghost danger', label, () => { confirming = kind; render(); })];
    const ask = node('span', 'ask', kind === 'preview' ? t('¿Cerrar el puerto?') : t('¿Cerrar el puerto de GitHub?'));
    const yes = button('ghost danger', t('Sí, cerrarlo'), async () => {
      busy = true;
      render();
      const error = await run();
      busy = false;
      confirming = undefined;
      render();
      if (!error) { close(); onAction(kind, true); }
      toast(error ?? done);
    });
    return [ask, button('ghost', t('No'), () => { confirming = undefined; render(); }), yes];
  }

  function render() {
    const s = getState();
    const cards: HTMLElement[] = [];
    if (!only || only === 'preview') {
      if (!port) {
        cards.push(portCard('preview', t('Puerto preview'), { open: false, tone: 'off', badge: '', title: t('Aquí no hay puerto'), text: t('La vista previa solo existe con agentes de verdad (el juego servido por el bridge).') }, [], false));
      } else {
        const info = previewInfo(s.port);
        const actions = !info.open
          ? [button('go', t('Abrir el puerto'), async () => {
            busy = true;
            render();
            const error = await port.open();
            busy = false;
            render();
            if (!error) { close(); onAction('preview', true); }
            toast(error ?? t('Puerto abierto: el barco zarpa con la versión actual.'));
          })]
          : [
            ...closing('preview', t('Cerrar el puerto'), () => port.close(), t('Puerto cerrado: ya no se construye ni se sirve nada. Puedes volver a abrirlo cuando quieras.')),
            ...(confirming === 'preview' || s.port?.state === 'unsupported' ? [] : [button('go', t('Visitar'), () => void visit())]),
          ];
        cards.push(portCard('preview', t('Puerto preview'), info, actions, !!s.port));
      }
    }
    if (github && (!only || only === 'github')) {
      const info = githubInfo(s.remote);
      const web = s.remote?.url?.startsWith('https://github.com/') ? s.remote.url : undefined;
      const actions: HTMLElement[] = !info.open
        ? [button('go', t('Abrir el puerto de GitHub'), openGithub)]
        : closing('github', t('Cerrar el puerto de GitHub'), () => github.close(), t('Puerto de GitHub cerrado: el juego olvida el token. El repo de GitHub se queda como está.'));
      const c = portCard('github', t('Puerto GitHub'), info, actions, !!s.remote);
      if (web && info.open) {
        const a = node('a', '', t('Ver el repo en GitHub'));
        a.href = web;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        c.insertBefore(a, c.lastChild);
      }
      cards.push(c);
    }
    list.replaceChildren(...cards);
  }

  async function visit() {
    if (!port) return;
    if (port.frame) {
      const r = await port.enter('/');
      if ('error' in r) return toast(r.error);
      close();
      return showFrame(r.url);
    }
    // Opened now, in the tap: after an await, phones block new windows.
    const w = window.open('about:blank', '_blank');
    const r = await port.enter('/');
    if ('error' in r) {
      w?.close();
      return toast(r.error);
    }
    if (w) w.location.href = r.url;
    else location.href = r.url;
  }

  function openGithub() {
    close();
    if (github?.demo) {
      void github.open('', '').then(() => {
        onAction('github', true);
        toast(t('Puerto de GitHub abierto (de prueba): en el juego de verdad, cada versión nueva se copiaría en tu repo.'));
      });
      return;
    }
    gh.token.value = '';
    choosing(undefined);
    // Where the token goes, and how: said before it is typed.
    const sealed = !!pairing.sealKey();
    gh.go.disabled = !sealed && !onThisMachine();
    gh.warn.textContent = onThisMachine()
      ? t('El token se queda en este ordenador, con el juego. El agente nunca lo ve.')
      : sealed
        ? ''
        : t('Este móvil se emparejó sin la clave para cifrar el token: vuelve a escanear el QR del juego, o hazlo en el ordenador.');
    gh.card.classList.add('on');
  }
  gh.go.addEventListener('click', async () => {
    if (!github) return;
    gh.go.disabled = true;
    const r = await github.open(gh.pick.hidden ? '' : gh.repo.value, gh.token.value);
    gh.go.disabled = false;
    if (typeof r === 'string') return toast(r);
    if (r) return choosing(r.choose);
    gh.token.value = '';
    gh.card.classList.remove('on');
    onAction('github', true);
    toast(t('Puerto de GitHub abierto: cada versión nueva se copiará allí.'));
  });
  // The tutorial's preview: inside the game (a frame of a page of our own, scripts but no same-origin access).
  const frameCard = $('frameCard'), frame = $<HTMLIFrameElement>('frame');
  function showFrame(url: string) {
    frame.src = url;
    frameCard.classList.add('on');
  }
  $('frameX').addEventListener('click', () => { frameCard.classList.remove('on'); frame.src = 'about:blank'; });
  $('ghClose').addEventListener('click', () => { gh.token.value = ''; gh.card.classList.remove('on'); });
  // A token for several repos: which one, said plainly that it can write to all of them.
  function choosing(repos: string[] | undefined) {
    gh.pick.hidden = !repos;
    gh.repo.replaceChildren(...(repos ?? []).map((name) => {
      const o = document.createElement('option');
      o.value = name;
      o.textContent = name;
      return o;
    }));
    gh.pickWarn.textContent = repos
      ? t('Este token puede escribir en {n} repos, no solo en el que elijas: si se filtra, llega a todos. Mejor uno solo para ese repo. Si sigues, elige el repo y pulsa «Conectar».', { n: repos.length })
      : '';
  }
  // A different token: its repos, asked again.
  gh.token.addEventListener('input', () => { if (!gh.pick.hidden) choosing(undefined); });

  function close() {
    dialog.classList.remove('on');
    confirming = undefined;
  }
  $('portX').addEventListener('click', close);

  return {
    /** «Explorar»: every port. */
    toggle() {
      if (dialog.classList.contains('on') && !only) return close();
      only = undefined;
      confirming = undefined;
      dialog.classList.add('on');
      render();
    },
    /** A port tapped on the map: only its card. */
    open(kind: PortKind) {
      only = kind;
      confirming = undefined;
      dialog.classList.add('on');
      render();
    },
    close,
    isOpen: () => dialog.classList.contains('on'),
    sync() {
      if (dialog.classList.contains('on') && !busy) render();
    },
  };
}
