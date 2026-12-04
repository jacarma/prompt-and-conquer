/**
 * Sends an order to an OpenClaw session as the bridge's own device.
 *
 * OpenClaw shows a run's command approvals only to the device that started
 * it (or to its reviewers). A task started with `openclaw agent` is the CLI's,
 * and its approvals are denied at once for lack of a route. Started from
 * here, they reach the bridge and the map.
 *
 *   docker compose exec bridge node --experimental-strip-types --no-warnings \
 *     packages/bridge/scripts/send.ts agent:main:main "Haz esto y aquello"
 */
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { connectGateway } from '../src/gateway.ts';
import { loadOrCreateIdentity } from '../src/identity.ts';

const [sessionKey, ...words] = process.argv.slice(2);
const message = words.join(' ').trim();
if (!sessionKey || !message) {
  console.error('Uso: send.ts <sessionKey> <mensaje>');
  process.exit(2);
}

const env = process.env;
const dataDir = resolve(env['PAC_DATA_DIR'] ?? './data');
const timer = setTimeout(() => {
  console.error('Sin respuesta de OpenClaw en 30 s');
  process.exit(1);
}, 30_000);

const gateway = connectGateway({
  url: env['OPENCLAW_GATEWAY_URL'] ?? 'ws://openclaw-gateway:18789',
  ...(env['OPENCLAW_GATEWAY_TOKEN'] ? { token: env['OPENCLAW_GATEWAY_TOKEN'] } : {}),
  identity: loadOrCreateIdentity(join(dataDir, 'device.json')),
  tokenFile: join(dataDir, 'device-token.json'),
  sessions: [],
  onEvent: () => {},
  onReplay: () => {},
  onQuestions: () => {},
  log: () => {},
  onStatus: (s) => {
    if (s.state === 'pairing') {
      console.error('El bridge no está emparejado (openclaw devices approve)');
      process.exit(1);
    }
    if (s.state !== 'connected') return;
    gateway
      .call({ method: 'chat.send', params: { sessionKey, message, idempotencyKey: randomUUID() } })
      .then(() => {
        console.log(`Enviado a ${sessionKey}`);
        clearTimeout(timer);
        gateway.stop();
      })
      .catch((e: unknown) => {
        console.error(`OpenClaw no aceptó el mensaje: ${e instanceof Error ? e.message : String(e)}`);
        process.exit(1);
      });
  },
});
