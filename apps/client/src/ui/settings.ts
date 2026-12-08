import type { Backend, ProviderInfo, SettingsInfo } from '../backend.ts';
import { onThisMachine, pairing } from '../backend.ts';
import { t } from '../i18n.ts';

/**
 * The setup card: language, the model's provider (and its key), the model,
 * and how open the game is. Provider and model names come from OpenCode's
 * catalog: textContent / option text only.
 */
export function createSettingsCard(settings: NonNullable<Backend['settings']>, toast: (msg: string) => void) {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const card = $('setCard');
  const drones = $<HTMLSelectElement>('setDrones');
  const lang = $<HTMLSelectElement>('setLang'), provider = $<HTMLSelectElement>('setProvider'), model = $<HTMLSelectElement>('setModel');
  const go = $<HTMLButtonElement>('setGo');
  let info: SettingsInfo | undefined;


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
    $('setAccess').textContent = onThisMachine()
      ? t('Juegas en el ordenador: nada sale de él. Para el móvil, el juego tiene que estar abierto a tu Wi-Fi (PAC_BIND=0.0.0.0 en .env) y se empareja con el QR.')
      : t('Juegas por tu Wi-Fi, sin cifrar: en una Wi-Fi compartida, otros podrían ver lo que haces y el token del juego (no tus claves, que van cifradas). Úsalo solo en tu casa.');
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
    },
    close: () => card.classList.remove('on'),
    /** Whether the agent can work: some offered provider is signed in. Undefined if unknown. */
    async ready(): Promise<boolean | undefined> {
      const i = await settings.get();
      return 'error' in i ? undefined : i.providers.some((p) => p.connected);
    },
  };
}
