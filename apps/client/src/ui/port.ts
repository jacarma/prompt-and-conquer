import type { ArchPiece, Port, Remote, WorldState } from '@pac/protocol';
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
  type Info = { open: boolean; tone: 'ok' | 'busy' | 'bad' | 'off'; badge: string; title: string; text: string; log?: string[]; arch?: ArchPiece[] | 'none' };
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
      return { open: false, tone: 'off', badge: t('CLOSED'), title: t('The port is closed'), text: t('Open it and every new version of the project will be built here for you to see and use. Only devices paired with the game get in.') };
    }
    const log = p.log?.length ? { log: p.log } : {};
    // The arch: its pieces, or a hint that there are none (only once there is a version to check).
    const arch = { arch: p.arch?.length ? p.arch : 'none' as const };
    const stopped = p.arch?.find((x) => x.state === 'failed');
    switch (p.state) {
      case 'building': return { open: true, tone: 'busy', badge: t('PREPARING'), title: t('Setting sail with the new version{sha}', { sha: sha(p.sha) }), text: p.arch?.some((x) => x.state === 'running') ? t('Passing through the arch. Meanwhile, the previous one shows, if there is one.') : t('It\'s being built. Meanwhile, the previous one shows, if there is one.'), ...arch, ...log };
      case 'ready': return { open: true, tone: 'ok', badge: t('OPEN'), title: t('Version ready{sha}', { sha: sha(p.sha) }), text: p.kind === 'server' ? t('The application is running.') : t('The pages are published.'), ...arch, ...log };
      case 'failed': return stopped
        ? { open: true, tone: 'bad', badge: t('STOPPED'), title: t('Version{sha} stopped at the arch', { sha: sha(p.sha) }), text: t('«{piece}» didn\'t pass, so it isn\'t shown. The previous one still shows, if there is one.', { piece: stopped.name }), ...arch, ...log }
        : { open: true, tone: 'bad', badge: t('BROKEN'), title: t('Version{sha} doesn\'t start', { sha: sha(p.sha) }), text: t('{error} The previous one still shows, if there is one.', { error: p.error ?? t('Error building it.') }), ...arch, ...log };
      default: return { open: true, tone: 'off', badge: t('NOTHING TO SHOW'), title: t('The port doesn\'t know what to show'), text: p.error ?? '', ...log };
    }
  }

  function githubInfo(r: Remote | undefined): Info {
    if (!r || r.state === 'closed') {
      return { open: false, tone: 'off', badge: t('CLOSED'), title: r ? t('The GitHub port is closed') : t('Not open'), text: t('Every new version of this world, also copied to a GitHub repo of yours. Optional.') };
    }
    const s = sha(r.sha);
    if (r.state === 'copying') return { open: true, tone: 'busy', badge: t('COPYING'), title: t('Copying'), text: t('Copying the new version{sha}…', { sha: s }) };
    if (r.state === 'failed') return { open: true, tone: 'bad', badge: t('COULDN\'T COPY'), title: t('Couldn\'t copy'), text: t('Couldn\'t copy{sha}: {error} It will try again with the next change.', { sha: s, error: r.error ?? 'error' }) };
    return { open: true, tone: 'ok', badge: t('UP TO DATE'), title: t('Up to date'), text: r.sha ? t('Copied to GitHub{sha}.', { sha: s }) : t('Open: the next version will be copied to GitHub.') };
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
    goThere.setAttribute('aria-label', t('Go to the port'));
    goThere.disabled = false;
    head.append(names);
    if (built) head.append(goThere);
    c.append(head, node('h2', '', info.title), node('p', 'risk', info.text));
    if (info.arch) c.append(archList(info.arch));
    if (info.log) c.append(node('pre', 'log', info.log.join('\n')));
    if (actions.length) {
      const row = node('div', 'row');
      row.append(...actions);
      c.append(row);
    }
    return c;
  }

  /**
   * The arch: one line per piece, with a symbol as well as a colour (✓ ✕),
   * and how long it took. Names come from the project's manifest: text only.
   */
  function archList(arch: ArchPiece[] | 'none'): HTMLElement {
    const box = node('div', 'arch');
    box.append(node('b', 'px', t('ARCH')));
    if (arch === 'none') {
      box.append(node('p', 'hint', t('No checks yet: every version is shown as it is. Ask for them with an order, like «add tests».')));
      return box;
    }
    const SYMBOL: Record<ArchPiece['state'], string> = { waiting: '·', running: '…', ok: '✓', failed: '✕', skipped: '–' };
    const LABEL: Record<ArchPiece['state'], string> = { waiting: t('waiting'), running: t('checking'), ok: t('passed'), failed: t('failed'), skipped: t('not run') };
    const ul = node('ul');
    for (const p of arch) {
      const li = node('li', p.state);
      const mark = node('span', 'mark', SYMBOL[p.state]);
      mark.setAttribute('aria-label', LABEL[p.state]);
      mark.title = LABEL[p.state];
      li.append(mark, node('span', 'name', p.name));
      if (p.ms !== undefined) li.append(node('span', 'ms', p.ms < 1000 ? '<1 s' : p.ms < 60_000 ? `${Math.round(p.ms / 1000)} s` : `${Math.round(p.ms / 60_000)} min`));
      ul.append(li);
    }
    box.append(ul);
    return box;
  }

  /** The «close» button, or the yes/no asking for it. */
  function closing(kind: PortKind, label: string, run: () => Promise<string | undefined>, done: string): HTMLElement[] {
    if (confirming !== kind) return [button('ghost danger', label, () => { confirming = kind; render(); })];
    const ask = node('span', 'ask', kind === 'preview' ? t('Close the port?') : t('Close the GitHub port?'));
    const yes = button('ghost danger', t('Yes, close it'), async () => {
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
        cards.push(portCard('preview', t('Preview port'), { open: false, tone: 'off', badge: '', title: t('There is no port here'), text: t('The preview only exists with real agents (the game served by the bridge).') }, [], false));
      } else {
        const info = previewInfo(s.port);
        const actions = !info.open
          ? [button('go', t('Open the port'), async () => {
            busy = true;
            render();
            const error = await port.open();
            busy = false;
            render();
            if (!error) { close(); onAction('preview', true); }
            toast(error ?? t('Port open: the ship sets sail with the current version.'));
          })]
          : [
            ...closing('preview', t('Close the port'), () => port.close(), t('Port closed: nothing is built or served any more. You can open it again whenever you like.')),
            ...(confirming === 'preview' || s.port?.state === 'unsupported' ? [] : [button('go', t('Visit'), () => void visit())]),
          ];
        cards.push(portCard('preview', t('Preview port'), info, actions, !!s.port));
      }
    }
    if (github && (!only || only === 'github')) {
      const info = githubInfo(s.remote);
      const web = s.remote?.url?.startsWith('https://github.com/') ? s.remote.url : undefined;
      const actions: HTMLElement[] = !info.open
        ? [button('go', t('Open the GitHub port'), openGithub)]
        : closing('github', t('Close the GitHub port'), () => github.close(), t('GitHub port closed: the game forgets the token. The GitHub repo stays as it is.'));
      const c = portCard('github', t('GitHub port'), info, actions, !!s.remote);
      if (web && info.open) {
        const a = node('a', '', t('See the repo on GitHub'));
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
        toast(t('GitHub port open (a demo): in the real game, every new version would be copied to your repo.'));
      });
      return;
    }
    gh.token.value = '';
    choosing(undefined);
    // Where the token goes, and how: said before it is typed.
    const sealed = !!pairing.sealKey();
    gh.go.disabled = !sealed && !onThisMachine();
    gh.warn.textContent = onThisMachine()
      ? t('The token stays on this computer, with the game. The agent never sees it.')
      : sealed
        ? ''
        : t('This phone was paired without the key to encrypt the token: scan the game\'s QR again, or do it on the computer.');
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
    toast(t('GitHub port open: every new version will be copied there.'));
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
      ? t('This token can write to {n} repos, not only the one you choose: if it leaks, it reaches all of them. Better one for that repo only. To go on, choose the repo and press «Connect».', { n: repos.length })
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
