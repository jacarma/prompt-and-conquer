import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, createHash, verify } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { buildDeviceAuthPayloadV3 } from '@openclaw/gateway-client';
import { connectGateway } from '../src/gateway.ts';
import type { GatewayStatus } from '../src/gateway.ts';
import { createIdentity, deviceIdOf, publicKeyRawBase64Url, signPayload } from '../src/identity.ts';

const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

test('identity: deviceId is the SHA-256 of the raw Ed25519 key, signatures verify', () => {
  const id = createIdentity();
  const raw = Buffer.from(publicKeyRawBase64Url(id.publicKeyPem), 'base64url');
  assert.equal(raw.length, 32);
  assert.equal(id.deviceId, createHash('sha256').update(raw).digest('hex'));
  assert.equal(deviceIdOf(id.publicKeyPem), id.deviceId);
  const sig = Buffer.from(signPayload(id.privateKeyPem, 'v3|hola'), 'base64url');
  const key = createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
  assert.ok(verify(null, Buffer.from('v3|hola'), key, sig));
});

type Frame = { type: string; id?: string; method?: string; params?: Record<string, any> };

/**
 * A minimal Gateway: challenge, connect (checking the device proof the way
 * OpenClaw does), then whatever `onRequest` answers.
 */
async function fakeGateway(onConnect: (params: Record<string, any>) => { ok: true; payload: unknown } | { ok: false; error: unknown }, onRequest: (f: Frame, ws: WebSocket) => unknown) {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((r) => wss.once('listening', () => r()));
  const proofs: { ok: boolean; reason?: string }[] = [];
  const requests: Frame[] = [];
  wss.on('connection', (ws) => {
    const nonce = `n-${Math.random()}`;
    const ts = Date.now();
    ws.send(JSON.stringify({ type: 'event', event: 'connect.challenge', payload: { nonce, ts } }));
    ws.on('message', (data) => {
      const f = JSON.parse(String(data)) as Frame;
      if (f.method === 'connect') {
        const p = f.params!;
        const d = p['device'];
        const raw = Buffer.from(d.publicKey, 'base64url');
        const payload = buildDeviceAuthPayloadV3({
          deviceId: d.id, clientId: p['client'].id, clientMode: p['client'].mode, role: p['role'], scopes: p['scopes'],
          signedAtMs: d.signedAt, token: p['auth']?.token ?? p['auth']?.deviceToken ?? null, nonce: d.nonce,
          platform: p['client'].platform, deviceFamily: p['client'].deviceFamily,
        } as Parameters<typeof buildDeviceAuthPayloadV3>[0]);
        const key = createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
        const checks: [boolean, string][] = [
          [d.id === createHash('sha256').update(raw).digest('hex'), 'device-id-mismatch'],
          [d.nonce === nonce, 'nonce'],
          [d.signedAt === ts, 'signedAt'],
          [verify(null, Buffer.from(payload), key, Buffer.from(d.signature, 'base64url')), 'signature'],
        ];
        const failed = checks.find(([ok]) => !ok);
        proofs.push(failed ? { ok: false, reason: failed[1] } : { ok: true });
        const res = onConnect(p);
        ws.send(JSON.stringify({ type: 'res', id: f.id, ...res }));
        return;
      }
      requests.push(f);
      const payload = onRequest(f, ws);
      ws.send(JSON.stringify({ type: 'res', id: f.id, ok: true, payload }));
    });
  });
  const port = (wss.address() as { port: number }).port;
  return { url: `ws://127.0.0.1:${port}`, proofs, requests, wss, close: () => new Promise<void>((r) => { for (const c of wss.clients) c.terminate(); wss.close(() => r()); }) };
}

