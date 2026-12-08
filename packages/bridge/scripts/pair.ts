/**
 * The pairing link for a phone, as a QR code in the terminal: scan it and the
 * game opens already paired. Run it where the bridge runs:
 *
 *   docker compose exec bridge node --experimental-strip-types packages/bridge/scripts/pair.ts http://192.168.1.20:8080/
 *
 * Without an address, PAC_PUBLIC_URL. The link carries the token: whoever
 * sees the QR can use the game. Show it only to your own phone.
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { sealKey } from '../src/seal.ts';

const qr = createRequire(import.meta.url)('qrcode-terminal') as { generate(text: string, opts: { small: boolean }, cb: (out: string) => void): void };
const token = process.env['PAC_TOKEN'] || (() => {
  const file = join(resolve(process.env['PAC_DATA_DIR'] ?? './data'), 'token');
  return existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
})();
if (!token) {
  console.error('No hay token: arranca el bridge una vez (lo crea) o pon PAC_TOKEN.');
  process.exit(1);
}
const base = (process.argv.slice(2).find((a) => !a.startsWith('--')) ?? process.env['PAC_PUBLIC_URL'] ?? 'http://localhost:8080/').replace(/\/?$/, '/');
// The bridge's public key goes along: secrets typed on the phone are sealed with it.
const link = `${base}#pair=${token}&k=${sealKey(join(resolve(process.env['PAC_DATA_DIR'] ?? './data'), 'seal.json')).publicKey}`;
// --link: just the link (start.sh opens it in the browser).
if (process.argv.includes('--link')) {
  console.log(link);
  process.exit(0);
}
qr.generate(link, { small: true }, (out) => {
  console.log(out);
  console.log(link);
  if (/localhost|127\.0\.0\.1/.test(base)) console.log('\nOjo: «localhost» solo sirve en este ordenador. Para el móvil, pasa la dirección con la que llega (su IP o el nombre de Tailscale).');
});
