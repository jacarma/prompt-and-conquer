import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseBackend, parseEvent, splitSSE } from '../src/backend.ts';

const base = 'https://mac.example.ts.net/';
const answering = (status: number, body: string) => (async () => new Response(body, { status })) as typeof fetch;

test('the query parameter wins', async () => {
  const never = (async () => { throw new Error('no fetch expected'); }) as typeof fetch;
  assert.equal(await chooseBackend('sim', base, never), 'sim');
  assert.equal(await chooseBackend('bridge', base, never), 'bridge');
});

test('without it: the bridge if this page is served by one, else the simulator', async () => {
  assert.equal(await chooseBackend(null, base, answering(200, '{"backend":"bridge"}')), 'bridge');
  assert.equal(await chooseBackend(null, base, answering(404, 'Not found')), 'sim', 'Netlify');
  assert.equal(await chooseBackend(null, base, answering(200, '<!doctype html>')), 'sim', 'a dev server answering with the shell');
  assert.equal(await chooseBackend(null, base, (async () => { throw new TypeError('offline'); }) as typeof fetch), 'sim');
  assert.equal(await chooseBackend('nonsense', base, answering(200, '{"backend":"other"}')), 'sim');
});

test('backend.json is looked up next to the app, not at the root', async () => {
  let asked = '';
  const spy = (async (url: URL) => { asked = String(url); return new Response('{}'); }) as unknown as typeof fetch;
  await chooseBackend(null, 'https://example.github.io/prompt-and-conquer/', spy);
  assert.equal(asked, 'https://example.github.io/prompt-and-conquer/backend.json');
});

test('only objects with a type are events', () => {
  assert.deepEqual(parseEvent('{"type":"RUN_STARTED","threadId":"t","runId":"r"}'), { type: 'RUN_STARTED', threadId: 't', runId: 'r' });
  for (const bad of ['', 'nope', 'null', '[]', '{"type":3}', '"RUN_STARTED"']) assert.equal(parseEvent(bad), undefined, bad);
});

test('SSE: whole messages out, the unfinished one kept for the next chunk', () => {
  const a = splitSSE('id: 1\ndata: {"type":"A"}\n\n: ping\n\nevent: live\ndata: {}\n\nid: 2\ndata: {"ty');
  assert.deepEqual(a.messages, [{ id: '1', data: '{"type":"A"}' }, { event: 'live', data: '{}' }]);
  const b = splitSSE(`${a.rest}pe":"B"}\n\n`);
  assert.deepEqual(b.messages, [{ id: '2', data: '{"type":"B"}' }]);
  assert.equal(b.rest, '');
  assert.deepEqual(splitSSE('data: a\r\ndata: b\r\n\r\n').messages, [{ data: 'a\nb' }], 'CRLF and multi-line data');
});
