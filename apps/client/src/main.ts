import './style.css';
import { authHeaders, bridgeBackend, chooseBackend, fetchWorlds, pairing, simulatorBackend } from './backend.ts';
import type { WorldInfo } from './backend.ts';
import type { BridgeStatus } from './backend.ts';
import { createStore } from './store.ts';
import { loadModels } from './scene/models.ts';
import { World3D } from './scene/world3d.ts';
import type { PortKind } from './scene/world3d.ts';
import { createOverlay } from './ui/overlay.ts';
import { createDecisionCard } from './ui/decisions.ts';
import { createModuleCard } from './ui/module.ts';
import { createPortCard } from './ui/port.ts';
import { showWorldsScreen } from './ui/worlds.ts';
import { createSettingsCard } from './ui/settings.ts';
import { createRulesCard } from './ui/rules.ts';
import { setLang, t, translatePage } from './i18n.ts';
import { readTuning } from './scene/tuning.ts';
import { tutorialBackend } from './tutorial/backend.ts';
import { startGuide } from './tutorial/guide.ts';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const eur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });

const BRIDGE_STATUS: Record<Exclude<BridgeStatus, 'live' | 'unpaired'>, string> = {
  connected: t('Connected to the agents.'),
  disconnected: t('No connection to the bridge. Retrying…'),
  'answer-failed': t('The answer didn\'t reach the bridge. Try again.'),
};

function toast(msg: string) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(Number(t.dataset['h']));
  t.dataset['h'] = String(setTimeout(() => t.classList.remove('on'), 3200));
}

