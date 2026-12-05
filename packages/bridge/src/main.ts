import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EventLog } from './log.ts';
import { connectGateway } from './gateway.ts';
import type { GatewayStatus } from './gateway.ts';
import { loadOrCreateIdentity } from './identity.ts';
import { createBridgeServer } from './server.ts';
import { Translator, closeStaleRuns } from './translate.ts';
import type { GatewayCall } from './translate.ts';
import { Orders, PLAN_TOOLS, readSteps } from './orders.ts';
import type { Change, Repo, Step } from './orders.ts';
import { classifierArchitect, keywordArchitect } from './architect.ts';
import { readAgent, readChat, readToolData } from './openclaw.ts';

/**
 * pac-bridge: OpenClaw Gateway → AG-UI events for the game, and the game's
 * answers → Gateway. Configuration from the environment (see README.md).
 */
const env = process.env;

const dataDir = resolve(env['PAC_DATA_DIR'] ?? './data');
const port = Number(env['PORT'] ?? 8080);
const sessions = (env['PAC_SESSIONS'] ?? 'agent:main:main').split(',').map((s) => s.trim()).filter(Boolean);

const log = new EventLog(join(dataDir, 'events.jsonl'));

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

// The project repo in Forgejo: where orders get built, and how we know they were.
const repoPath = env['PAC_REPO'];
const forgejo = (env['FORGEJO_URL'] ?? 'http://forgejo:3000').replace(/\/$/, '');
// Where people open Forgejo (its ROOT_URL), for links in the reports.
const forgejoWeb = (env['FORGEJO_PUBLIC_URL'] ?? 'http://localhost:3000').replace(/\/$/, '');
type Commit = { sha: string; commit: { message: string }; stats?: { total?: number } };
const commits = async (limit: number, stat = false): Promise<Commit[]> => {
  try {
    const headers: Record<string, string> = env['FORGEJO_TOKEN'] ? { authorization: `token ${env['FORGEJO_TOKEN']}` } : {};
    const r = await fetch(`${forgejo}/api/v1/repos/${repoPath}/commits?sha=main&limit=${limit}&stat=${stat}&files=false&verification=false`, { headers });
    return r.ok ? ((await r.json()) as Commit[]) : [];
  } catch {
    return [];
  }
};
const repo: Repo | undefined = repoPath
  ? {
      url: `${forgejo}/${repoPath}.git`,
      head: async () => (await commits(1))[0]?.sha,
      async changes(since) {
        const out: Change[] = [];
        for (const c of await commits(50, true)) {
          if (c.sha === since) break;
          out.push({ id: c.sha.slice(0, 7), message: c.commit.message.split('\n')[0]!.slice(0, 120), ...(typeof c.stats?.total === 'number' ? { lines: c.stats.total } : {}) });
        }
        return out;
      },
      webUrl: (base, head) => (base ? `${forgejoWeb}/${repoPath}/compare/${base}...${head}` : `${forgejoWeb}/${repoPath}/commit/${head}`),
    }
  : undefined;
// How buildings look: a classifier (PAC_ARCHITECT_URL + _MODEL, _KEY if it needs one) or keywords.
const architect = env['PAC_ARCHITECT_URL'] && env['PAC_ARCHITECT_MODEL']
  ? classifierArchitect({ url: env['PAC_ARCHITECT_URL'], model: env['PAC_ARCHITECT_MODEL'], ...(env['PAC_ARCHITECT_KEY'] ? { key: env['PAC_ARCHITECT_KEY'] } : {}) })
  : keywordArchitect;
console.log(`[bridge] arquitecto: ${architect.name}`);
const orders = new Orders({ translator, architect, file: join(dataDir, 'orders.json'), ...(repo ? { repo } : {}) });
publish(orders.reopen());
void orders.backfill().then(publish);

let call: (c: GatewayCall) => void = () => {};
const apply = (step: Step) => {
  publish(step.events);
  for (const c of step.calls) call(c);
};
const applyLater = (p: Promise<Step>) => p.then(apply, (e: unknown) => log.append({ type: 'RUN_ERROR', message: `Error con el encargo: ${e instanceof Error ? e.message : String(e)}` }));

