import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { translated } from '@pac/protocol';

test('everything the bridge says to the player has an English version', () => {
  const src = join(import.meta.dirname, '..', 'src');
  const missing: string[] = [];
  for (const f of readdirSync(src).filter((f) => f.endsWith('.ts'))) {
    for (const m of readFileSync(join(src, f), 'utf8').matchAll(/\btr\('((?:[^'\\]|\\.)*)'/g)) {
      const key = m[1]!.replace(/\\'/g, "'");
      if (!translated(key) && !missing.includes(key)) missing.push(key);
    }
  }
  assert.deepEqual(missing, []);
});
