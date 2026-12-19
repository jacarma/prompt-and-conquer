import { createCipheriv, createECDH, createHmac, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Web Push from the bridge, with nothing but node:crypto:
 * - the message is encrypted for the device (RFC 8291, aes128gcm): the push
 *   service (Google's, for Chrome) carries it without reading it;
 * - the bridge signs who it is (VAPID, RFC 8292) with a key made on first
 *   start and kept with its data; the device subscribed with its public half.
 *
 * Only to the known push services (and the proxy lets only the bridge reach
 * them): a paired device can't make the bridge post anywhere else.
 */

export interface PushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** What a notification says; the service worker shows it (public/sw.js). */
export interface PushMessage {
  title: string;
  body: string;
  /** Tapping it opens this world (`?w=`); without one, the worlds screen. */
  world?: string;
  /** Same tag, one notification: a newer one replaces it. */
  tag?: string;
}

const b64u = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64url');
const unb64u = (s: string) => Buffer.from(s, 'base64url');

const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();
/** HKDF with one block of output (all RFC 8291 needs). */
const hkdf = (salt: Buffer, ikm: Buffer, info: Buffer, length: number) => hmac(hmac(salt, ikm), Buffer.concat([info, Buffer.from([1])])).subarray(0, length);

/**
 * RFC 8291: `payload` encrypted for the device's `p256dh` and `auth`, as one
 * aes128gcm record (header included). `salt` and `senderPrivate` are for
 * the RFC's test vectors; otherwise fresh each time.
 */
export function encrypt(payload: Buffer, sub: PushSubscription['keys'], fixed: { salt?: Buffer; senderPrivate?: Buffer } = {}): Buffer {
  const uaPublic = unb64u(sub.p256dh), auth = unb64u(sub.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || auth.length !== 16) throw new Error('bad subscription keys');
  const ecdh = createECDH('prime256v1');
  if (fixed.senderPrivate) ecdh.setPrivateKey(fixed.senderPrivate);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(uaPublic);
  const ikm = hkdf(auth, secret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const salt = fixed.salt ?? randomBytes(16);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const rs = 4096;
  // One record, the last: the content, then the delimiter 2, no padding.
  if (payload.length + 1 + 16 > rs - 86) throw new Error('push payload too large');
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(rs, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

/** The bridge's VAPID key pair: made once, kept in `file` (0600). */
export interface VapidKeys {
  /** Uncompressed P-256 point, base64url: the device subscribes with it. */
  publicKey: string;
  privatePem: string;
}

export function vapidKeys(file: string): VapidKeys {
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as VapidKeys;
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const raw = Buffer.concat([Buffer.from([4]), unb64u(jwk.x!), unb64u(jwk.y!)]);
  const keys: VapidKeys = { publicKey: b64u(raw), privatePem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(keys), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  chmodSync(file, 0o600);
  return keys;
}

/** RFC 8292: `Authorization` for a push to `endpoint`, valid for 12 hours. */
export function vapidAuth(endpoint: string, keys: VapidKeys, subject: string, now = Date.now()): string {
  const enc = (o: unknown) => b64u(Buffer.from(JSON.stringify(o)));
  const unsigned = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
  const sig = sign('sha256', Buffer.from(unsigned), { key: createPrivateKey(keys.privatePem), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${b64u(sig)}, k=${keys.publicKey}`;
}

/** The push services browsers use: Chrome (FCM), Firefox, Safari, Edge. */
export function knownPushService(endpoint: string): boolean {
  let u: URL;
  try { u = new URL(endpoint); } catch { return false; }
  if (u.protocol !== 'https:' || u.port !== '') return false;
  const h = u.hostname.toLowerCase();
  return h === 'fcm.googleapis.com' || h === 'web.push.apple.com' || h.endsWith('.push.services.mozilla.com') || h.endsWith('.notify.windows.com');
}

export function isSubscription(v: unknown): v is PushSubscription {
  const s = v as PushSubscription | null;
  return typeof s === 'object' && s !== null && typeof s.endpoint === 'string' && s.endpoint.length < 2048 && knownPushService(s.endpoint)
    && typeof s.keys === 'object' && s.keys !== null && typeof s.keys.p256dh === 'string' && typeof s.keys.auth === 'string'
    && /^[\w-]{87}$/.test(s.keys.p256dh) && /^[\w-]{22}$/.test(s.keys.auth);
}

const MAX_DEVICES = 20;

/**
 * The devices that asked for notifications (`file`), and sending to them.
 * A device the push service no longer knows (404, 410) is forgotten.
 */
export function pushNotifier(file: string, keys: VapidKeys, opts: { subject?: string; post?: typeof fetch } = {}) {
  let subs: PushSubscription[] = [];
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (Array.isArray(v)) subs = v.filter(isSubscription);
  } catch { /* none yet */ }
  const save = () => {
    writeFileSync(`${file}.tmp`, JSON.stringify(subs), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  };
  const post = opts.post ?? fetch;
  // A mailto: or https: contact for the push service; nobody's address by default.
  const subject = opts.subject ?? 'mailto:pac@localhost';

  async function sendTo(sub: PushSubscription, msg: PushMessage): Promise<boolean> {
    try {
      const res = await post(sub.endpoint, {
        method: 'POST',
        headers: {
          authorization: vapidAuth(sub.endpoint, keys, subject),
          'content-encoding': 'aes128gcm',
          'content-type': 'application/octet-stream',
          // A question can wait a day for the phone to be back; then it's stale.
          ttl: '86400',
          urgency: 'high',
          ...(msg.tag ? { topic: msg.tag.replace(/[^\w-]/g, '').slice(0, 32) } : {}),
        },
        body: new Uint8Array(encrypt(Buffer.from(JSON.stringify(msg)), sub.keys)),
      });
      if (res.status === 404 || res.status === 410) {
        subs = subs.filter((s) => s.endpoint !== sub.endpoint);
        save();
      }
      if (!res.ok) console.error(`[push] ${new URL(sub.endpoint).hostname}: ${res.status}`);
      return res.ok;
    } catch (e) {
      console.error('[push]', e instanceof Error ? e.message : e);
      return false;
    }
  }

  return {
    publicKey: keys.publicKey,
    subscribe(sub: PushSubscription) {
      subs = [...subs.filter((s) => s.endpoint !== sub.endpoint), sub].slice(-MAX_DEVICES);
      save();
    },
    unsubscribe(endpoint: string) {
      subs = subs.filter((s) => s.endpoint !== endpoint);
      save();
    },
    has: (endpoint: string) => subs.some((s) => s.endpoint === endpoint),
    count: () => subs.length,
    /** To every device; resolves when all have been tried. */
    async notify(msg: PushMessage): Promise<void> {
      await Promise.all(subs.map((s) => sendTo(s, msg)));
    },
    /** To one device (the settings card's «Probar»). */
    async test(endpoint: string, msg: PushMessage): Promise<boolean> {
      const s = subs.find((x) => x.endpoint === endpoint);
      return s ? sendTo(s, msg) : false;
    },
  };
}
export type PushNotifier = ReturnType<typeof pushNotifier>;
