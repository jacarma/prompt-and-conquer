import { join, resolve } from 'node:path';
import { EventLog } from './log.ts';
import { connectGateway } from './gateway.ts';
import type { GatewayStatus } from './gateway.ts';
import { loadOrCreateIdentity } from './identity.ts';
import { createBridgeServer } from './server.ts';
import { Translator, closeStaleRuns } from './translate.ts';

/**
 * pac-bridge: OpenClaw Gateway → AG-UI events for the game, and the game's
 * answers → Gateway. Configuration from the environment (see README.md).
 */
const env = process.env;

const dataDir = resolve(env['PAC_DATA_DIR'] ?? './data');
const port = Number(env['PORT'] ?? 8080);
const sessions = (env['PAC_SESSIONS'] ?? 'agent:main:main').split(',').map((s) => s.trim()).filter(Boolean);

const log = new EventLog(join(dataDir, 'events.jsonl'));
for (const e of closeStaleRuns(log.since(), String(Date.now()))) log.append(e);

const translator = new Translator();
const publish = (events: ReturnType<Translator['event']>) => { for (const e of events) log.append(e); };

let lastStatus = '';
const onStatus = (s: GatewayStatus) => {
  const line =
    s.state === 'connected' ? 'Conectado con OpenClaw'
    : s.state === 'pairing' ? 'Falta emparejar el bridge con OpenClaw (openclaw devices approve)'
    : 'Sin conexión con OpenClaw';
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
  onEvent: (name, payload) => publish(translator.event(name, payload)),
  onReplay: (replay) => publish(translator.replay(replay)),
  onQuestions: (list) => publish(translator.questions(list)),
  onStatus,
});

const server = createBridgeServer({
  log,
  ...(env['PAC_STATIC_DIR'] ? { staticDir: resolve(env['PAC_STATIC_DIR']) } : {}),
  onResume: (input) => {
    const { calls, events } = translator.resume(input);
    publish(events);
    for (const call of calls) {
      gateway.call(call).catch((e: unknown) => {
        // The approval's terminal event (or the next replay) will settle the map.
        log.append({ type: 'RUN_ERROR', message: `OpenClaw no aceptó la respuesta: ${e instanceof Error ? e.message : String(e)}` });
      });
    }
  },
});

server.listen(port, () => console.log(`[bridge] escuchando en :${port}; sesiones: ${sessions.join(', ')}; datos en ${dataDir}`));

const shutdown = () => {
  gateway.stop();
  server.close();
  setTimeout(() => process.exit(0), 500).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
