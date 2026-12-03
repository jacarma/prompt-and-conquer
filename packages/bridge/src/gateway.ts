import { GatewayClient, isGatewayProtocolResponseError } from '@openclaw/gateway-client';
import { PROTOCOL_VERSION } from '@openclaw/gateway-protocol/version';
import type { GatewayCall } from './translate.ts';
import type { DeviceIdentity } from './identity.ts';
import { publicKeyRawBase64Url, signPayload, tokenStore } from './identity.ts';

export interface GatewayOptions {
  url: string;
  /** The Gateway's shared token (gateway.auth.token). */
  token?: string;
  identity: DeviceIdentity;
  /** JSON file for the device token issued after pairing. */
  tokenFile: string;
  /** OpenClaw session keys to follow, e.g. `agent:main:main`. */
  sessions: string[];
  onEvent: (name: string, payload: unknown) => void;
  /** The `approvalReplay` of each (re)subscription. */
  onReplay: (replay: unknown) => void;
  /** The `question.list` result after each (re)connection. */
  onQuestions: (list: unknown) => void;
  onStatus: (status: GatewayStatus) => void;
  log?: (line: string) => void;
  /** How long to wait before trying again when the client gives up (pairing, auth). */
  retryPausedMs?: number;
}

export type GatewayStatus =
  | { state: 'connected' }
  | { state: 'disconnected'; reason: string }
  /** First connection of this device: someone must run `openclaw devices approve <requestId>`. */
  | { state: 'pairing'; requestId?: string };

const ROLE = 'operator';
// read: events; write: chat.send; approvals: approval.resolve; questions: question.list/resolve (ask_user).
const SCOPES = ['operator.read', 'operator.write', 'operator.approvals', 'operator.questions'];

/**
 * The Gateway connection, through OpenClaw's reference client: it owns the
 * challenge handshake, the device signature, reconnects and the tick watch.
 * This adds what is ours: the device key and token storage, the sessions to
 * follow, and the pairing message.
 */
export function connectGateway(opts: GatewayOptions) {
  const log = opts.log ?? ((l: string) => console.log(`[gateway] ${l}`));
  const tokens = tokenStore(opts.tokenFile);
  let client: GatewayClient | undefined;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const retryPausedMs = opts.retryPausedMs ?? 30_000;

  const subscribe = async (c: GatewayClient) => {
    try {
      opts.onQuestions(await c.request('question.list', {}));
    } catch (e) {
      log(`no se pudieron leer las preguntas pendientes: ${describe(e)}`);
    }
    for (const key of opts.sessions) {
      try {
        const ack = await c.request<{ approvalReplay?: unknown }>('sessions.messages.subscribe', {
          key,
          includeApprovals: true,
          subscriptionId: 'pac-bridge',
        });
        if (ack.approvalReplay !== undefined) opts.onReplay(ack.approvalReplay);
        log(`siguiendo la sesión ${key}`);
      } catch (e) {
        log(`no se pudo seguir la sesión ${key}: ${describe(e)}`);
      }
    }
  };

  const start = () => {
    const c = new GatewayClient({
      url: opts.url,
      ...(opts.token ? { token: opts.token } : {}),
      minProtocol: PROTOCOL_VERSION,
      maxProtocol: PROTOCOL_VERSION,
      clientName: 'gateway-client',
      clientDisplayName: 'Prompt & Conquer',
      clientVersion: '0.1.0',
      platform: process.platform,
      mode: 'backend',
      role: ROLE,
      scopes: SCOPES,
      caps: ['tool-events', 'approvals'],
      deviceIdentity: opts.identity,
      hostDeps: {
        signDevicePayload: signPayload,
        publicKeyRawBase64UrlFromPem: publicKeyRawBase64Url,
        loadDeviceAuthToken: ({ deviceId, role }) => tokens.load(deviceId, role),
        storeDeviceAuthToken: ({ deviceId, role, token, scopes, expectedToken }) => tokens.store(deviceId, role, token, scopes, expectedToken),
        clearDeviceAuthToken: ({ deviceId, role, expectedToken }) => tokens.clear(deviceId, role, expectedToken),
        logDebug: () => {},
        logError: (m) => log(m),
      },
      onHelloOk: () => {
        opts.onStatus({ state: 'connected' });
        void subscribe(c);
      },
      onEvent: (frame) => opts.onEvent(frame.event, frame.payload),
      onConnectError: (e) => {
        const pairing = pairingRequest(e);
        if (pairing) {
          log(`dispositivo ${opts.identity.deviceId} sin emparejar. En el host de OpenClaw: openclaw devices list && openclaw devices approve ${pairing.requestId ?? '<requestId>'}`);
          opts.onStatus(pairing);
        } else {
          log(`error de conexión: ${describe(e)}`);
        }
      },
      onClose: (code, reason) => opts.onStatus({ state: 'disconnected', reason: reason || `código ${code}` }),
      onReconnectPaused: (info) => {
        // The client stops retrying on errors that need a human (pairing, auth). Try again later.
        log(`reconexión en pausa (${info.detailCode ?? info.reason}); reintento en ${retryPausedMs / 1000} s`);
        c.stop();
        if (!stopped) retry = setTimeout(start, retryPausedMs);
      },
    });
    client = c;
    c.start();
  };

  start();

  return {
    async call(call: GatewayCall): Promise<void> {
      if (!client) throw new Error('Gateway not started');
      await client.request(call.method, call.params);
    },
    stop() {
      stopped = true;
      clearTimeout(retry);
      client?.stop();
    },
  };
}

function pairingRequest(e: unknown): { state: 'pairing'; requestId?: string } | undefined {
  if (!isGatewayProtocolResponseError(e)) return undefined;
  const details = (e.details ?? {}) as Record<string, unknown>;
  if (e.gatewayCode !== 'PAIRING_REQUIRED' && details['code'] !== 'PAIRING_REQUIRED') return undefined;
  const requestId = details['requestId'];
  return typeof requestId === 'string' ? { state: 'pairing', requestId } : { state: 'pairing' };
}

const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));
