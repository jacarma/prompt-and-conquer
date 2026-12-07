import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import { EventLog } from '../src/log.ts';
import { createBridgeServer } from '../src/server.ts';
import { sealKey } from '../src/seal.ts';
import { readSettings, saveSettings } from '../src/settings.ts';
import { seal } from '../../../apps/client/src/seal.ts';

test('the setup card: model among the offered, keys sealed from other devices', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-settings-'));
  const key = sealKey(join(dir, 'seal.json'));
  let s: { model?: string; lang?: 'es' | 'en' } = {};
  const keys: [string, string][] = [];
  const server = createBridgeServer({
    log: new EventLog(join(dir, 'e.jsonl')), onResume: () => {}, token: 't',
    settings: {
      get: () => s,
      providers: async () => [{ id: 'deepseek', name: 'DeepSeek', connected: false, models: [{ id: 'deepseek/deepseek-flash', name: 'Flash' }] }],
      set: (x) => { s = { ...s, ...x }; },
      setKey: async (p, k) => { keys.push([p, k]); },
      seal: key,
    },
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as AddressInfo).port;
  // node:http, because fetch won't let a test set Host (how the bridge tells this machine from the Wi-Fi).
  const post = (body: unknown, host = `127.0.0.1:${port}`) => new Promise<{ status: number }>((ok, ko) => {
    const r = request({ host: '127.0.0.1', port, path: '/settings', method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json', host } }, (res) => { res.resume(); ok({ status: res.statusCode ?? 0 }); });
    r.on('error', ko);
    r.end(JSON.stringify(body));
  });
  try {
    assert.equal((await fetch(`http://127.0.0.1:${port}/settings`)).status, 401);
    const got = (await (await fetch(`http://127.0.0.1:${port}/settings`, { headers: { authorization: 'Bearer t' } })).json()) as { providers: unknown[] };
    assert.equal(got.providers.length, 1);
    assert.equal((await post({ model: 'openai/gpt-x' })).status, 400);
    assert.equal((await post({ lang: 'fr' })).status, 400);
    assert.equal((await post({ model: 'deepseek/deepseek-flash', lang: 'en' })).status, 200);
    assert.deepEqual(s, { model: 'deepseek/deepseek-flash', lang: 'en' });
    // From the phone (its Wi-Fi address): plain keys are refused, sealed ones go through.
    assert.equal((await post({ key: { provider: 'deepseek', token: 'sk-1234567890' } }, '192.168.0.9:8080')).status, 400);
    assert.equal((await post({ key: { provider: 'deepseek', sealed: seal(key.publicKey, 'sk-sellada-123') } }, '192.168.0.9:8080')).status, 200);
    assert.equal((await post({ key: { provider: 'otro', token: 'sk-1234567890' } })).status, 400);
    assert.equal((await post({ key: { provider: 'deepseek', token: 'sk-1234567890' } })).status, 200);
    assert.deepEqual(keys, [['deepseek', 'sk-sellada-123'], ['deepseek', 'sk-1234567890']]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
  saveSettings(join(dir, 's.json'), { model: 'a/b', lang: 'en' });
  assert.deepEqual(readSettings(join(dir, 's.json')), { model: 'a/b', lang: 'en' });
  assert.deepEqual(readSettings(join(dir, 'nada.json')), {});
});
