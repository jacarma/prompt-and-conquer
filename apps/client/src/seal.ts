import { x25519 } from '@noble/curves/ed25519.js';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';

/**
 * Sealed boxes for secrets typed on this device (a provider key, a GitHub
 * token): only the bridge can open them. Its public key came in the pairing
 * QR, off the network, so nobody on the Wi-Fi can swap it. Over plain HTTP
 * the browser has no `crypto.subtle`, hence noble (small, audited).
 *
 * X25519 with a fresh key per box → HKDF-SHA256 → ChaCha20-Poly1305. This
 * device keeps nothing that could open a box: only the bridge's public key.
 * Mirrored in packages/bridge/src/seal.ts.
 */

export interface Sealed { v: 1; e: string; n: string; c: string }

const INFO = new TextEncoder().encode('pac-seal-v1');

export function b64url(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Seals `secret` for the holder of `publicKey` (base64url, 32 bytes). */
export function seal(publicKey: string, secret: string): Sealed {
  const to = fromB64url(publicKey);
  if (to.length !== 32) throw new Error('clave pública no válida');
  const eph = x25519.utils.randomSecretKey();
  const ephPub = x25519.getPublicKey(eph);
  const shared = x25519.getSharedSecret(eph, to);
  const salt = new Uint8Array(64);
  salt.set(ephPub, 0);
  salt.set(to, 32);
  const key = hkdf(sha256, shared, salt, INFO, 32);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const c = chacha20poly1305(key, nonce).encrypt(new TextEncoder().encode(secret));
  return { v: 1, e: b64url(ephPub), n: b64url(nonce), c: b64url(c) };
}
