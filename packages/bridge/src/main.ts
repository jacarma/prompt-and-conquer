import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EventLog } from './log.ts';
import { createBridgeServer } from './server.ts';
import { Translator, closeStaleRuns } from './translate.ts';
import type { HarnessCall, HarnessStatus } from './harness.ts';
import { openCodeHarness } from './opencode.ts';
import { localRepo } from './git.ts';
import { githubPort } from './github.ts';
import type { GithubPort } from './github.ts';
import { sealKey } from './seal.ts';
import { readSettings, saveSettings } from './settings.ts';
import { Orders } from './orders.ts';
import type { Repo, Step } from './orders.ts';
import { classifierArchitect, keywordArchitect, modelArchitect } from './architect.ts';
import { watchPort } from './port.ts';
import { WORLD_ID, addWorld, openWorlds, saveWorlds, worldDir } from './worlds.ts';
import { gameEvent, isGameEvent } from '@pac/protocol';
import type { Port, Remote } from '@pac/protocol';
import { bridgeLang, setBridgeLang, tr } from './lang.ts';
import { DEFAULT_RULES, commitRules, ensureRepo, parseRules, readRulesFile, withRules } from './rules.ts';

/**
 * pac-bridge: the agent harness (OpenCode) → AG-UI events for the game, and
 * the game's answers and orders → the harness. Configuration from the
 * environment (see README.md).
 */
const env = process.env;

const dataDir = resolve(env['PAC_DATA_DIR'] ?? './data');
const port = Number(env['PORT'] ?? 8080);
// The drone on the map. One for now: orders go to it, one at a time.
const unit = env['PAC_UNIT'] || 'agente';

// The world being played: its history, orders and sessions live in its own folder.
const ctlDir = env['PAC_CTL_DIR'] || undefined;
const worlds = openWorlds(dataDir);
saveWorlds(dataDir, worlds, ctlDir);
const world = worlds.worlds.find((w) => w.id === worlds.current)!;
const worldData = worldDir(dataDir, world.id);
console.log(`[bridge] mundo: ${world.name} (${world.id})`);

const log = new EventLog(join(worldData, 'events.jsonl'));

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
for (const e of closeStaleRuns(log.since(), String(Date.now()))) log.append(e);

const translator = new Translator();
const publish = (events: ReturnType<Translator['event']>) => { for (const e of events) log.append(e); };

// The project repo: a bare repo the agent pushes to, read here (read-only). How a building is known to be built.
// PAC_REPO_DIR holds one per world (w/<id>), made by the agent's container.
const repoDir = env['PAC_REPO_DIR'] ? join(env['PAC_REPO_DIR'], 'w', world.id) : undefined;
let github: GithubPort | undefined;
let githubWeb: string | undefined;
const repo: Repo | undefined = repoDir ? localRepo(repoDir, env['PAC_REPO_URL'] || repoDir, () => githubWeb) : undefined;
// The setup card's choices (model, language): the game's, not a world's.
const settingsFile = join(dataDir, 'settings.json');
let settings = readSettings(settingsFile);
setBridgeLang(settings.lang ?? 'es');
// The drones: as many agents at once as the settings say, each in its own
// clone of the world's project (the agent's container makes them: /ctl/drones).
const drones = () => settings.drones ?? 2;
const units = () => Array.from({ length: drones() }, (_, i) => (i === 0 ? unit : `dron-${i + 1}`));
const workspace = env['PAC_WORKSPACE_DIR'];
const dirOf = (u: string) => (workspace ? `${workspace}/${world.id}${u === unit ? '' : `--${u}`}` : undefined);
const tellDrones = () => {
  if (!ctlDir) return;
  try { writeFileSync(join(ctlDir, 'drones'), `${drones()}\n`); } catch (e) { console.error('[bridge] /ctl/drones', e); }
};
tellDrones();
const harness = openCodeHarness({
  url: env['OPENCODE_URL'] ?? 'http://opencode:4096',
  ...(env['OPENCODE_SERVER_PASSWORD'] ? { password: env['OPENCODE_SERVER_PASSWORD'] } : {}),
  model: () => settings.model ?? (env['PAC_MODEL'] || undefined),
  file: join(worldData, 'opencode.json'),
  defaultUnit: unit,
  // The providers signed in with start.sh --provider: the game offers only these.
  offered: (env['PAC_PROVIDERS'] ?? '').split(/[\s,]+/).filter(Boolean),
  dirOf,
  units,
});