let lastStatus = '';
let connected = false;
const onStatus = (s: GatewayStatus) => {
  const line =
    s.state === 'connected' ? 'Conectado con OpenClaw'
    : s.state === 'pairing' ? 'Falta emparejar el bridge con OpenClaw (openclaw devices approve)'
    : 'Sin conexión con OpenClaw';
  connected = s.state === 'connected';
  console.log(`[bridge] ${line}${s.state === 'disconnected' ? ` (${s.reason})` : ''}`);
  // Only transitions reach the game log, not every reconnect attempt.
  if (line === lastStatus) return;
  lastStatus = line;
  if (s.state !== 'connected') log.append({ type: 'RUN_ERROR', message: line, code: `gateway_${s.state}` });
};

const gateway = connectGateway({
  url: env['OPENCLAW_GATEWAY_URL'] ?? 'ws://openclaw-gateway:18789',
  ...(env['OPENCLAW_GATEWAY_TOKEN'] ? { token: env['OPENCLAW_GATEWAY_TOKEN'] } : {}),
  identity: loadOrCreateIdentity(join(dataDir, 'device.json')),
  tokenFile: join(dataDir, 'device-token.json'),
  sessions,
  onEvent: (name, payload) => {
    publish(translator.event(name, payload));
    if (name === 'chat') {
      const e = readChat(payload);
      if (e) applyLater(orders.chat(e));
    } else if (name === 'agent') {
      // The agent's own step list: progress and the step it is on.
      const e = readAgent(payload);
      const tool = e?.stream === 'tool' ? readToolData(e.data) : undefined;
      const steps = tool && PLAN_TOOLS.has(tool.name.toLowerCase()) && tool.phase === 'start' ? readSteps(tool.args) : undefined;
      const key = e && (e.sessionKey ?? translator.sessionOfRun(e.runId) ?? sessions[0]);
      if (steps && key) apply(orders.steps(key, steps));
    }
  },
  onReplay: (replay) => publish(translator.replay(replay)),
  onQuestions: (list) => publish(translator.questions(list)),
  onStatus,
});

const server = createBridgeServer({
  log,
  tuningFile: join(dataDir, 'buildings.json'),
  token,
  hosts,
  ...(env['PAC_STATIC_DIR'] ? { staticDir: resolve(env['PAC_STATIC_DIR']) } : {}),
  onResume: (input) => {
    const { calls, events, local } = translator.resume(input);
    publish(events);
    for (const c of calls) call(c);
    for (const a of local) applyLater(orders.answer(a));
  },
  onOrder: (text, moduleId) => {
    if (!connected) return { ok: false, status: 503, message: 'Sin conexión con OpenClaw.' };
    const r = orders.create(sessions[0]!, text, moduleId);
    if ('busy' in r) return { ok: false, status: 409, message: `El agente ya está con «${r.busy.name}».` };
    if ('unknown' in r) return { ok: false, status: 404, message: 'Esa obra no la construyó un agente: no se puede mejorar desde aquí.' };
    apply(r);
    return { ok: true };
  },
});

call = (c) => {
  gateway.call(c).catch((e: unknown) => {
    // The approval's terminal event (or the next replay) will settle the map.
    log.append({ type: 'RUN_ERROR', message: `OpenClaw no aceptó ${c.method === 'chat.send' ? 'el mensaje' : 'la respuesta'}: ${e instanceof Error ? e.message : String(e)}` });
  });
};

// HOST: listen on one address only (in the sandbox, the control network's, so agents can't reach the API).
const host = env['HOST'] || undefined;
server.listen(port, host, () => {
  console.log(`[bridge] escuchando en ${host ?? '*'}:${port}; sesiones: ${sessions.join(', ')}; datos en ${dataDir}`);
  const pub = (env['PAC_PUBLIC_URL'] ?? 'http://localhost:8080/').replace(/\/?$/, '/');
  console.log(`[bridge] para emparejar un dispositivo, ábrelo con: ${pub}#pair=${token}`);
});

const shutdown = () => {
  gateway.stop();
  server.close();
  setTimeout(() => process.exit(0), 500).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
