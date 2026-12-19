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
    $('setProviderState').textContent = p && !p.connected ? t('{name} is not signed in: on the computer, ./start.sh --provider.', { name: p.name }) : '';
    model.replaceChildren(...(p?.models ?? []).map((m) => option(m.id, m.name)));
    const pick = [keepModel, p?.suggested].find((m) => m && p?.models.some((x) => x.id === m));
    if (pick) model.value = pick;
  }

  provider.addEventListener('change', () => showProvider(info?.providers.find((p) => p.id === provider.value)));

  function render(i: SettingsInfo) {
    info = i;
    lang.value = i.lang ?? 'en';
    drones.value = String(i.drones ?? 2);
    const none = !i.providers.some((p) => p.connected);
    $('setFirst').hidden = !none;
    for (const id of ['setProviderH', 'setProvider', 'setModel']) $(id).hidden = none;
    provider.replaceChildren(...i.providers.map((p) => option(p.id, p.name)));
    const current = i.providers.find((p) => i.model?.startsWith(`${p.id}/`)) ?? i.providers.find((p) => p.connected) ?? i.providers[0];
    if (current) provider.value = current.id;
    showProvider(current, i.model);
    $('setAccess').textContent = viaTailscale()
      ? t('You\'re playing through Tailscale: encrypted, and only between your account\'s devices.')
      : onThisMachine()
      ? t('You\'re playing on the computer: nothing leaves it. For the phone: on your Wi-Fi, ./start.sh --phone; away from home, with Tailscale (below).')
      : t('You\'re playing over your Wi-Fi, unencrypted: on a shared Wi-Fi, others could see what you do and the game\'s token (not your keys, which are encrypted). Use it only at home.');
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
      text.textContent = t('To play away from home, with HTTPS: on the computer, ./start.sh --tailscale.');
      return;
    }
    if (s.state === 'starting' || (s.state === 'signin' && !s.signinUrl)) {
      text.textContent = t('Tailscale is starting…');
      return;
    }
    if (s.state === 'signin') {
      text.textContent = t('Sign in with the same account you use on your phone. This computer will show up in your Tailscale network as «pac».');
      button(s.signinUrl!, t('Connect with Tailscale'));
      return;
    }
    if (!s.https) {
      text.textContent = t('Connected as {host}. HTTPS still has to be turned on: in the Tailscale admin panel, DNS → HTTPS Certificates → Enable.', { host: s.host });
      button(s.dnsAdmin, t('Open the Tailscale admin panel'));
      return;
    }
    const token = pairing.token(), key = pairing.sealKey();
    const pair = token ? `https://${s.host}/#pair=${token}${key ? `&k=${key}` : ''}` : undefined;
    if (viaTailscale()) {
      text.textContent = t('You\'re playing through Tailscale, at https://{host}/.', { host: s.host });
    } else if (!pair) {
      text.textContent = t('Ready at https://{host}/. Pair your phone with ./start.sh --tailscale on the computer.', { host: s.host });
    } else if (onThisMachine()) {
      text.textContent = t('Ready at https://{host}/. On your phone, with Tailscale on, scan the QR: whoever sees it can play, show it only to your phone.', { host: s.host });
      drawQr(qr, pair);
      qr.hidden = false;
    } else {
      text.textContent = t('Ready at https://{host}/. Open it from here, with Tailscale on in this device: it opens already paired.', { host: s.host });
      button(pair, t('Open through Tailscale'));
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
      text.textContent = t('Notifications need HTTPS: come in through Tailscale.');
      return;
    }
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) {
      text.textContent = t('Reload the page to be able to turn them on.');
      return;
    }
    if (Notification.permission === 'denied') {
      text.textContent = t('This browser blocks them for the game: allow them in the site\'s settings.');
      return;
    }
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      // The bridge may have forgotten it (a new install): told again, harmlessly.
      const error = await push.subscribe(sub.toJSON());
      text.textContent = error ?? t('On for this device: it will tell you when an agent asks you something, even with the phone locked.');
      go.textContent = t('Turn off');
      go.className = 'ghost';
      test.hidden = !!error;
    } else {
      text.textContent = t('To hear about the agents\' questions with the game closed.');
      go.textContent = t('Turn on notifications');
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
        return toast(t('Notifications off.'));
      }
      if ((await Notification.requestPermission()) !== 'granted') return toast(t('Without permission, no notifications.'));
      const key = await push.publicKey();
      if (typeof key !== 'string') return toast(key.error);
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64url(key) });
      const error = await push.subscribe(sub.toJSON());
      if (error) {
        await sub.unsubscribe();
        return toast(error);
      }
      toast(t('Notifications on.'));
    } catch (e) {
      toast(t('Couldn\'t turn them on: {why}', { why: e instanceof Error ? e.message : String(e) }));
    } finally {
      go.disabled = false;
      void showPush();
    }
  });

  $('setPushTest').addEventListener('click', async () => {
    const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
    if (!push || !sub) return;
    const error = await push.test(sub.endpoint);
    toast(error ?? t('Sent: it\'ll arrive in a few seconds.'));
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
      lang: lang.value === 'es' ? 'es' : 'en',
      drones: Number(drones.value),
      ...(model.value && !model.hidden ? { model: model.value } : {}),
    });
    go.disabled = false;
    if (error) return toast(error);
    card.classList.remove('on');
    const langChanged = info && (info.lang ?? 'en') !== lang.value;
    toast(t('Saved.'));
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
