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
  const lang = $<HTMLSelectElement>('setLang'), provider = $<HTMLSelectElement>('setProvider'), model = $<HTMLSelectElement>('setModel');
  const key = $<HTMLInputElement>('setKey'), go = $<HTMLButtonElement>('setGo');
  let info: SettingsInfo | undefined;
  /** First start: no provider has a key yet, and the game can't work without one. */
  let required = false;

  const option = (value: string, text: string) => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = text;
    return o;
  };

  function showProvider(p: ProviderInfo | undefined, keepModel?: string) {
    $('setProviderState').textContent = !p ? '' : p.connected
      ? t('{name} ya tiene clave. Escribe otra solo si quieres cambiarla.', { name: p.name })
      : t('{name} no tiene clave todavía: sin ella, el agente no puede trabajar.', { name: p.name });
    key.placeholder = p?.connected ? t('Clave de API (si quieres cambiarla)') : t('Clave de API');
    model.replaceChildren(...(p?.models ?? []).map((m) => option(m.id, m.name)));
    const pick = [keepModel, p?.suggested].find((m) => m && p?.models.some((x) => x.id === m));
    if (pick) model.value = pick;
  }

  provider.addEventListener('change', () => showProvider(info?.providers.find((p) => p.id === provider.value)));

  function render(i: SettingsInfo) {
    info = i;
    lang.value = i.lang ?? 'es';
    provider.replaceChildren(...i.providers.map((p) => option(p.id, `${p.name}${p.connected ? '' : t(' · sin clave')}`)));
    const current = i.providers.find((p) => i.model?.startsWith(`${p.id}/`)) ?? i.providers.find((p) => p.connected) ?? i.providers[0];
    if (current) provider.value = current.id;
    showProvider(current, i.model);
    key.value = '';
    // Where a key goes, and how: said before it is typed.
    $('setKeyNote').textContent = onThisMachine()
      ? t('La clave se queda en este ordenador, con el agente (que la usa para trabajar).')
      : pairing.sealKey()
        ? t('La clave viaja cifrada hasta el ordenador. En una Wi-Fi que no es tuya, mejor escríbela allí.')
        : t('Este móvil se emparejó sin la clave para cifrar: para escribir claves, vuelve a escanear el QR o hazlo en el ordenador.');
    $('setAccess').textContent = onThisMachine()
      ? t('Juegas en el ordenador: nada sale de él. Para el móvil, el juego tiene que estar abierto a tu Wi-Fi (PAC_BIND=0.0.0.0 en .env) y se empareja con el QR.')
      : t('Juegas por tu Wi-Fi, sin cifrar: en una Wi-Fi compartida, otros podrían ver lo que haces y el token del juego (no tus claves, que van cifradas). Úsalo solo en tu casa.');
  }

  go.addEventListener('click', async () => {
    go.disabled = true;
    const typed = key.value.trim();
    const chosen = info?.providers.find((p) => p.id === provider.value);
    if (required && !typed && !chosen?.connected) return toast(t('Falta la clave de API de {name}.', { name: chosen?.name ?? provider.value }));
    const error = await settings.save({
      lang: lang.value === 'en' ? 'en' : 'es',
      ...(model.value ? { model: model.value } : {}),
      ...(typed ? { key: { provider: provider.value, key: typed } } : {}),
    });
    go.disabled = false;
    if (error) return toast(error);
    key.value = '';
    required = false;
    card.classList.remove('on');
    const langChanged = info && (info.lang ?? 'es') !== lang.value;
    toast(typed ? t('Guardado. El agente ya tiene la clave.') : t('Guardado.'));
    // The interface's language comes with the page.
    if (langChanged) setTimeout(() => location.reload(), 800);
  });
  $('setClose').addEventListener('click', () => { key.value = ''; card.classList.remove('on'); });

  function show(first: boolean) {
    required = first;
    $('setTitle').textContent = first ? t('Antes de empezar') : t('El juego');
    $('setFirst').hidden = !first;
    $('setClose').hidden = first;
    card.classList.add('on');
  }

  return {
    async open() {
      const i = await settings.get();
      if ('error' in i) return toast(i.error);
      render(i);
      show(false);
    },
    /** The first start's step: the settings, until a provider has a key. */
    async openRequired() {
      const i = await settings.get();
      if ('error' in i) return toast(i.error);
      render(i);
      show(true);
    },
    close: () => card.classList.remove('on'),
    /** Whether the agent can work: some offered provider has a key. Undefined if unknown. */
    async ready(): Promise<boolean | undefined> {
      const i = await settings.get();
      return 'error' in i ? undefined : i.providers.some((p) => p.connected);
    },
  };
}
