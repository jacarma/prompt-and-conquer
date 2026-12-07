import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sealKey } from '../src/seal.ts';
// The other half: what the game does in the browser.
import { seal } from '../../../apps/client/src/seal.ts';

test('a secret sealed in the browser opens only with the bridge\'s key', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-seal-'));
  const key = sealKey(join(dir, 'seal.json'));
  assert.equal(statSync(join(dir, 'seal.json')).mode & 0o777, 0o600);
  const box = seal(key.publicKey, 'github_pat_ñ123');
  assert.equal(key.open(box), 'github_pat_ñ123');
  assert.equal(sealKey(join(dir, 'seal.json')).open(box), 'github_pat_ñ123', 'the same key after a restart');
  const other = sealKey(join(dir, 'other.json'));
  assert.equal(other.open(box), undefined);
  const tampered = { ...box, c: box.c.slice(0, -2) + (box.c.endsWith('A') ? 'BB' : 'AA') };
  assert.equal(key.open(tampered), undefined);
  assert.equal(key.open({ v: 1, e: 'x', n: 'y', c: 'z' }), undefined);
  assert.equal(key.open('github_pat_plano'), undefined);
});
