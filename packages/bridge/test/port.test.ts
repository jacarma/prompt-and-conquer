import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { EventLog } from '../src/log.ts';
import { createBridgeServer } from '../src/server.ts';
import { isPass, pass, readPort, redeem, ticket } from '../src/port.ts';

test('a ticket lets in once, for a minute, only where it says', () => {
  const t = ticket('s', '/contador/', 1000);
  assert.equal(redeem('otro', t, 1000), undefined, 'signed with the pairing token');
  assert.equal(redeem('s', `${t}x`, 1000), undefined, 'tampered');
  assert.equal(redeem('s', t, 61_001), undefined, 'expired');
  assert.equal(redeem('s', t, 2000), '/contador/');
  assert.equal(redeem('s', t, 3000), undefined, 'used');
  assert.equal(redeem('s', ticket('s', '//evil.example', 1000), 2000), '/', 'no bouncing elsewhere');
  assert.equal(isPass('s', pass('s')), true);
  assert.equal(isPass('s', pass('otro')), false);
  assert.equal(isPass('s', undefined), false);
});

test('the supervisor\'s status, as the game knows the port', () => {
  assert.deepEqual(readPort({ state: 'off', log: [] }), { state: 'closed' });
  assert.deepEqual(readPort({ state: 'ready', sha: 'abc', kind: 'static', log: ['x'] }), { state: 'ready', sha: 'abc', kind: 'static' });
  assert.deepEqual(readPort({ state: 'failed', sha: 'abc', error: 'no arranca', log: ['a', 'b'] }), { state: 'failed', sha: 'abc', error: 'no arranca', log: ['a', 'b'] });
  assert.equal(readPort(null), undefined);
});

test('the port\'s door: paired devices get a ticket, the ticket a cookie, the cookie in', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-port-'));
  let opened = 0, closed = 0;
  const server = createBridgeServer({ log: new EventLog(join(dir, 'e.jsonl')), onResume: () => {}, token: 'secreto', port: { open: async () => { opened++; }, close: async () => { closed++; }, publicPort: 8081 } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const auth = { authorization: 'Bearer secreto', 'content-type': 'application/json' };
  try {
    assert.deepEqual(await (await fetch(`${base}/backend.json`)).json(), { backend: 'bridge', pairing: true, port: { port: 8081 } });
    assert.equal((await fetch(`${base}/port/open`, { method: 'POST' })).status, 401);
    assert.equal((await fetch(`${base}/port/open`, { method: 'POST', headers: auth })).status, 202);
    assert.equal(opened, 1);
    assert.equal((await fetch(`${base}/port/close`, { method: 'POST' })).status, 401);
    assert.equal((await fetch(`${base}/port/close`, { method: 'POST', headers: auth })).status, 202);
    assert.equal(closed, 1);
    assert.equal((await fetch(`${base}/port/ticket`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status, 401);
    const { path } = (await (await fetch(`${base}/port/ticket`, { method: 'POST', headers: auth, body: JSON.stringify({ path: '/contador/' }) })).json()) as { path: string };
    assert.match(path, /^\/__pac\/enter\?t=/);
    // Caddy rewrites /__pac/enter to /preview/enter, keeping the query.
    const enter = await fetch(`${base}/preview/enter${path.slice(path.indexOf('?'))}`, { redirect: 'manual' });
    assert.equal(enter.status, 302);
    assert.equal(enter.headers.get('location'), '/contador/');
    const cookie = enter.headers.get('set-cookie')!;
    assert.match(cookie, /^pac_port=[\w-]+; Path=\/; HttpOnly; SameSite=Lax/);
    const again = await fetch(`${base}/preview/enter${path.slice(path.indexOf('?'))}`, { redirect: 'manual' });
    assert.equal(again.status, 403, 'a ticket is used once');
    assert.equal((await fetch(`${base}/preview/check`)).status, 401);
    assert.equal((await fetch(`${base}/preview/check`, { headers: { cookie: 'pac_port=nope' } })).status, 401);
    assert.equal((await fetch(`${base}/preview/check`, { headers: { cookie: `otra=1; ${cookie.split(';')[0]}` } })).status, 204);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('the arch\'s pieces come through, checked and clipped', () => {
  const arch = [
    { name: 'biome', state: 'ok', ms: 2100.4 },
    { name: 'tests', state: 'failed', ms: 900 },
    { name: 'x'.repeat(40), state: 'skipped' },
    { name: 'bad', state: 'exploded' },
    'nonsense',
  ];
  assert.deepEqual(readPort({ state: 'failed', sha: 'abc', error: 'e', log: [], arch })?.arch, [
    { name: 'biome', state: 'ok', ms: 2100 },
    { name: 'tests', state: 'failed', ms: 900 },
    { name: 'x'.repeat(24), state: 'skipped' },
  ]);
  assert.equal(readPort({ state: 'ready', arch: [] })?.arch, undefined);
});