const hello = (deviceToken?: string) => ({
  type: 'hello-ok',
  protocol: 4,
  server: { version: 'test', connId: 'c1' },
  features: { methods: ['sessions.messages.subscribe', 'approval.resolve'], events: ['chat', 'agent', 'session.approval'] },
  snapshot: { presence: [], health: {}, stateVersion: { presence: 0, health: 0 }, uptimeMs: 1 },
  auth: { role: 'operator', scopes: ['operator.read', 'operator.write', 'operator.approvals', 'operator.questions'], ...(deviceToken ? { deviceToken } : {}) },
  policy: { maxPayload: 1_000_000, maxBufferedBytes: 1_000_000, tickIntervalMs: 15_000 },
});

const until = async (cond: () => boolean, ms = 5000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
};

test('connects with a signed device proof, follows sessions, relays events and answers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-bridge-'));
  const approval = { id: 'ap1', expiresAtMs: 1, status: 'pending', presentation: { kind: 'exec', commandText: 'ls', allowedDecisions: ['allow-once', 'deny'] } };
  const gw = await fakeGateway(
    () => ({ ok: true, payload: hello('dt-1') }),
    (f, ws) => {
      if (f.method === 'question.list') return { questions: [] };
      if (f.method === 'sessions.messages.subscribe') {
        setTimeout(() => ws.send(JSON.stringify({ type: 'event', event: 'chat', seq: 1, payload: { runId: 'r1', sessionKey: f.params!['key'], seq: 1, state: 'status' } })), 10);
        return { subscribed: true, key: f.params!['key'], approvalReplay: { sessionKey: f.params!['key'], updatedAtMs: 1, approvals: [approval], truncated: false } };
      }
      return { applied: true };
    },
  );
  const statuses: GatewayStatus[] = [];
  const events: string[] = [];
  const replays: unknown[] = [];
  const g = connectGateway({
    url: gw.url,
    token: 'shared',
    identity: createIdentity(),
    tokenFile: join(dir, 'token.json'),
    sessions: ['agent:main:main'],
    onEvent: (name) => events.push(name),
    onReplay: (r) => replays.push(r),
    onQuestions: () => {},
    onStatus: (s) => statuses.push(s),
    log: () => {},
  });
  try {
    await until(() => events.includes('chat'));
    assert.deepEqual(gw.proofs, [{ ok: true }], 'the Gateway accepts our device proof');
    assert.equal(statuses[0]?.state, 'connected');
    const sub = gw.requests.find((r) => r.method === 'sessions.messages.subscribe');
    assert.deepEqual(sub?.params, { key: 'agent:main:main', includeApprovals: true, subscriptionId: 'pac-bridge' });
    assert.equal((replays[0] as { approvals: unknown[] }).approvals.length, 1);
    await until(() => readFileSafe(join(dir, 'token.json')).includes('dt-1'));

    await g.call({ method: 'approval.resolve', params: { id: 'ap1', kind: 'exec', decision: 'allow-once' } });
    assert.deepEqual(gw.requests.at(-1)?.params, { id: 'ap1', kind: 'exec', decision: 'allow-once' });
  } finally {
    g.stop();
    await gw.close();
  }
});

test('an unpaired device reports the request to approve', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-bridge-'));
  const gw = await fakeGateway(
    () => ({ ok: false, error: { code: 'PAIRING_REQUIRED', message: 'pairing required', details: { code: 'PAIRING_REQUIRED', requestId: 'req-42' } } }),
    () => ({}),
  );
  const statuses: GatewayStatus[] = [];
  const g = connectGateway({
    url: gw.url,
    token: 'shared',
    identity: createIdentity(),
    tokenFile: join(dir, 'token.json'),
    sessions: [],
    onEvent: () => {},
    onReplay: () => {},
    onQuestions: () => {},
    onStatus: (s) => statuses.push(s),
    log: () => {},
    retryPausedMs: 60_000,
  });
  try {
    await until(() => statuses.some((s) => s.state === 'pairing'));
    assert.deepEqual(statuses.find((s) => s.state === 'pairing'), { state: 'pairing', requestId: 'req-42' });
  } finally {
    g.stop();
    await gw.close();
  }
});

function readFileSafe(f: string): string {
  try {
    return readFileSync(f, 'utf8');
  } catch {
    return '';
  }
}
