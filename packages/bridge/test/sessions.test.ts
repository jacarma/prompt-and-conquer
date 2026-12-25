import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { refuseSession, tailscaleSessions } from '../src/sessions.ts';
import { createBridgeServer } from '../src/server.ts';
import { parseStatus } from '../src/tailscale.ts';
import type { TailscaleStatus } from '../src/tailscale.ts';

const HOST = 'pac.tail1a2b.ts.net';
const UP: TailscaleStatus = { state: 'on', host: HOST, https: true, owner: 'ana@example.com' };
/** What the game itself sends, through Serve. */
const GAME = { origin: `https://${HOST}`, 'x-pac-session': '1', 'sec-fetch-site': 'same-origin', 'tailscale-user-login': 'Ana@Example.com' };

test('the owner: the login of the account the machine is signed in with; a tagged machine has none', () => {
  const s = { BackendState: 'Running', Self: { DNSName: `${HOST}.`, UserID: 42 }, CertDomains: [HOST], User: { 42: { LoginName: 'Ana@Example.com' } } };
  assert.deepEqual(parseStatus(s), { state: 'on', host: HOST, https: true, owner: 'ana@example.com' });
  assert.deepEqual(parseStatus({ ...s, Self: { ...s.Self, Tags: ['tag:server'] } }), { state: 'on', host: HOST, https: true });
});

test('a session only for the game itself, on the owner\'s device, through Serve', () => {
  assert.equal(refuseSession(GAME, UP), undefined);
  assert.equal(refuseSession({ ...GAME, 'sec-fetch-site': undefined }, UP), undefined, 'older browsers send no Sec-Fetch-Site');
  // The preview (agent code) on :8443, or any other site, through the same phone.
  assert.equal(refuseSession({ ...GAME, origin: `https://${HOST}:8443`, 'sec-fetch-site': 'same-site' }, UP)?.status, 403);
  assert.equal(refuseSession({ ...GAME, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, UP)?.status, 403);
  assert.equal(refuseSession({ ...GAME, 'x-pac-session': undefined }, UP)?.status, 403);
  // Not through Serve (no identity), or someone else's device on the tailnet.
  assert.equal(refuseSession({ ...GAME, 'tailscale-user-login': undefined }, UP)?.status, 403);
  assert.equal(refuseSession({ ...GAME, 'tailscale-user-login': 'bob@example.com' }, UP)?.status, 403);
  // Tailscale not up, without HTTPS, or tagged (no owner).
  assert.equal(refuseSession(GAME, { state: 'signin' })?.status, 503);
  assert.equal(refuseSession(GAME, { ...UP, https: false })?.status, 503);
  assert.equal(refuseSession(GAME, { state: 'on', host: HOST, https: true })?.status, 503);
});

test('sessions run out', async () => {
  let now = 1_000;
  const s = tailscaleSessions(async () => UP, { ttlMs: 100, now: () => now });
  const r = await s.open(GAME);
  assert.ok('token' in r);
  assert.match(r.token, /^ts_[\w-]{43}$/);
  assert.equal(r.login, 'ana@example.com');
  assert.ok(s.valid(r.token));
  assert.ok(!s.valid('ts_' + 'x'.repeat(43)));
  now += 100;
  assert.ok(!s.valid(r.token));
  assert.equal(s.count(), 0);
});

test('through the server: a session token opens the API like the pairing token; refused, it doesn\'t', async () => {
  const sessions = { ...tailscaleSessions(async () => UP), sealKey: 'K'.repeat(43) };
  const server = createBridgeServer({ token: 'pairing', hosts: [HOST], sessions, settings: { get: () => ({ lang: 'en' }), providers: async () => [], set: () => {} } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as AddressInfo).port;
  const call = (method: string, path: string, headers: Record<string, string | undefined>, body?: string) => new Promise<{ status: number; body: string }>((ok, ko) => {
    const h = Object.fromEntries(Object.entries({ host: HOST, ...headers }).filter(([, v]) => v !== undefined)) as Record<string, string>;
    const req = request({ host: '127.0.0.1', port, method, path, headers: h }, (r) => {
      let b = '';
      r.on('data', (c: Buffer) => { b += c; });
      r.on('end', () => ok({ status: r.statusCode!, body: b }));
    });
    req.on('error', ko);
    req.end(body);
  });
  try {
    const json = { 'content-type': 'application/json' };
    const refused = await call('POST', '/session', { ...json, ...GAME, 'tailscale-user-login': 'bob@example.com' }, '{}');
    assert.equal(refused.status, 403);
    const opened = await call('POST', '/session', { ...json, ...GAME }, '{}');
    assert.equal(opened.status, 200);
    const s = JSON.parse(opened.body) as { token: string; k: string; login: string };
    assert.equal(s.k, 'K'.repeat(43));
    assert.equal((await call('GET', '/settings', { authorization: `Bearer ${s.token}` })).status, 200);
    assert.equal((await call('GET', '/settings', {})).status, 401);
    assert.equal((await call('GET', '/settings', { authorization: `Bearer ts_${'x'.repeat(43)}` })).status, 401);
    assert.equal((await call('GET', '/settings', { authorization: 'Bearer pairing' })).status, 200);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
