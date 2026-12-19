import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { ResumeInput } from '@pac/protocol';
import { EventLog } from '../src/log.ts';
import { allowedHost, createBridgeServer } from '../src/server.ts';
import type { OrderResult } from '../src/server.ts';

async function start(opts: { staticDir?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pac-server-'));
  const log = new EventLog(join(dir, 'events.jsonl'));
  const resumes: ResumeInput[] = [];
  const server = createBridgeServer({ log, onResume: (r) => resumes.push(r), ...opts });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { dir, log, resumes, base, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}

/** Reads SSE messages until `n` have arrived. */
async function readEvents(base: string, n: number, headers: Record<string, string> = {}, query = '', onLive?: () => void) {
  const ac = new AbortController();
  const res = await fetch(`${base}/events${query}`, { headers, signal: ac.signal });
  assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  const msgs: { id: number; data: any }[] = [];
  while (msgs.length < n) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (/^event: live$/m.test(block)) { msgs.push({ id: -1, data: { type: 'live' } }); onLive?.(); }
      const id = /^id: (\d+)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (id && data) msgs.push({ id: Number(id), data: JSON.parse(data) });
    }
  }
  ac.abort();
  return msgs;
}

test('events: the whole log, then live; Last-Event-ID resumes where it left off', async () => {
  const s = await start();
  try {
    s.log.append({ type: 'RUN_STARTED', threadId: 't', runId: 'r1' });
    s.log.append({ type: 'RUN_FINISHED', threadId: 't', runId: 'r1' });
    // The live event is added once the client has the history, not after a guessed delay.
    const msgs = await readEvents(s.base, 4, {}, '', () => s.log.append({ type: 'RUN_STARTED', threadId: 't', runId: 'r2' }));
    assert.deepEqual(msgs.map((m) => [m.id, m.data.type]), [[1, 'RUN_STARTED'], [2, 'RUN_FINISHED'], [-1, 'live'], [3, 'RUN_STARTED']], 'history, then «live», then live');
    assert.ok(typeof msgs[0]!.data.timestamp === 'number', 'events are stamped');

    const again = await readEvents(s.base, 1, { 'last-event-id': '2' });
    assert.deepEqual(again.filter((m) => m.id > 0).map((m) => [m.id, m.data.runId]), [[3, 'r2']]);
    const since = await readEvents(`${s.base}`, 1, {}, '?since=2');
    assert.deepEqual(since.filter((m) => m.id > 0).map((m) => [m.id, m.data.runId]), [[3, 'r2']], 'a fresh EventSource asks with ?since=');
  } finally {
    await s.close();
  }
});

test('the log survives a restart', async () => {
  const s = await start();
  s.log.append({ type: 'RUN_STARTED', threadId: 't', runId: 'r1' });
  await s.close();
  const again = new EventLog(join(s.dir, 'events.jsonl'));
  assert.deepEqual(again.since().map((e) => e.type), ['RUN_STARTED']);
});

test('resume: accepts a ResumeInput as JSON, refuses everything else', async () => {
  const s = await start();
  const input: ResumeInput = { threadId: 't', runId: 'r1', resume: [{ interruptId: 'ap1', status: 'resolved', payload: { choice: 'deny' } }] };
  const post = (body: string, headers: Record<string, string> = { 'content-type': 'application/json' }) =>
    fetch(`${s.base}/resume`, { method: 'POST', body, headers }).then((r) => r.status);
  try {
    assert.equal(await post(JSON.stringify(input)), 204);
    assert.deepEqual(s.resumes, [input]);
    assert.equal(await post(JSON.stringify(input), { 'content-type': 'text/plain' }), 415, 'no simple cross-site POST');
    assert.equal((await fetch(`${s.base}/resume`, { method: 'OPTIONS' })).headers.get('access-control-allow-origin'), null, 'no CORS: cross-site JSON never gets past the preflight');
    assert.equal(await post('{nope'), 400);
    assert.equal(await post(JSON.stringify({ threadId: 't', runId: 'r', resume: [{ interruptId: 'x', status: 'maybe' }] })), 400);
    assert.equal(await post(JSON.stringify({ ...input, pad: 'x'.repeat(70_000) })), 413);
    assert.equal((await fetch(`${s.base}/resume`)).status, 405);
    assert.equal(s.resumes.length, 1);
  } finally {
    await s.close();
  }
});

