import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { parseStatus, readTailscale, watchTailscale } from '../src/tailscale.ts';
import { createBridgeServer } from '../src/server.ts';
import type { TailscaleStatus } from '../src/tailscale.ts';

test('waiting for sign-in: only a login.tailscale.com link passes', () => {
  assert.deepEqual(parseStatus({ BackendState: 'NeedsLogin', AuthURL: 'https://login.tailscale.com/a/abc123' }), { state: 'signin', signinUrl: 'https://login.tailscale.com/a/abc123' });
  assert.deepEqual(parseStatus({ BackendState: 'NeedsLogin', AuthURL: '' }), { state: 'signin' });
  assert.deepEqual(parseStatus({ BackendState: 'NeedsLogin', AuthURL: 'https://evil.example/a/x' }), { state: 'signin' });
  assert.deepEqual(parseStatus({ BackendState: 'NeedsLogin', AuthURL: 'javascript:alert(1)' }), { state: 'signin' });
});

test('up: its name, without the final dot, and whether it has certificates', () => {
  assert.deepEqual(parseStatus({ BackendState: 'Running', Self: { DNSName: 'pac.tail1a2b.ts.net.' }, CertDomains: ['pac.tail1a2b.ts.net'] }), { state: 'on', host: 'pac.tail1a2b.ts.net', https: true });
  assert.deepEqual(parseStatus({ BackendState: 'Running', Self: { DNSName: 'pac.tail1a2b.ts.net.' }, CertDomains: null }), { state: 'on', host: 'pac.tail1a2b.ts.net', https: false });
  assert.deepEqual(parseStatus({ BackendState: 'Running', Self: { DNSName: '' } }), { state: 'starting' });
  assert.deepEqual(parseStatus({ BackendState: 'Running', Self: { DNSName: 'bad name/' } }), { state: 'starting' });
});

test('anything else: starting or off', () => {
  assert.deepEqual(parseStatus({ BackendState: 'Starting' }), { state: 'starting' });
  assert.deepEqual(parseStatus({ BackendState: 'Stopped' }), { state: 'off' });
  assert.deepEqual(parseStatus(null), { state: 'off' });
});

/** A fake tailscaled on a Unix socket. */
async function fakeDaemon(body: () => unknown) {
  const sock = join(mkdtempSync(join(tmpdir(), 'pac-ts-')), 'tailscaled.sock');
  const server = createServer((req, res) => {
    if (req.url !== '/localapi/v0/status') return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body()));
  });
  await new Promise<void>((r) => server.listen(sock, () => r()));
  return { sock, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test('reads the status through the socket; no socket is off', async () => {
  const d = await fakeDaemon(() => ({ BackendState: 'NeedsLogin', AuthURL: 'https://login.tailscale.com/a/x1' }));
  assert.deepEqual(await readTailscale(d.sock), { state: 'signin', signinUrl: 'https://login.tailscale.com/a/x1' });
  await d.close();
  assert.deepEqual(await readTailscale(d.sock), { state: 'off' });
});

test('once up, its name is allowed, the card gets the status, and the port its HTTPS port', async () => {
  let up = false;
  const d = await fakeDaemon(() => (up
    ? { BackendState: 'Running', Self: { DNSName: 'pac.tail1a2b.ts.net.' }, CertDomains: ['pac.tail1a2b.ts.net'] }
    : { BackendState: 'NeedsLogin', AuthURL: 'https://login.tailscale.com/a/x1' }));
  const hosts: string[] = [];
  const ts = watchTailscale(d.sock, hosts);
  const server = createBridgeServer({ token: 't0k', hosts, tailscale: ts, previewAt: { publicPort: 8081 } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (path: string) => fetch(base + path, { headers: { authorization: 'Bearer t0k' } });
  // fetch won't let us set Host; a raw request will.
  const asTs = (path: string) => new Promise<{ status: number; body: string }>((ok, ko) => {
    const u = new URL(base);
    request({ host: u.hostname, port: u.port, path, headers: { host: 'pac.tail1a2b.ts.net' } }, (r) => {
      let body = '';
      r.on('data', (c: Buffer) => { body += c; });
      r.on('end', () => ok({ status: r.statusCode!, body }));
    }).on('error', ko).end();
  });
  try {
    assert.equal((await fetch(`${base}/tailscale`)).status, 401);
    let s = (await (await get('/tailscale')).json()) as TailscaleStatus & { dnsAdmin: string };
    assert.equal(s.state, 'signin');
    assert.equal((await asTs('/backend.json')).status, 421);
    up = true;
    s = (await (await get('/tailscale')).json()) as TailscaleStatus & { dnsAdmin: string };
    assert.deepEqual(s, { state: 'on', host: 'pac.tail1a2b.ts.net', https: true, dnsAdmin: 'https://login.tailscale.com/admin/dns' });
    const b = await asTs('/backend.json');
    assert.equal(b.status, 200);
    assert.deepEqual((JSON.parse(b.body) as { port: unknown }).port, { port: 8081, httpsPort: 8443 });
  } finally {
    ts.stop();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await d.close();
  }
});