// How buildings look: a classifier (PAC_ARCHITECT_URL + _MODEL, _KEY if it needs one), the
// agent's own model through the harness, or keywords (PAC_ARCHITECT=palabras, or no other way).
const architect = env['PAC_ARCHITECT_URL'] && env['PAC_ARCHITECT_MODEL']
  ? classifierArchitect({ url: env['PAC_ARCHITECT_URL'], model: env['PAC_ARCHITECT_MODEL'], ...(env['PAC_ARCHITECT_KEY'] ? { key: env['PAC_ARCHITECT_KEY'] } : {}) })
  : harness.choose && env['PAC_ARCHITECT'] !== 'palabras'
    ? modelArchitect((prompt, schema) => harness.choose!(prompt, schema))
    : keywordArchitect;
console.log(`[bridge] arquitecto: ${architect.name}`);
const orders = new Orders({
  translator, architect, units, authorOf: (u) => (workspace ? `dron-${units().indexOf(u) + 1}` : undefined), file: join(worldData, 'orders.json'), ...(repo ? { repo } : {}), ...(env['PAC_PLAYER'] ? { player: env['PAC_PLAYER'] } : {}),
  // The architect answers after the building has started: its looks arrive then.
  later: (step) => apply(step),
});
publish(orders.reopen());
void orders.backfill().then(publish);


let apply: (step: Step) => void = () => {};
const call = (c: HarnessCall) => {
  harness.call(c).catch((e: unknown) => {
    const why = e instanceof Error ? e.message : String(e);
    // A lost message would leave its order waiting forever: the player decides.
    if (c.type === 'send') apply(orders.undelivered(c.unit, why));
    else log.append({ type: 'RUN_ERROR', message: tr('{harness} no aceptó la respuesta: {why}', { harness: harness.name, why }) });
  });
};
apply = (step: Step) => {
  publish(step.events);
  for (const c of step.calls) call(c);
  // A drone may have come free (or a building): queued orders go out.
  if (step.events.length || step.calls.length) {
    const next = orders.drain();
    if (next.events.length || next.calls.length) apply(next);
  }
};
const applyLater = (p: Promise<Step>) => p.then(apply, (e: unknown) => log.append({ type: 'RUN_ERROR', message: tr('Error con el encargo: {error}', { error: e instanceof Error ? e.message : String(e) }) }));

let lastStatus = '';
let connected = false;
const onStatus = (s: HarnessStatus) => {
  const line = s.state === 'connected' ? tr('Conectado con {harness}', { harness: harness.name }) : tr('Sin conexión con {harness}', { harness: harness.name });
  connected = s.state === 'connected';
  // The settings card's provider catalog, ready before anyone opens it.
  if (connected) void catalog().catch(() => {});
  // No model chosen yet: the first signed-in provider's suggestion (⚙ changes it).
  if (connected && !settings.model && !env['PAC_MODEL'] && harness.providers) {
    void catalog().then((ps) => {
      const p = ps.find((x) => x.connected && x.models.length);
      const m = p?.suggested && p.models.some((x) => x.id === p.suggested) ? p.suggested : p?.models[0]?.id;
      if (m && !settings.model) { settings = { ...settings, model: m }; saveSettings(settingsFile, settings); console.log(`[bridge] modelo: ${m}`); }
    }).catch(() => {});
  }
  console.log(`[bridge] ${line}${s.state === 'disconnected' ? ` (${s.reason})` : ''}`);
  // Only transitions reach the game log, not every reconnect attempt.
  if (line === lastStatus) return;
  lastStatus = line;
  if (s.state !== 'connected') log.append({ type: 'RUN_ERROR', message: line, code: 'harness_disconnected' });
};

harness.start({
  event: (e) => {
    publish(translator.event(e));
    if (e.type === 'steps') apply(orders.steps(e.unit, e.steps));
    // After (re)connecting: an order the agent isn't on, with nothing left to arrive, would wait forever.
    if (e.type === 'pending') {
      setTimeout(() => {
        for (const u of units()) if (harness.idle(u) && orders.active(u) && !orders.active(u)!.decision) apply(orders.undelivered(u));
      }, 10_000);
    }
    // A subscription whose session couldn't be renewed, or a key that stopped working: the player signs in again.
    if (e.type === 'turn_end' && e.error && /\b401\b|unauthori[sz]ed|invalid[ _-]?(api[ _-]?)?(key|token)|expired|authentication/i.test(e.error)) {
      publish([gameEvent('game:notice', { message: tr('El proveedor del modelo no acepta la sesión o la clave: en el ordenador, vuelve a iniciarla con ./start.sh --provider') })]);
    }
    if (e.type === 'turn_end') {
      applyLater(orders.turnEnded({ unit: e.unit, state: e.state, ...(e.text !== undefined ? { text: e.text } : {}), ...(e.error ? { error: e.error } : {}) }));
    }
  },
  status: onStatus,
});