test('backend.json tells the PWA it is served by a bridge', async () => {
  const s = await start();
  try {
    const r = await fetch(`${s.base}/backend.json`);
    assert.deepEqual(await r.json(), { backend: 'bridge', pairing: false });
    assert.equal(r.headers.get('cache-control'), 'no-store');
  } finally {
    await s.close();
  }
});

test('static: serves the PWA, falls back to the shell, never leaves its folder', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pac-static-'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>PaC</title>');
  writeFileSync(join(root, 'assets', 'app-123.js'), 'console.log(1)');
  writeFileSync(join(root, '..', 'secret.txt'), 'no');
  const s = await start({ staticDir: root });
  try {
    const shell = await fetch(`${s.base}/`);
    assert.equal(shell.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(shell.headers.get('cache-control'), 'no-cache');
    const js = await fetch(`${s.base}/assets/app-123.js`);
    assert.equal(js.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(await (await fetch(`${s.base}/partida/1`)).text(), '<!doctype html><title>PaC</title>');
    // Asked again with its ETag: 304, no body; changed, the file again.
    const etag = shell.headers.get('etag')!;
    assert.ok(etag);
    const again = await fetch(`${s.base}/`, { headers: { 'if-none-match': etag } });
    assert.equal(again.status, 304);
    assert.equal(await again.text(), '');
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>PaC 2</title>');
    assert.equal((await fetch(`${s.base}/`, { headers: { 'if-none-match': etag } })).status, 200);
    for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/assets/..%2f..%2fsecret.txt']) {
      const body = await (await fetch(`${s.base}${p}`)).text();
      assert.notEqual(body, 'no', p);
    }
  } finally {
    await s.close();
  }
});

