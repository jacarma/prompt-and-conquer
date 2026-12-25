import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gameEvent, initialWorld, reduce } from '@pac/protocol';
import type { WorldState } from '@pac/protocol';
import { EventLog } from './log.ts';
import { migrateWorld } from './migrate.ts';
import { createBridgeServer } from './server.ts';
import type { WorldSummary } from './server.ts';
import { closeStaleRuns } from './translate.ts';
import { openCodeHarness } from './opencode.ts';
import { sealKey } from './seal.ts';
import { isLang, readSettings, saveSettings } from './settings.ts';
import { watchPort } from './port.ts';
import { addWorld, openWorlds, saveWorlds, worldDir } from './worlds.ts';
import type { World } from './worlds.ts';
import { lastPort, portLeftOpen, startWorld } from './runtime.ts';
import type { Shared, WorldRuntime } from './runtime.ts';
import { setBridgeLang, tr } from './lang.ts';
import { watchTailscale } from './tailscale.ts';
import { tailscaleSessions } from './sessions.ts';
import { pushNotifier, vapidKeys } from './push.ts';

/**
 * pac-bridge: the agent harness (OpenCode) → AG-UI events for the game, and
 * the game's answers and orders → the harness. Configuration from the
 * environment (see README.md).
 *
 * Every world runs at once: its history is always here, and its agents are on
 * while it is awake (something under way, or someone looking at it). A world
 * with nothing going on and nobody looking falls asleep after a while.
 */
const env = process.env;

const dataDir = resolve(env['PAC_DATA_DIR'] ?? './data');
const port = Number(env['PORT'] ?? 8080);
const unit = env['PAC_UNIT'] || 'agente';
const ctlDir = env['PAC_CTL_DIR'] || undefined;
/** How long a world with nothing going on and nobody looking stays awake. */
const SLEEP_AFTER_MS = 10 * 60_000;

/**
 * The pairing token: PAC_TOKEN, or one made on first start and kept with the
 * data. A device pairs by opening the game once with `#pair=<token>`.
 */
