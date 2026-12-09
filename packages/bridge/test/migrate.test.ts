import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isBase, isEmblem, isFacade, OLD_IDS } from '@pac/protocol';
import { migrateWorld } from '../src/migrate.ts';

test('every old id has a new one in the catalog', () => {
  for (const v of Object.values(OLD_IDS.base)) assert.ok(isBase(v), v);
  for (const v of Object.values(OLD_IDS.emblem)) assert.ok(isEmblem(v), v);
  for (const v of Object.values(OLD_IDS.facade)) assert.ok(isFacade(v), v);
});

test('a world from the first catalog: its designs get the new ids, once, with a copy of how it was', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-migrate-'));
  const old = { base: 'torre', emblem: 'tomate', facade: 'reloj', size: 2 };
  const events = [
    JSON.stringify({ type: 'CUSTOM', name: 'game:module', value: { id: 'obra-1', report: { design: old, plan: 'la torre del tomate' } } }),
    JSON.stringify({ type: 'TEXT_MESSAGE_CONTENT', delta: 'tienda' }),
    '{"cut short by a cra',
  ].join('\n');
  writeFileSync(join(dir, 'events.jsonl'), events + '\n');
  writeFileSync(join(dir, 'orders.json'), JSON.stringify([{ id: 'o1', design: { base: 'casa', emblem: 'nada', facade: 'nada', size: 1 } }]));

  assert.equal(migrateWorld(dir), true);
  const lines = readFileSync(join(dir, 'events.jsonl'), 'utf8').split('\n');
  assert.deepEqual(JSON.parse(lines[0]!).value.report.design, { base: 'tower', emblem: 'tomato', facade: 'clock', size: 2 });
  assert.equal(JSON.parse(lines[0]!).value.report.plan, 'la torre del tomate', 'only designs change, not text');
  assert.equal(JSON.parse(lines[1]!).delta, 'tienda');
  assert.equal(lines[2], '{"cut short by a cra', 'a broken line stays as it was');
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'orders.json'), 'utf8'))[0].design, { base: 'house', emblem: 'none', facade: 'none', size: 1 });
  assert.equal(readFileSync(join(dir, 'events.jsonl.v1'), 'utf8'), events + '\n', 'the copy is the file as it was');
  assert.ok(existsSync(join(dir, 'orders.json.v1')));

  assert.equal(migrateWorld(dir), false, 'only once');
});

test('a new world: nothing to migrate, no copies', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-migrate-'));
  writeFileSync(join(dir, 'events.jsonl'), JSON.stringify({ type: 'CUSTOM', value: { design: { base: 'rocket', emblem: 'alien', facade: 'none', size: 1 } } }) + '\n');
  assert.equal(migrateWorld(dir), false);
  assert.ok(!existsSync(join(dir, 'events.jsonl.v1')));
});