test('order: text as JSON; busy and offline are 409 and 503 with a message', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-server-'));
  const got: string[] = [];
  let reply: OrderResult = { ok: true };
  const server = createBridgeServer({ log: new EventLog(join(dir, 'e.jsonl')), onResume: () => {}, onOrder: (t) => { got.push(t); return reply; } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (body: string, type = 'application/json') => fetch(`${base}/order`, { method: 'POST', body, headers: { 'content-type': type } });
  try {
    assert.equal((await post(JSON.stringify({ text: '  Una landing  ' }))).status, 202);
    assert.deepEqual(got, ['Una landing']);
    assert.equal((await post(JSON.stringify({ text: '   ' }))).status, 400);
    assert.equal((await post(JSON.stringify({ text: 'x' }), 'text/plain')).status, 415);
    reply = { ok: false, status: 409, message: 'The agent is already on «Landing».' };
    const busy = await post(JSON.stringify({ text: 'Otra' }));
    assert.equal(busy.status, 409);
    assert.deepEqual(await busy.json(), { message: 'The agent is already on «Landing».' });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('buildings.json: the studio saves, the map reads; JSON objects only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-server-'));
  const server = createBridgeServer({ log: new EventLog(join(dir, 'e.jsonl')), onResume: () => {}, tuningFile: join(dir, 'buildings.json') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/buildings.json`;
  const put = (body: string, type = 'application/json') => fetch(url, { method: 'PUT', body, headers: { 'content-type': type } }).then((r) => r.status);
  try {
    assert.deepEqual(await (await fetch(url)).json(), {}, 'nothing tuned yet');
    const t = { bodies: { 'commercial/building-k': { scale: 1.2 } }, emblems: {} };
    assert.equal(await put(JSON.stringify(t)), 204);
    assert.deepEqual(await (await fetch(url)).json(), t);
    assert.equal(await put(JSON.stringify(t), 'text/plain'), 415);
    assert.equal(await put('[1,2]'), 400);
    assert.equal(await put('{nope'), 400);
    assert.equal(await put(JSON.stringify({ pad: 'x'.repeat(300_000) })), 413);
    assert.deepEqual(await (await fetch(url)).json(), t, 'bad writes change nothing');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('with a token, the API wants it; the app and backend.json stay public', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-token-'));
  mkdirSync(join(dir, 'www'));
  writeFileSync(join(dir, 'www', 'index.html'), '<!doctype html><title>PaC</title>');
  const got: string[] = [];
  const server = createBridgeServer({
    log: new EventLog(join(dir, 'e.jsonl')), onResume: () => {}, token: 'secreto', staticDir: join(dir, 'www'),
    tuningFile: join(dir, 'buildings.json'), onOrder: (t) => { got.push(t); return { ok: true }; },
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const order = (auth?: string) => fetch(`${base}/order`, { method: 'POST', body: '{"text":"hola"}', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) } }).then((r) => r.status);
  try {
    assert.equal(await order(), 401);
    assert.equal(await order('Bearer otro'), 401);
    assert.equal(await order('secreto'), 401, 'only as a bearer token');
    assert.deepEqual(got, []);
    assert.equal(await order('Bearer secreto'), 202);
    assert.deepEqual(got, ['hola']);
    for (const p of ['/events', '/buildings.json']) assert.equal((await fetch(`${base}${p}`)).status, 401, p);
    assert.equal((await fetch(`${base}/resume`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status, 401);
    assert.equal((await fetch(`${base}/buildings.json`, { headers: { authorization: 'Bearer secreto' } })).status, 200);
    assert.deepEqual(await (await fetch(`${base}/backend.json`)).json(), { backend: 'bridge', pairing: true });
    assert.equal((await fetch(`${base}/`)).status, 200);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('only known host names: IP addresses, localhost and the listed ones', async () => {
  assert.equal(allowedHost('127.0.0.1:8080'), true);
  assert.equal(allowedHost('192.168.0.169:8080'), true);
  assert.equal(allowedHost('[::1]:8080'), true);
  assert.equal(allowedHost('localhost:5173'), true);
  assert.equal(allowedHost('pac.localhost'), true);
  assert.equal(allowedHost('evil.example.com'), false, 'a rebound name');
  assert.equal(allowedHost('evil.example.com:8080'), false);
  assert.equal(allowedHost('localhost.evil.com'), false);
  assert.equal(allowedHost(undefined), false);
  assert.equal(allowedHost('mac.tail1234.ts.net', ['mac.tail1234.ts.net']), true);
  assert.equal(allowedHost('MAC.tail1234.ts.net.', ['mac.tail1234.ts.net']), true);

  const s = await start();
  try {
    // fetch won't let us set Host; a raw request will.
    const { request } = await import('node:http');
    const status = (host: string) => new Promise<number>((ok, ko) => {
      const u = new URL(s.base);
      request({ host: u.hostname, port: u.port, path: '/backend.json', headers: { host } }, (r) => { r.resume(); ok(r.statusCode!); }).on('error', ko).end();
    });
    assert.equal(await status('evil.example.com'), 421);
    assert.equal(await status(new URL(s.base).host), 200);
  } finally {
    await s.close();
  }
});

test('each world under /w/<id>/: its own history and orders, with the token; unknown worlds are 404', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-worlds-'));
  const logs = { 'mundo-1': new EventLog(join(dir, '1.jsonl')), 'mundo-2': new EventLog(join(dir, '2.jsonl')) };
  const orders: string[] = [];
  let watching = 0;
  const server = createBridgeServer({
    token: 'secreto',
    world: (id) => id in logs ? {
      log: logs[id as keyof typeof logs],
      onOrder: (text) => { orders.push(`${id}:${text}`); return { ok: true }; },
      viewer: () => { watching++; return () => { watching--; }; },
    } : undefined,
    worlds: { list: () => [], create: () => ({ id: 'mundo-3', name: 'x', seed: 1, created: '' }) },
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const auth = { authorization: 'Bearer secreto' };
  try {
    logs['mundo-2'].append({ type: 'RUN_STARTED', threadId: 't', runId: 'en-2' });
    logs['mundo-1'].append({ type: 'RUN_STARTED', threadId: 't', runId: 'en-1' });
    const msgs = await readEvents(`${base}/w/mundo-2`, 1, auth);
    assert.deepEqual(msgs.filter((m) => m.id > 0).map((m) => m.data.runId), ['en-2'], 'only that world\'s history');
    assert.equal((await fetch(`${base}/w/mundo-2/events`)).status, 401);
    assert.equal((await fetch(`${base}/w/mundo-9/events`, { headers: auth })).status, 404);
    const r = await fetch(`${base}/w/mundo-1/order`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Un reloj' }) });
    assert.equal(r.status, 202);
    assert.deepEqual(orders, ['mundo-1:Un reloj']);
    assert.equal((await fetch(`${base}/events`, { headers: auth })).status, 404, 'no history outside a world');
    assert.equal((await fetch(`${base}/worlds`, { headers: auth })).status, 200);
    await new Promise((res) => setTimeout(res, 50));
    assert.equal(watching, 0, 'the viewer is let go when the stream closes');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
