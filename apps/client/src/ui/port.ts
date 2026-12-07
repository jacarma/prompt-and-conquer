import type { Port, WorldState } from '@pac/protocol';
import type { Backend } from '../backend.ts';

/**
 * The port's card: whether it is open, the version it shows, and the way in.
 * The log and errors come from the build of agent-written code: textContent only.
 */
export function createPortCard(getState: () => WorldState, port: NonNullable<Backend['port']> | undefined, toast: (msg: string) => void) {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const card = $('portCard'), title = $('portTitle'), text = $('portText'), log = $<HTMLPreElement>('portLog');
  const go = $<HTMLButtonElement>('portGo'), shut = $<HTMLButtonElement>('portShut');
  const short = (p: Port) => (p.sha ? ` (${p.sha.slice(0, 7)})` : '');

  function render() {
    const p = getState().port;
    log.hidden = true;
    go.hidden = !port;
    shut.hidden = !port || !p;
    if (!port) {
      title.textContent = 'Aquí no hay puerto';
      text.textContent = 'La vista previa solo existe con agentes de verdad (el juego servido por el bridge).';
      return;
    }
    if (!p) {
      title.textContent = 'El puerto está cerrado';
      text.textContent = 'Ábrelo y cada versión nueva del proyecto se construirá aquí para que la veas y la uses. Solo entran los dispositivos emparejados con el juego.';
      go.textContent = 'Abrir el puerto';
      return;
    }
    go.textContent = 'Visitar';
    switch (p.state) {
      case 'building':
        title.textContent = `Zarpando con la versión nueva${short(p)}`;
        text.textContent = 'Se está construyendo. Mientras, se ve la anterior, si la hay.';
        break;
      case 'ready':
        title.textContent = `Versión lista${short(p)}`;
        text.textContent = p.kind === 'server' ? 'La aplicación está en marcha.' : 'Las páginas están publicadas.';
        break;
      case 'failed':
        title.textContent = `La versión${short(p)} no arranca`;
        text.textContent = `${p.error ?? 'Error al construirla.'} Se sigue viendo la anterior, si la hay.`;
        break;
      case 'unsupported':
        title.textContent = 'El puerto no sabe qué enseñar';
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
      toast(error ?? 'Puerto abierto: el barco zarpa con la versión actual.');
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
  shut.addEventListener('click', async () => {
    if (!port) return;
    shut.disabled = true;
    const error = await port.close();
    shut.disabled = false;
    toast(error ?? 'Puerto cerrado: ya no se construye ni se sirve nada. Puedes volver a abrirlo cuando quieras.');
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
