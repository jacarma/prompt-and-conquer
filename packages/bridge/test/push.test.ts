import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encrypt, isSubscription, knownPushService, pushNotifier, vapidAuth, vapidKeys } from '../src/push.ts';

const u = (s: string) => Buffer.from(s, 'base64url');

test('encryption: the example in RFC 8291, byte for byte', () => {
  const body = encrypt(Buffer.from('When I grow up, I want to be a watermelon'), {
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  }, { salt: u('DGv6ra1nlYgDCS1FRnbzlw'), senderPrivate: u('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') });
  assert.equal(body.toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml'
    + 'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT'
    + 'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('VAPID: a key made once and kept private; a JWT for the push service, signed with it', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'pac-push-')), 'vapid.json');
  const keys = vapidKeys(file);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(vapidKeys(file), keys);
  assert.equal(u(keys.publicKey).length, 65);
  const auth = vapidAuth('https://fcm.googleapis.com/fcm/send/abc', keys, 'mailto:pac@localhost', 1_000_000_000_000);
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(auth)!;
  assert.ok(m);
  assert.deepEqual(JSON.parse(u(m[2]!).toString()), { aud: 'https://fcm.googleapis.com', exp: 1_000_000_000 + 12 * 3600, sub: 'mailto:pac@localhost' });
  assert.equal(m[4], keys.publicKey);
  const pub = u(keys.publicKey);
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
  assert.ok(verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: 'ieee-p1363' }, u(m[3]!)));
});

test('only the browsers\' push services', () => {
  assert.ok(knownPushService('https://fcm.googleapis.com/fcm/send/x'));
  assert.ok(knownPushService('https://updates.push.services.mozilla.com/wpush/v2/x'));
  assert.ok(knownPushService('https://web.push.apple.com/x'));
  assert.ok(!knownPushService('http://fcm.googleapis.com/x'));
  assert.ok(!knownPushService('https://fcm.googleapis.com:8443/x'));
  assert.ok(!knownPushService('https://fcm.googleapis.com.evil.example/x'));
  assert.ok(!knownPushService('https://bridge:8080/settings'));
  assert.ok(!knownPushService('nonsense'));
});

const SUB = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
  keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
};

test('subscriptions: checked, kept, sent to, and forgotten when the push service says gone', async () => {
  assert.ok(isSubscription(SUB));
  assert.ok(!isSubscription({ ...SUB, endpoint: 'https://evil.example/x' }));
  assert.ok(!isSubscription({ ...SUB, keys: { p256dh: 'short', auth: SUB.keys.auth } }));
  const dir = mkdtempSync(join(tmpdir(), 'pac-push-'));
  const sent: { url: string; headers: Record<string, string>; body: Uint8Array }[] = [];
  let status = 201;
  const post = (async (url: string, init: { headers: Record<string, string>; body: Uint8Array }) => {
    sent.push({ url, headers: init.headers, body: init.body });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  const push = pushNotifier(join(dir, 'push.json'), vapidKeys(join(dir, 'vapid.json')), { post });
  push.subscribe(SUB);
  push.subscribe(SUB);
  assert.equal(push.count(), 1);
  await push.notify({ title: 'Mundo 1', body: '¿Postgres o SQLite?', world: 'mundo-1', tag: 'mundo-1' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.url, SUB.endpoint);
  assert.equal(sent[0]!.headers['content-encoding'], 'aes128gcm');
  assert.equal(sent[0]!.headers['topic'], 'mundo-1');
  assert.match(sent[0]!.headers['authorization']!, /^vapid t=/);
  // Encrypted: the question isn't in the body.
  assert.ok(!Buffer.from(sent[0]!.body).toString('latin1').includes('Postgres'));
  // Kept across restarts.
  assert.equal(pushNotifier(join(dir, 'push.json'), vapidKeys(join(dir, 'vapid.json')), { post }).count(), 1);
  status = 410;
  await push.notify({ title: 'x', body: 'y' });
  assert.equal(push.count(), 0);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'push.json'), 'utf8')), []);
});
