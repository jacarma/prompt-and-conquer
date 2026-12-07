import { createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

/**
 * The bridge's sealing key: secrets typed on a paired device arrive in a
 * sealed box only this key opens. The public half travels in the pairing QR
 * (never over the network); the private half never leaves the data volume.
 * Mirrors apps/client/src/seal.ts: X25519 → HKDF-SHA256 → ChaCha20-Poly1305.
 */

export interface SealKey { publicKey: string; open(box: unknown): string | undefined }

const INFO = Buffer.from('pac-seal-v1');

/** The key in `file`, made (mode 600) on first use. */
export function sealKey(file: string): SealKey {
  let priv: KeyObject;
  if (existsSync(file)) {
    priv = createPrivateKey({ key: JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>, format: 'jwk' });
  } else {
    priv = generateKeyPairSync('x25519').privateKey;
    writeFileSync(file, JSON.stringify(priv.export({ format: 'jwk' })), { mode: 0o600 });
    chmodSync(file, 0o600);
  }
  const pub = createPublicKey(priv).export({ format: 'jwk' }).x!;
  const pubRaw = Buffer.from(pub, 'base64url');
  return {
    publicKey: pub,
    open(box) {
      const b = typeof box === 'object' && box !== null ? (box as Record<string, unknown>) : {};
      if (b['v'] !== 1 || typeof b['e'] !== 'string' || typeof b['n'] !== 'string' || typeof b['c'] !== 'string') return undefined;
      try {
        const ephRaw = Buffer.from(b['e'], 'base64url');
        const nonce = Buffer.from(b['n'], 'base64url');
        const c = Buffer.from(b['c'], 'base64url');
        if (ephRaw.length !== 32 || nonce.length !== 12 || c.length < 16) return undefined;
        const shared = diffieHellman({ privateKey: priv, publicKey: createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: b['e'] }, format: 'jwk' }) });
        const key = Buffer.from(hkdfSync('sha256', shared, Buffer.concat([ephRaw, pubRaw]), INFO, 32));
        const d = createDecipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
        d.setAuthTag(c.subarray(c.length - 16));
        return Buffer.concat([d.update(c.subarray(0, c.length - 16)), d.final()]).toString('utf8');
      } catch {
        return undefined;
      }
    },
  };
}