async function main() {
  // Opened with the pairing link: keep the token, wipe it from the address.
  pairing.adopt();
  // Installable (with the manifest), and the 3D models kept on the device (public/sw.js).
  // HTTPS or localhost only; not in the dev server, whose files change all the time.
  if (!import.meta.env.DEV && isSecureContext && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register(new URL(`${import.meta.env.BASE_URL}sw.js`, location.href)).catch((e) => console.warn('[pac] service worker', e));
  }
  // ?lang=en|es: the tutorial's link can say it (a bridge's settings say it otherwise).
  const asked = new URLSearchParams(location.search).get('lang');
  if (asked === 'en' || asked === 'es') setLang(asked);
  // In the language last used here; corrected below if the game's settings changed it.
  translatePage();
  // The building studio is its own page in the same app: /estudio.
  if (/\/estudio\/?$/.test(location.pathname)) {
    document.body.classList.add('studio-on');
    $('studio').hidden = false;
    const { startStudio } = await import('./studio/studio.ts');
    return startStudio($('studio'));
  }
  const params = new URLSearchParams(location.search);
  const base = new URL(import.meta.env.BASE_URL, location.href).href;
  const unpaired = () => {
    // A Tailscale session that ran out, a bridge that restarted, or a pairing
    // it no longer knows: through Tailscale, a new session and the page again
    // (once a minute at most, so a refusal can't loop).
    pairing.forget();
    let recent = false;
    try { recent = Date.now() - Number(sessionStorage.getItem('pac.again') ?? 0) < 60_000; } catch { /* no storage: no retry */ recent = true; }
    void (recent ? Promise.resolve(false) : pairing.session(base)).then((again) => {
      if (again) try { sessionStorage.setItem('pac.again', String(Date.now())); } catch { /* checked above */ }
      if (again) return location.reload();
      $('load').style.display = 'none';
      $('pairCard').classList.add('on');
    });
  };
  // On load the bridge replays its whole history (old errors included): only
  // what happens after that is news worth a toast, a buzz or a popup.
  let live = false;
  const kind = await chooseBackend(params.get('backend'), base);
  // With no bridge, the tutorial (?tutorial=auto plays itself, for the video); ?backend=sim, the old demo.
  const tutorial = kind === 'sim' && (params.has('tutorial') || params.get('backend') !== 'sim');
  const auto = params.get('tutorial') === 'auto';
  const seedParam = Number(params.get('seed'));
  let here: WorldInfo | undefined;
  if (kind === 'bridge') {
    const info = (await fetch(new URL('backend.json', base), { cache: 'no-store' }).then((r) => r.json()).catch(() => null)) as { lang?: unknown } | null;
    if ((info?.lang === 'en' || info?.lang === 'es') && setLang(info.lang)) return location.reload();
    // Not paired here: through Tailscale, the owner's devices get a session.
    if (!pairing.kept()) await pairing.session(base);
    // The game opens on the worlds; `?w=<id>` is being inside one.
    const list = await fetchWorlds(base);
    if (list === 'unpaired') return unpaired();
    here = list?.worlds.find((w) => w.id === params.get('w'));
    if (!here) {
      showWorldsScreen(base, toast, unpaired);
      // The settings are the whole game's, not a world's: also here, with no map (and no WebGL).
      const root = bridgeBackend(base, (s) => { if (s === 'unpaired') unpaired(); });
      if (root.settings) {
        const setCard = createSettingsCard(root.settings, toast, root.tailscale, root.push);
        $('wSettings').addEventListener('click', () => void setCard.open());
      }
      return;
    }
    $('project').textContent = `[${here.name.toUpperCase()}]`;
    document.title = `${here.name} · Prompt & Conquer`;
  }
  const models = await loadModels((done, total) => {
    $('lbar').style.width = `${(done / total) * 100}%`;
    $('ltxt').textContent = t('{done} / {total} models', { done, total });
  });
  const backend = kind === 'bridge'
    ? bridgeBackend(base, (s) => {
      if (s === 'live') live = true;
      else if (s === 'unpaired') unpaired();
      else toast(BRIDGE_STATUS[s]);
    }, here ? { world: here.id } : {})
    : tutorial
      ? (live = true, tutorialBackend(seedParam || 7, base))
      // ?speed=4 plays the simulated scenario four times faster.
      : (live = true, simulatorBackend({ speed: Number(params.get('speed')) || 1 }));
  const store = createStore(backend);
  // Construir: say what you want; the agent takes it from there.
  const sheet = $('orderSheet'), orderText = $('orderText') as HTMLTextAreaElement, orderGo = $('orderGo') as HTMLButtonElement;
  const closeSheet = () => sheet.classList.remove('on');
  // ?seed= and ?at=x,z&zoom=…: another map and a fixed view, to check the terrain by hand (the simulator ignores the map).
  const world = new World3D(models, here ? { seed: here.seed } : seedParam ? { seed: seedParam } : {});
  const at = params.get('at')?.split(',').map(Number);
  if (at?.length === 2 && at.every(Number.isFinite)) world.lookAt(at[0]!, at[1]!, Number(params.get('zoom')) || undefined);
  const card = createDecisionCard(store.get, (id, choice, text) => {
    store.decide(id, choice, text);
    toast(t('Order sent.'));
  });
  // The order box: something new, or an improvement of a building (improving ≠ undefined).
  let improving: string | undefined;
  const openSheet = (moduleId?: string, name?: string) => {
    card.close();
    improving = moduleId;
    $('orderQ').textContent = name ? t('What shall we improve in «{name}»?', { name }) : t('What shall we build?');
    orderGo.textContent = name ? t('Improve') : t('Order');
    sheet.classList.add('on');
    orderText.focus();
  };
  const modCard = createModuleCard(store.get, (id, name) => openSheet(id, name));
  const openModule = (id: string) => {
    card.close();
    closeSheet();
    modCard.open(id);
  };
  const overlay = createOverlay($('overlay'), world, store.get, (decisionId, incident) => {
    modCard.close();
    rulesCard?.close();
    if (!card.open(decisionId) && incident) toast(incident);
  }, openModule, (kind) => openPort(kind), () => openRules());
  world.onPick = openModule;

  world.onProject = (project) => overlay.update(project);
  // The studio's tuning, if a bridge serves it (elsewhere: nothing tuned).
  fetch(new URL('buildings.json', base), { cache: 'no-store', headers: authHeaders() }).then((r) => r.json()).then((t) => world.setTuning(readTuning(t)), () => {});
  world.onFrame = ({ fps, calls, idle }) => {
    $('fps').textContent = String(fps);
    $('calls').textContent = String(calls);
    $('pstate').textContent = idle ? t('idle: GPU stopped') : t('active (30 fps max.)');
  };

  store.subscribe((state, prev) => {
    world.sync(state);
    card.sync(state);
    modCard.sync();
    $('day').textContent = t('Day {n}', { n: state.day });
    $('budget').textContent = `${eur.format(state.budget.spentEur)} / ${eur.format(state.budget.limitEur)}`;
    const n = Object.keys(state.agents).length;
    $('agents').textContent = n === 1 ? t('1 agent') : t('{n} agents', { n });
    const badge = $('badge');
    badge.textContent = String(state.decisions.length);
    badge.classList.toggle('off', state.decisions.length === 0);
    if (!live) return;
    if (state.decisions.length > prev.decisions.length) {
      if ('vibrate' in navigator) navigator.vibrate?.(30);
      card.arrived(modCard.isOpen() || sheet.classList.contains('on'));
    }
    if (state.log.length > prev.log.length) toast(state.log.at(-1) ?? '');
  });

  $('bQueue').addEventListener('click', () => {
    closeSheet();
    modCard.close();
    rulesCard?.close();
    portCard.close();
    if (card.isOpen()) card.close();
    else if (!card.open()) toast(t('No pending decisions.'));
  });
  $('bBuild').addEventListener('click', () => {
    if (sheet.classList.contains('on')) return closeSheet();
    modCard.close();
    rulesCard?.close();
    portCard.close();
    openSheet();
  });
  $('orderCancel').addEventListener('click', closeSheet);
  orderGo.addEventListener('click', async () => {
    const text = orderText.value.trim();
    if (!text) return void orderText.focus();
    orderGo.disabled = true;
    const error = await backend.order(text, improving);
    orderGo.disabled = false;
    if (error) return toast(error);
    orderText.value = '';
    closeSheet();
    toast(improving ? t('Improvement ordered. The agent will ask you what it needs.') : t('Order sent. The agent will ask you what it needs.'));
  });
  // Ajustes: the gear. On a first start without any provider key, it opens by itself.
  const gear = $('bSettings');
  if (backend.settings) {
    const setCard = createSettingsCard(backend.settings, toast, backend.tailscale, backend.push);
    gear.addEventListener('click', () => {
      closeSheet();
      modCard.close();
    rulesCard?.close();
      if (card.isOpen()) card.close();
      void setCard.open();
    });
    // Nobody signed in to a model provider: the card says how (start.sh, on the computer).
    void setCard.ready().then((ok) => { if (ok === false) void setCard.open(); });
  } else gear.hidden = true;
  // The project's name: back to the worlds (this one keeps working).
  if (kind === 'bridge') $('project').addEventListener('click', () => { location.search = ''; });
  // Explorar: the port, where the product built so far can be seen.
  // A port opened or closed, or ⌖: the camera goes to see it.
  const portCard = createPortCard(store.get, backend.port, toast, backend.github, (kind) => world.flyTo(world.portCentre(kind)));
  store.subscribe(() => portCard.sync());
  $('bExplore').addEventListener('click', () => {
    closeSheet();
    modCard.close();
    rulesCard?.close();
    if (card.isOpen()) card.close();
    portCard.toggle();
  });
  const openPort = (kind: PortKind) => {
    closeSheet();
    modCard.close();
    rulesCard?.close();
    if (card.isOpen()) card.close();
    portCard.open(kind);
  };
  world.onPickPort = openPort;
  world.onPickShip = () => openRules();
  // Normas: the ship's name. The project's AGENTS.md, as choices or as text.
  const rulesCard = backend.rules ? createRulesCard(backend.rules, toast) : undefined;
  const openRules = () => {
    if (!rulesCard) return;
    closeSheet();
    modCard.close();
    if (card.isOpen()) card.close();
    portCard.close();
    void rulesCard.open();
  };

  $('load').style.display = 'none';
  world.sync(store.get());
  backend.start();
  if (tutorial) {
    $('project').textContent = '[TUTORIAL]';
    // The building studio isn't ready to be shown off: no link to it in the demo.
    $('modStudio')?.remove();
    // Nor the frame counter: it's for working on the game.
    $('perf')!.hidden = true;
    startGuide(store.get, (l) => store.subscribe(l), { auto, landed: () => !world.landingNow });
  }
}

main().catch((err: unknown) => {
  $('ltxt').textContent = `Error: ${err instanceof Error ? err.message : String(err)}`;
});