// The GitHub port: the world's main copied to GitHub, by the bridge (the token never reaches the agent).
const seal = sealKey(join(dataDir, 'seal.json'));
if (repoDir && repo) {
  const lastRemote = log.since().filter((e) => isGameEvent(e) && e.name === 'game:remote').at(-1) as { value: Remote } | undefined;
  let lastRemoteJson = JSON.stringify(lastRemote?.value ?? null);
  githubWeb = lastRemote?.value.url;
  github = githubPort({
    file: join(worldData, 'github.json'),
    gitDir: repoDir,
    head: () => repo.head(),
    publish: (r) => {
      githubWeb = r.state === 'closed' ? undefined : r.url;
      const j = JSON.stringify(r);
      if (j === lastRemoteJson) return;
      lastRemoteJson = j;
      const notice = r.state === 'failed' ? tr('GitHub: no se pudo copiar main: {error}', { error: r.error ?? 'error' }) : r.state === 'closed' ? tr('El puerto de GitHub, cerrado: ya no se copia nada.') : undefined;
      publish([gameEvent('game:remote', r), ...(notice ? [gameEvent('game:notice', { message: notice })] : [])]);
    },
  });
}

// The project's rules (AGENTS.md, the player's). A brand-new world starts with the game's defaults.
const rulesLock = { p: Promise.resolve() as Promise<unknown> };
const saveRules = (text: string, message: string) => {
  const p = rulesLock.p.then(() => commitRules(repoDir!, text, message));
  rulesLock.p = p.catch(() => {});
  return p;
};
if (repoDir) {
  void ensureRepo(repoDir).then(() => readRulesFile(repoDir)).then((f) => {
    if (!f.main) return saveRules(withRules('', DEFAULT_RULES, bridgeLang()), tr('Normas del proyecto, las de partida'));
    return undefined;
  }).catch((e: unknown) => console.error('[bridge] normas de partida', e));
}

// The port: the product's preview, rebuilt on every new commit (see packages/preview).
const lastPort = log.since().filter((e) => isGameEvent(e) && e.name === 'game:port').at(-1) as { value: Port } | undefined;
const preview = env['PAC_PREVIEW_URL']
  ? watchPort(env['PAC_PREVIEW_URL'], (p) => {
      // The preview serves whichever world is current: until the player opens the port here, what it says isn't this world's.
      if (!portOwned) return;
      const was = lastPortState;
      lastPortState = p;
      const short = p.sha ? ` (${p.sha.slice(0, 7)})` : '';
      const notice =
        p.state === 'ready' ? tr('El puerto: versión nueva lista{sha}', { sha: short })
        : p.state === 'failed' ? tr('El puerto: la versión{sha} no arranca: {error}', { sha: short, error: p.error ?? 'error' })
        : p.state === 'unsupported' && was?.state !== 'unsupported' ? tr('El puerto no sabe qué enseñar: {error}', { error: p.error ?? '' })
        : p.state === 'closed' ? tr('El puerto, cerrado')
        : undefined;
      publish([gameEvent('game:port', p), ...(notice ? [gameEvent('game:notice', { message: notice })] : [])]);
      // A building whose version doesn't run isn't really standing: its agent can fix it.
      if (p.state === 'failed' && p.sha) apply(orders.portFailed(p.sha, p.error ?? 'error', p.log));
    }, lastPort ? { last: lastPort.value } : {})
  : undefined;
let lastPortState: Port | undefined = lastPort?.value;
/** Whether this world has a port: it was opened here at some point, or the player opens it now. */
let portOwned = log.since().some((e) => isGameEvent(e) && e.name === 'game:port' && (e.value as Port).state !== 'closed');
// Each world has its own port: open only if this world left it open (the
// preview container serves whichever world is current, and remembers nothing per world).
if (preview) {
  const open = !!lastPort && lastPort.value.state !== 'closed';
  (open ? preview.open() : preview.close()).catch(() => {
    // The preview isn't up yet: it starts closed unless told, and the player can open it.
  });
}

// OpenCode's provider catalog takes a second or two: kept, and renewed in the background once old.
let kept: { at: number; p: ReturnType<NonNullable<typeof harness.providers>> } | undefined;
const catalog = () => {
  if (!harness.providers) return Promise.resolve([]);
  const fresh = () => {
    const p = harness.providers!();
    p.then(() => { kept = { at: Date.now(), p }; }, () => { if (kept?.p === p) kept = undefined; });
    return p;
  };
  if (!kept) { const p = fresh(); kept = { at: Date.now(), p }; return p; }
  if (Date.now() - kept.at > 5 * 60_000) { const old = kept.p; kept.at = Date.now(); void fresh().catch(() => {}); return old; }
  return kept.p;
};

