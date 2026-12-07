import type { Port, WorldState } from '@pac/protocol';
import type { Backend } from '../backend.ts';
import { onThisMachine, pairing } from '../backend.ts';
import { t } from '../i18n.ts';

/**
 * The port's card: whether it is open, the version it shows, and the way in.
 * The log and errors come from the build of agent-written code: textContent only.
 */
export function createPortCard(getState: () => WorldState, port: NonNullable<Backend['port']> | undefined, toast: (msg: string) => void, github?: Backend['github']) {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const card = $('portCard'), title = $('portTitle'), text = $('portText'), log = $<HTMLPreElement>('portLog');
  const go = $<HTMLButtonElement>('portGo'), shut = $<HTMLButtonElement>('portShut');
  const short = (p: Port) => (p.sha ? ` (${p.sha.slice(0, 7)})` : '');
  const gh = {
    block: $('ghBlock'), text: $('ghText'), link: $<HTMLAnchorElement>('ghLink'), open: $<HTMLButtonElement>('ghOpen'), shut: $<HTMLButtonElement>('ghShut'),
    card: $('ghCard'), url: $<HTMLInputElement>('ghUrl'), token: $<HTMLInputElement>('ghToken'), warn: $('ghWarn'), go: $<HTMLButtonElement>('ghGo'),
  };

  /** The GitHub port's lines in this card. Its url was checked by the bridge (github.com only). */
  function renderGithub() {
    gh.block.hidden = !github;
    if (!github) return;
    const r = getState().remote;
    gh.open.hidden = !!r;
    gh.shut.hidden = !r;
    const web = r?.url?.startsWith('https://github.com/') ? r.url : undefined;
    gh.link.hidden = !web;
    if (web) gh.link.href = web;
    const sha = r?.sha ? ` (${r.sha.slice(0, 7)})` : '';
    gh.text.textContent = !r ? t('Cada versión nueva de este mundo, copiada también en un repo tuyo de GitHub. Opcional.')
      : r.state === 'copying' ? t('Copiando la versión nueva{sha}…', { sha })
      : r.state === 'failed' ? t('No se pudo copiar{sha}: {error} Se vuelve a intentar con el próximo cambio.', { sha, error: r.error ?? 'error' })
      : r.sha ? t('Copiado en GitHub{sha}.', { sha }) : t('Abierto: la próxima versión se copiará en GitHub.');
  }

  function render() {
    renderGithub();
    const p = getState().port;
    log.hidden = true;
    go.hidden = !port;
    shut.hidden = !port || !p;
    if (!port) {
      title.textContent = t('Aquí no hay puerto');
      text.textContent = t('La vista previa solo existe con agentes de verdad (el juego servido por el bridge).');
      return;
    }
    if (!p) {
      title.textContent = t('El puerto está cerrado');
      text.textContent = t('Ábrelo y cada versión nueva del proyecto se construirá aquí para que la veas y la uses. Solo entran los dispositivos emparejados con el juego.');
      go.textContent = t('Abrir el puerto');
      return;
    }
    go.textContent = t('Visitar');
    switch (p.state) {
      case 'building':
        title.textContent = t('Zarpando con la versión nueva{sha}', { sha: short(p) });
        text.textContent = t('Se está construyendo. Mientras, se ve la anterior, si la hay.');
        break;
      case 'ready':
        title.textContent = t('Versión lista{sha}', { sha: short(p) });
        text.textContent = p.kind === 'server' ? t('La aplicación está en marcha.') : t('Las páginas están publicadas.');
        break;
      case 'failed':
        title.textContent = t('La versión{sha} no arranca', { sha: short(p) });
        text.textContent = t('{error} Se sigue viendo la anterior, si la hay.', { error: p.error ?? t('Error al construirla.') });
        break;
      case 'unsupported':
        title.textContent = t('El puerto no sabe qué enseñar');
        text.textContent = p.error ?? '';
        go.hidden = true;
        break;
    }
    if (p.log?.length) {
      log.textContent = p.log.join('\n');
      log.hidden = false;
    }
  }

  go.addEventListener('click', async () => {
    if (!port) return;
    if (!getState().port) {
      go.disabled = true;
      const error = await port.open();
      go.disabled = false;
      toast(error ?? t('Puerto abierto: el barco zarpa con la versión actual.'));
      return;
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
  });
  gh.open.addEventListener('click', () => {
    card.classList.remove('on');
    gh.url.value = '';
    gh.token.value = '';
    // Where the token goes, and how: said before it is typed.
    const sealed = !!pairing.sealKey();
    gh.go.disabled = !sealed && !onThisMachine();
    gh.warn.textContent = onThisMachine()
      ? t('El token se queda en este ordenador, con el juego. El agente nunca lo ve.')
      : sealed
        ? t('El token viaja cifrado: solo el juego, en tu ordenador, puede leerlo. Aun así, en una Wi-Fi que no es tuya, mejor escríbelo en el ordenador.')
        : t('Este móvil se emparejó sin la clave para cifrar el token: vuelve a escanear el QR del juego, o hazlo en el ordenador.');
    gh.card.classList.add('on');
  });
  gh.go.addEventListener('click', async () => {
    if (!github) return;
    gh.go.disabled = true;
    const error = await github.open(gh.url.value, gh.token.value);
    gh.go.disabled = false;
    if (error) return toast(error);
    gh.token.value = '';
    gh.card.classList.remove('on');
    toast(t('Puerto de GitHub abierto: cada versión nueva se copiará allí.'));
  });
  $('ghClose').addEventListener('click', () => { gh.token.value = ''; gh.card.classList.remove('on'); });
  gh.shut.addEventListener('click', async () => {
    if (!github) return;
    gh.shut.disabled = true;
    const error = await github.close();
    gh.shut.disabled = false;
    toast(error ?? t('Puerto de GitHub cerrado: el juego olvida el token. El repo de GitHub se queda como está.'));
  });
  shut.addEventListener('click', async () => {
    if (!port) return;
    shut.disabled = true;
    const error = await port.close();
    shut.disabled = false;
    toast(error ?? t('Puerto cerrado: ya no se construye ni se sirve nada. Puedes volver a abrirlo cuando quieras.'));
  });
  $('portClose').addEventListener('click', () => card.classList.remove('on'));

  return {
    toggle() {
      if (card.classList.toggle('on')) render();
    },
    close: () => card.classList.remove('on'),
    isOpen: () => card.classList.contains('on'),
    sync() {
      if (card.classList.contains('on')) render();
    },
  };
}