function pairingToken(): string {
  if (env['PAC_TOKEN']) return env['PAC_TOKEN'];
  const file = join(dataDir, 'token');
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  mkdirSync(dataDir, { recursive: true });
  const t = randomBytes(24).toString('base64url');
  writeFileSync(file, `${t}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  return t;
}
const token = pairingToken();
const hosts = (env['PAC_HOSTS'] ?? '').split(',').map((h) => h.trim()).filter(Boolean);
// Tailscale, if its container shares the socket: its name joins `hosts` once it's up.
const tailscale = env['PAC_TAILSCALE_SOCKET'] ? watchTailscale(env['PAC_TAILSCALE_SOCKET'], hosts) : undefined;

// The game's settings (model, language, drones per world): not a world's.
const settingsFile = join(dataDir, 'settings.json');
let settings = readSettings(settingsFile);
// Until the game's ⚙ says otherwise: PAC_LANG (start.sh writes the computer's on the first run), or English.
const defaultLang = isLang(env['PAC_LANG']) ? env['PAC_LANG'] : 'en';
setBridgeLang(settings.lang ?? defaultLang);
const drones = () => settings.drones ?? 2;
const seal = sealKey(join(dataDir, 'seal.json'));
// Notifications to the devices that asked for them (the settings card).
const push = pushNotifier(join(dataDir, 'push.json'), vapidKeys(join(dataDir, 'vapid.json')));

/** Writes a control file for the agent's container (read-only there). */
const tell = (name: string, text: string) => {
  if (!ctlDir) return;
  try {
    writeFileSync(join(ctlDir, `${name}.tmp`), text);
    renameSync(join(ctlDir, `${name}.tmp`), join(ctlDir, name));
  } catch (e) { console.error(`[bridge] /ctl/${name}`, e); }
};

// --- Worlds ------------------------------------------------------------------

/** `current` is now the world last looked at: the one the preview serves. */
const worlds = openWorlds(dataDir);
saveWorlds(dataDir, worlds, ctlDir);
/** Every world: the agent's container makes and keeps a clone per drone of each. */
const tellWorlds = () => tell('worlds', worlds.worlds.map((w) => `${w.id}\n`).join(''));
tellWorlds();
tell('drones', `${drones()}\n`);

interface Entry {
  world: World;
  log: EventLog;
  state: WorldState;
  rt?: WorldRuntime;
  viewers: number;
  /** When it last had someone looking or something under way. */
  lastActive: number;
}
const entries = new Map<string, Entry>();

function entry(w: World): Entry {
  let e = entries.get(w.id);
  if (e) return e;
  if (migrateWorld(worldDir(dataDir, w.id))) console.log(`[pac] ${w.id}: buildings with the new ids (copy in *.v1)`);
  const log = new EventLog(join(worldDir(dataDir, w.id), 'events.jsonl'));
  for (const x of closeStaleRuns(log.since(), String(Date.now()))) log.append(x);
  let state = initialWorld();
  for (const x of log.since()) state = reduce(state, x);
  e = { world: w, log, state, viewers: 0, lastActive: Date.now() };
  const me = e;
  log.on((x) => {
    const before = new Set(me.state.decisions.map((d) => d.interruptId));
    me.state = reduce(me.state, x);
    // A new question: to the phone, even locked. One notification per world (the latest replaces it).
    const asked = me.state.decisions.filter((d) => !before.has(d.interruptId));
    if (asked.length) {
      const n = me.state.decisions.length;
      void push.notify({
        title: n > 1 ? tr('{world}: {n} decisions waiting', { world: me.world.name, n }) : tr('{world}: the agent has a question', { world: me.world.name }),
        body: asked.at(-1)!.question.slice(0, 200),
        world: me.world.id,
        tag: me.world.id,
      });
    }
  });
  entries.set(w.id, e);
  return e;
}

/** A world with orders not finished (as its orders file says): its agents start with the bridge. */
function hasWork(id: string): boolean {
  try {
    const v = JSON.parse(readFileSync(join(worldDir(dataDir, id), 'orders.json'), 'utf8')) as { phase?: string }[];
    return Array.isArray(v) && v.some((o) => o.phase === 'queued' || o.phase === 'talking' || o.phase === 'building');
  } catch {
    return false;
  }
}

// The one preview: it serves the world last looked at (the agent's container
// points /repo/current at it), and opens if that world left its port open.
const previewUrl = env['PAC_PREVIEW_URL'];
let shown = worlds.current;
const preview = previewUrl
  ? watchPort(previewUrl, (p) => { const e = entries.get(shown); void e?.rt?.portFeed(p); }, { last: lastPort(entry(worlds.worlds.find((w) => w.id === shown)!).log) ?? { state: 'closed' } })
  : undefined;
async function show(id: string): Promise<void> {
  if (!preview || id === shown) return;
  shown = id;
  worlds.current = id;
  saveWorlds(dataDir, worlds, ctlDir);
  const e = entries.get(id);
  preview.reset(e ? lastPort(e.log) : undefined);
  // The container moves /repo/current within a second; then the preview follows.
  await new Promise((r) => setTimeout(r, 1500));
  if (shown !== id) return;
  await (e && portLeftOpen(e.log) ? preview.open() : preview.close()).catch(() => {});
}
if (preview) {
  const e = entries.get(shown);
  (e && portLeftOpen(e.log) ? preview.open() : preview.close()).catch(() => {
    // The preview isn't up yet: it starts closed unless told, and the player can open it.
  });
}

const shared: Shared = {
  dataDir,
  unit,
  ...(env['PAC_WORKSPACE_DIR'] ? { workspace: env['PAC_WORKSPACE_DIR'] } : {}),
  ...(env['PAC_REPO_DIR'] ? { repoRoot: env['PAC_REPO_DIR'] } : {}),
  ...(env['PAC_REPO_URL'] ? { repoUrl: env['PAC_REPO_URL'] } : {}),
  ...(env['PAC_PLAYER'] ? { player: env['PAC_PLAYER'] } : {}),
  opencode: { url: env['OPENCODE_URL'] ?? 'http://opencode:4096', ...(env['OPENCODE_SERVER_PASSWORD'] ? { password: env['OPENCODE_SERVER_PASSWORD'] } : {}) },
  offered: (env['PAC_PROVIDERS'] ?? '').split(/[\s,]+/).filter(Boolean),
  model: () => settings.model ?? (env['PAC_MODEL'] || undefined),
  drones,
  architect: {
    ...(env['PAC_ARCHITECT_URL'] ? { url: env['PAC_ARCHITECT_URL'] } : {}),
    ...(env['PAC_ARCHITECT_MODEL'] ? { model: env['PAC_ARCHITECT_MODEL'] } : {}),
    ...(env['PAC_ARCHITECT_KEY'] ? { key: env['PAC_ARCHITECT_KEY'] } : {}),
    keywords: env['PAC_ARCHITECT'] === 'palabras',
  },
  seal,
  ...(preview ? { preview: {
    open: preview.open,
    close: preview.close,
    show,
    ...(env['PAC_PREVIEW_PUBLIC_URL'] ? { publicUrl: env['PAC_PREVIEW_PUBLIC_URL'] } : { publicPort: Number(env['PAC_PREVIEW_PORT'] ?? 8081) }),
  } } : {}),
};

/** The world's agents on (if they weren't). */
function wake(e: Entry): WorldRuntime {
  e.lastActive = Date.now();
  if (!e.rt) {
    console.log(`[bridge] wakes up: ${e.world.name} (${e.world.id})`);
    e.rt = startWorld(e.world, e.log, shared);
  }
  return e.rt;
}

// Sleep: nobody looking, nothing under way, for a while.
setInterval(() => {
  for (const e of entries.values()) {
    if (!e.rt) continue;
    if (e.viewers > 0 || e.rt.busy()) { e.lastActive = Date.now(); continue; }
    if (Date.now() - e.lastActive < SLEEP_AFTER_MS) continue;
    console.log(`[bridge] falls asleep: ${e.world.name} (${e.world.id})`);
    const rt = e.rt;
    delete e.rt;
    void rt.stop().catch(() => {});
  }
}, 60_000).unref();

for (const w of worlds.worlds) {
  const e = entry(w);
  if (hasWork(w.id)) wake(e);
}

function summary(e: Entry): WorldSummary {
  const s = e.state;
  const last = e.log.since(Math.max(0, e.log.since().length - 1))[0] as { timestamp?: number } | undefined;
  return {
    buildings: Object.values(s.modules).filter((m) => m.status === 'done').length,
    // Works under way (being agreed or built): a drone's last words stay after it is done.
    working: Object.values(s.modules).filter((m) => m.status !== 'done').length,
    decisions: s.decisions.length,
    queue: s.queue ?? 0,
    ...(last?.timestamp ? { last: new Date(last.timestamp).toISOString() } : {}),
    awake: !!e.rt,
  };
}

// --- Providers (the settings card) --------------------------------------------

// OpenCode's provider catalog takes a second or two: kept, and renewed in the background once old.
const catalogHarness = openCodeHarness({ url: shared.opencode.url, ...(shared.opencode.password ? { password: shared.opencode.password } : {}), offered: shared.offered });
let kept: { at: number; p: ReturnType<NonNullable<typeof catalogHarness.providers>> } | undefined;
const catalog = () => {
  const fresh = () => {
    const p = catalogHarness.providers!();
    p.then(() => { kept = { at: Date.now(), p }; }, () => { if (kept?.p === p) kept = undefined; });
    return p;
  };
  if (!kept) { const p = fresh(); kept = { at: Date.now(), p }; return p; }
  if (Date.now() - kept.at > 5 * 60_000) { const old = kept.p; kept.at = Date.now(); void fresh().catch(() => {}); return old; }
  return kept.p;
};
// Until OpenCode answers: then the catalog is ready, and with no model chosen, the first signed-in provider's suggestion.
void (async () => {
  for (;;) {
    try {
      const ps = await catalog();
      if (!settings.model && !env['PAC_MODEL']) {
        const p = ps.find((x) => x.connected && x.models.length);
        const m = p?.suggested && p.models.some((x) => x.id === p.suggested) ? p.suggested : p?.models[0]?.id;
        if (m) { settings = { ...settings, model: m }; saveSettings(settingsFile, settings); console.log(`[bridge] model: ${m}`); }
      }
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 5_000));
    }
  }
})();

// --- Server --------------------------------------------------------------------

const server = createBridgeServer({
  tuningFile: join(dataDir, 'buildings.json'),
  token,
  hosts,
  ...(tailscale ? { tailscale, sessions: { ...tailscaleSessions(tailscale.status), sealKey: seal.publicKey } } : {}),
  push: {
    publicKey: push.publicKey,
    subscribe: push.subscribe,
    unsubscribe: push.unsubscribe,
    test: (endpoint) => push.test(endpoint, { title: 'Prompt & Conquer', body: tr('This is how the game will tell you when an agent asks you something.'), tag: 'test' }),
  },
  ...(env['PAC_STATIC_DIR'] ? { staticDir: resolve(env['PAC_STATIC_DIR']) } : {}),
  ...(shared.preview ? { previewAt: shared.preview.publicUrl ? { publicUrl: shared.preview.publicUrl } : { publicPort: shared.preview.publicPort ?? 8081 } } : {}),
  world: (id) => {
    const w = worlds.worlds.find((x) => x.id === id);
    if (!w) return undefined;
    const e = entry(w);
    const rt = wake(e);
    return {
      log: e.log,
      ...rt.api,
      viewer: () => {
        e.viewers++;
        e.lastActive = Date.now();
        // The preview follows whoever looks last.
        void show(id);
        return () => { e.viewers--; e.lastActive = Date.now(); };
      },
    };
  },
  settings: {
    get: () => ({ ...(settings.model ?? env['PAC_MODEL'] ? { model: settings.model ?? env['PAC_MODEL']! } : {}), lang: settings.lang ?? defaultLang, drones: drones() }),
    providers: () => catalog(),
    set: (s) => {
      settings = { ...settings, ...s };
      saveSettings(settingsFile, settings);
      setBridgeLang(settings.lang ?? defaultLang);
      tell('drones', `${drones()}\n`);
      // More drones now: queued orders may go, in every world awake.
      for (const e of entries.values()) e.rt?.drain();
    },
  },
  worlds: {
    list: () => worlds.worlds.map((w) => ({ ...w, summary: summary(entry(w)) })),
    create: (name) => {
      const w = addWorld(worlds, name);
      saveWorlds(dataDir, worlds, ctlDir);
      tellWorlds();
      const e = entry(w);
      // Its first event: the mothership lands (the client plays it if it comes in soon after).
      e.log.append(gameEvent('game:world_founded', { name: w.name, at: Date.parse(w.created) }));
      wake(e);
      return w;
    },
  },
});

// HOST: listen on one address only (in the sandbox, the control network's, so agents can't reach the API).
const host = env['HOST'] || undefined;
server.listen(port, host, () => {
  console.log(`[bridge] listening on ${host ?? '*'}:${port}; agent: ${unit}; ${worlds.worlds.length} worlds; data in ${dataDir}`);
  const pub = (env['PAC_PUBLIC_URL'] ?? 'http://localhost:8080/').replace(/\/?$/, '/');
  console.log(`[bridge] to pair a device, open it with: ${pub}#pair=${token}&k=${seal.publicKey}`);
});

const shutdown = () => {
  for (const e of entries.values()) e.rt?.stop().catch(() => {});
  preview?.stop();
  tailscale?.stop();
  server.close();
  setTimeout(() => process.exit(0), 500).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