const server = createBridgeServer({
  log,
  tuningFile: join(dataDir, 'buildings.json'),
  token,
  hosts,
  ...(preview ? { port: {
    open: () => { portOwned = true; return preview.open(); },
    close: preview.close,
    ...(env['PAC_PREVIEW_PUBLIC_URL'] ? { publicUrl: env['PAC_PREVIEW_PUBLIC_URL'] } : { publicPort: Number(env['PAC_PREVIEW_PORT'] ?? 8081) }),
  } } : {}),
  ...(env['PAC_STATIC_DIR'] ? { staticDir: resolve(env['PAC_STATIC_DIR']) } : {}),
  onResume: (input) => {
    const { calls, events, local } = translator.resume(input);
    publish(events);
    for (const c of calls) call(c);
    for (const a of local) applyLater(orders.answer(a));
  },
  ...(repoDir ? { rules: {
    get: async () => {
      const f = await readRulesFile(repoDir).catch(() => ({ text: undefined }));
      const kept = f.text === undefined ? undefined : parseRules(f.text);
      return { text: f.text ?? '', rules: kept ?? DEFAULT_RULES, form: f.text === undefined || !!kept };
    },
    save: async (b) => {
      try {
        const now = (await readRulesFile(repoDir)).text ?? '';
        const text = 'text' in b ? b.text : withRules(now, b.rules, bridgeLang());
        const done = await saveRules(text, tr('Normas del proyecto, cambiadas desde el juego'));
        if (done) publish([gameEvent('game:notice', { message: tr('Normas guardadas: los drones las siguen desde su próximo encargo.') })]);
        return undefined;
      } catch (e) {
        console.error('[bridge] normas', e);
        return tr('No se pudieron guardar las normas.');
      }
    },
  } } : {}),
  ...(github ? { github: { open: github.open, close: github.close, seal } } : {}),
  ...(harness.providers ? { settings: {
    get: () => ({ ...(settings.model ?? env['PAC_MODEL'] ? { model: settings.model ?? env['PAC_MODEL']! } : {}), lang: settings.lang ?? 'es', drones: drones() }),
    providers: () => catalog(),
    set: (s) => {
      settings = { ...settings, ...s };
      saveSettings(settingsFile, settings);
      setBridgeLang(settings.lang ?? 'es');
      tellDrones();
      // More drones now: queued orders may go.
      apply(orders.drain());
    },
  } } : {}),
  worlds: {
    current: world,
    list: () => worlds.worlds,
    create: (name) => {
      const w = addWorld(worlds, name);
      enterWorld(w.id);
      return w;
    },
    enter: (id) => {
      if (!WORLD_ID.test(id) || !worlds.worlds.some((w) => w.id === id)) return false;
      enterWorld(id);
      return true;
    },
  },
  onOrder: (text, moduleId) => {
    if (!connected) return { ok: false, status: 503, message: tr('Sin conexión con {harness}.', { harness: harness.name }) };
    const r = orders.order(text, moduleId);
    if ('unknown' in r) return { ok: false, status: 404, message: tr('Esa obra no la construyó un agente: no se puede mejorar desde aquí.') };
    apply(r);
    return { ok: true };
  },
});

// HOST: listen on one address only (in the sandbox, the control network's, so agents can't reach the API).
const host = env['HOST'] || undefined;
server.listen(port, host, () => {
  console.log(`[bridge] escuchando en ${host ?? '*'}:${port}; agente: ${unit}; repo: ${repo?.url ?? '(ninguno)'}; datos en ${dataDir}`);
  const pub = (env['PAC_PUBLIC_URL'] ?? 'http://localhost:8080/').replace(/\/?$/, '/');
  console.log(`[bridge] para emparejar un dispositivo, ábrelo con: ${pub}#pair=${token}&k=${seal.publicKey}`);
});

/**
 * Moves to another world: saved, the agent's container told (it restarts its
 * agent there), and this bridge exits for Docker to start it again in it.
 * The wait gives the agent time to leave the old world first.
 */
function enterWorld(id: string): void {
  worlds.current = id;
  saveWorlds(dataDir, worlds, ctlDir);
  console.log(`[bridge] cambio de mundo: ${id}; reiniciando`);
  setTimeout(shutdown, 3_000);
}

const shutdown = () => {
  harness.stop();
  preview?.stop();
  github?.stop();
  server.close();
  setTimeout(() => process.exit(0), 500).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
