import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * The bridge's device identity for the Gateway, as OpenClaw defines it:
 * an Ed25519 key pair, `deviceId` = SHA-256 (hex) of the raw 32-byte public
 * key, signatures in base64url. The Gateway pairs it once
 * (`openclaw devices approve`) and then issues a device token.
 */
export interface DeviceIdentity {
  deviceId: string;
  publicKeyPem: string;
  privateKeyPem: string;
}

/** DER prefix of an Ed25519 SubjectPublicKeyInfo; the raw key follows it. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export function publicKeyRaw(publicKeyPem: string): Buffer {
  const der = createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
  if (der.length !== ED25519_SPKI_PREFIX.length + 32 || !der.subarray(0, ED25519_SPKI_PREFIX.length).equals(ED25519_SPKI_PREFIX)) {
    throw new Error('Not an Ed25519 public key');
  }
  return der.subarray(ED25519_SPKI_PREFIX.length);
}

export const publicKeyRawBase64Url = (publicKeyPem: string) => publicKeyRaw(publicKeyPem).toString('base64url');
export const deviceIdOf = (publicKeyPem: string) => createHash('sha256').update(publicKeyRaw(publicKeyPem)).digest('hex');
export const signPayload = (privateKeyPem: string, payload: string) =>
  sign(null, Buffer.from(payload, 'utf8'), createPrivateKey(privateKeyPem)).toString('base64url');

export function createIdentity(): DeviceIdentity {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return { deviceId: deviceIdOf(publicKeyPem), publicKeyPem, privateKeyPem };
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

function writeSecret(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
}

/** Loads the identity from `file`, creating it on first use. A changed key would need pairing again. */
export function loadOrCreateIdentity(file: string): DeviceIdentity {
  const stored = readJson(file) as Partial<DeviceIdentity> | undefined;
  if (stored?.publicKeyPem && stored.privateKeyPem) {
    return { deviceId: deviceIdOf(stored.publicKeyPem), publicKeyPem: stored.publicKeyPem, privateKeyPem: stored.privateKeyPem };
  }
  const identity = createIdentity();
  writeSecret(file, identity);
  return identity;
}

/** The device token the Gateway issues after pairing, one per device and role. */
export function tokenStore(file: string) {
  type Row = { token: string; scopes: string[] };
  const key = (deviceId: string, role: string) => `${deviceId}:${role}`;
  const all = () => (readJson(file) as Record<string, Row> | undefined) ?? {};
  return {
    load(deviceId: string, role: string): Row | null {
      return all()[key(deviceId, role)] ?? null;
    },
    store(deviceId: string, role: string, token: string, scopes: string[], expectedToken?: string | null): void {
      const rows = all();
      const current = rows[key(deviceId, role)];
      // Never let an older receipt replace a newer token.
      if (expectedToken === null && current) return;
      if (typeof expectedToken === 'string' && current?.token !== expectedToken) return;
      rows[key(deviceId, role)] = { token, scopes };
      writeSecret(file, rows);
    },
    clear(deviceId: string, role: string, expectedToken?: string): void {
      const rows = all();
      const current = rows[key(deviceId, role)];
      if (!current || (expectedToken !== undefined && current.token !== expectedToken)) return;
      delete rows[key(deviceId, role)];
      writeSecret(file, rows);
    },
  };
}
