import qrcode from 'qrcode-generator';
import type { Backend, ProviderInfo, SettingsInfo, TailscaleInfo } from '../backend.ts';
import { onThisMachine, pairing } from '../backend.ts';
import { t } from '../i18n.ts';

/** Whether this page came through Tailscale (its MagicDNS names). */
const viaTailscale = (host = location.hostname): boolean => host.endsWith('.ts.net');

/** A base64url string as bytes (the bridge's key, for the push subscription). */
function base64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Draws `text` as a QR code on the canvas, one pixel per module (CSS scales it). */
function drawQr(canvas: HTMLCanvasElement, text: string): void {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), margin = 4;
  canvas.width = canvas.height = n + margin * 2;
  const g = canvas.getContext('2d');
  if (!g) return;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect(c + margin, r + margin, 1, 1);
}

/**
 * The setup card: language, the model's provider (and its key), the model,
 * and how open the game is. Provider and model names come from OpenCode's
 * catalog: textContent / option text only.
 */
export function createSettingsCard(settings: NonNullable<Backend['settings']>, toast: (msg: string) => void, tailscale?: Backend['tailscale'], push?: Backend['push']) {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const card = $('setCard');
  const drones = $<HTMLSelectElement>('setDrones');
  const lang = $<HTMLSelectElement>('setLang'), provider = $<HTMLSelectElement>('setProvider'), model = $<HTMLSelectElement>('setModel');
  const go = $<HTMLButtonElement>('setGo');
  let info: SettingsInfo | undefined;
  /** While the card is open and Tailscale is on its way, it is asked again. */
  let tsTimer: ReturnType<typeof setTimeout> | undefined;


  const option = (value: string, text: string) => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = text;
    return o;
  };

  function showProvider(p: ProviderInfo | undefined, keepModel?: string) {
    $('setProviderState').textContent = p && !p.connected ? t('{name} no tiene sesión: en el ordenador, ./start.sh --provider.', { name: p.name }) : '';
    model.replaceChildren(...(p?.models ?? []).map((m) => option(m.id, m.name)));
    const pick = [keepModel, p?.suggested].find((m) => m && p?.models.some((x) => x.id === m));
    if (pick) model.value = pick;
  }

  provider.addEventListener('change', () => showProvider(info?.providers.find((p) => p.id === provider.value)));

  function render(i: SettingsInfo) {
    info = i;
    lang.value = i.lang ?? 'es';
    drones.value = String(i.drones ?? 2);
    const none = !i.providers.some((p) => p.connected);
    $('setFirst').hidden = !none;
    for (const id of ['setProviderH', 'setProvider', 'setModel']) $(id).hidden = none;
    provider.replaceChildren(...i.providers.map((p) => option(p.id, p.name)));
    const current = i.providers.find((p) => i.model?.startsWith(`${p.id}/`)) ?? i.providers.find((p) => p.connected) ?? i.providers[0];
    if (current) provider.value = current.id;
    showProvider(current, i.model);
    $('setAccess').textContent = viaTailscale()
      ? t('Juegas por Tailscale: cifrado, y solo entre los dispositivos de tu cuenta.')
      : onThisMachine()
      ? t('Juegas en el ordenador: nada sale de él. Para el móvil: en tu Wi-Fi, ./start.sh --phone; fuera de casa, con Tailscale (abajo).')
      : t('Juegas por tu Wi-Fi, sin cifrar: en una Wi-Fi compartida, otros podrían ver lo que haces y el token del juego (no tus claves, que van cifradas). Úsalo solo en tu casa.');
  }

  /**
   * Away from home: start it (start.sh), sign in (the link from the bridge),
   * turn on HTTPS (the admin panel), then pair the phone (the QR, on the
   * computer; a link, elsewhere). Its address is the pairing link's.
   */
  function showTailscale(s: TailscaleInfo | { error: string }) {
    const text = $('setTsText'), link = $<HTMLAnchorElement>('setTsGo'), qr = $<HTMLCanvasElement>('setTsQr');
    $('setTs').hidden = false;
    link.hidden = true;
    qr.hidden = true;
    const button = (href: string, label: string) => {
      link.href = href;
      link.textContent = label;
      link.hidden = false;
    };
    if ('error' in s) return void (text.textContent = s.error);
    if (s.state === 'off') {
      text.textContent = t('Para jugar fuera de casa, con HTTPS: en el ordenador, ./start.sh --tailscale.');
      return;
    }
    if (s.state === 'starting' || (s.state === 'signin' && !s.signinUrl)) {
      text.textContent = t('Tailscale está arrancando…');
      return;
    }
    if (s.state === 'signin') {
      text.textContent = t('Inicia sesión con la misma cuenta que tienes en el móvil. Este ordenador aparecerá en tu red de Tailscale como «pac».');
      button(s.signinUrl!, t('Conectar con Tailscale'));
      return;
    }
    if (!s.https) {
      text.textContent = t('Conectado como {host}. Falta activar HTTPS: en el panel de Tailscale, DNS → HTTPS Certificates → Enable.', { host: s.host });
      button(s.dnsAdmin, t('Abrir el panel de Tailscale'));
      return;
    }
    const token = pairing.token(), key = pairing.sealKey();
    const pair = token ? `https://${s.host}/#pair=${token}${key ? `&k=${key}` : ''}` : undefined;
    if (viaTailscale()) {
      text.textContent = t('Juegas por Tailscale, en https://{host}/.', { host: s.host });
    } else if (!pair) {
      text.textContent = t('Listo en https://{host}/. Empareja el móvil con ./start.sh --tailscale en el ordenador.', { host: s.host });
    } else if (onThisMachine()) {
      text.textContent = t('Listo en https://{host}/. En el móvil, con Tailscale encendido, escanea el QR: quien lo vea puede jugar, enséñaselo solo a tu móvil.', { host: s.host });
      drawQr(qr, pair);
      qr.hidden = false;
    } else {
      text.textContent = t('Listo en https://{host}/. Ábrelo desde aquí, con Tailscale encendido en este dispositivo: entra ya emparejado.', { host: s.host });
      button(pair, t('Abrir por Tailscale'));
    }
  }

  /**
   * Notifications on this device: the browser's permission, a subscription
   * with the bridge's key, and the bridge told about it. HTTPS only (or this
   * computer): through Tailscale, on the phone.
   */
  async function showPush() {
    if (!push) return;
    const text = $('setPushText'), go = $<HTMLButtonElement>('setPushGo'), test = $<HTMLButtonElement>('setPushTest');
    $('setPush').hidden = false;
    go.hidden = test.hidden = true;
    if (!isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      text.textContent = t('Las notificaciones necesitan HTTPS: entra por Tailscale.');
      return;
    }
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) {
      text.textContent = t('Recarga la página para poder activarlas.');
      return;
    }
    if (Notification.permission === 'denied') {
      text.textContent = t('Este navegador las tiene bloqueadas para el juego: permítelas en los ajustes del sitio.');
      return;
    }
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      // The bridge may have forgotten it (a new install): told again, harmlessly.
      const error = await push.subscribe(sub.toJSON());
      text.textContent = error ?? t('Activadas en este dispositivo: te avisará cuando un agente te pregunte algo, aunque el móvil esté bloqueado.');
      go.textContent = t('Desactivar');
      go.className = 'ghost';
      test.hidden = !!error;
    } else {
      text.textContent = t('Para enterarte de las preguntas de los agentes con el juego cerrado.');
      go.textContent = t('Activar notificaciones');
      go.className = 'go';
    }
    go.hidden = false;
  }

  $('setPushGo').addEventListener('click', async () => {
    if (!push) return;
    const go = $<HTMLButtonElement>('setPushGo');
    go.disabled = true;
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) return;
      const current = await reg.pushManager.getSubscription();
      if (current) {
        await push.unsubscribe(current.endpoint);
        await current.unsubscribe();
        return toast(t('Notificaciones desactivadas.'));
      }
      if ((await Notification.requestPermission()) !== 'granted') return toast(t('Sin permiso, no hay notificaciones.'));
      const key = await push.publicKey();
      if (typeof key !== 'string') return toast(key.error);
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64url(key) });
      const error = await push.subscribe(sub.toJSON());
      if (error) {
        await sub.unsubscribe();
        return toast(error);
      }
      toast(t('Notificaciones activadas.'));
    } catch (e) {
      toast(t('No se pudieron activar: {why}', { why: e instanceof Error ? e.message : String(e) }));
    } finally {
      go.disabled = false;
      void showPush();
    }
  });

  $('setPushTest').addEventListener('click', async () => {
    const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
    if (!push || !sub) return;
    const error = await push.test(sub.endpoint);
    toast(error ?? t('Enviada: llegará en unos segundos.'));
  });

  async function pollTailscale() {
    clearTimeout(tsTimer);
    if (!tailscale || !card.classList.contains('on')) return;
    const s = await tailscale.status();
    if (!card.classList.contains('on')) return;
    showTailscale(s);
    const waiting = !('error' in s) && (s.state === 'starting' || s.state === 'signin' || (s.state === 'on' && !s.https));
    if (waiting) tsTimer = setTimeout(() => void pollTailscale(), 3000);
  }

  go.addEventListener('click', async () => {
    go.disabled = true;
    const error = await settings.save({
      lang: lang.value === 'en' ? 'en' : 'es',
      drones: Number(drones.value),
      ...(model.value && !model.hidden ? { model: model.value } : {}),
    });
    go.disabled = false;
    if (error) return toast(error);
    card.classList.remove('on');
    const langChanged = info && (info.lang ?? 'es') !== lang.value;
    toast(t('Guardado.'));
    // The interface's language comes with the page.
    if (langChanged) setTimeout(() => location.reload(), 800);
  });
  $('setClose').addEventListener('click', () => card.classList.remove('on'));

  return {
    async open() {
      // Open at once; the provider catalog can take a moment.
      card.classList.add('on', 'busy');
      const i = await settings.get();
      card.classList.remove('busy');
      if ('error' in i) { card.classList.remove('on'); return toast(i.error); }
      render(i);
      void pollTailscale();
      void showPush();
    },
    close: () => card.classList.remove('on'),
    /** Whether the agent can work: some offered provider is signed in. Undefined if unknown. */
    async ready(): Promise<boolean | undefined> {
      const i = await settings.get();
      return 'error' in i ? undefined : i.providers.some((p) => p.connected);
    },
  };
}
