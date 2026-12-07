import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addWorld, openWorlds, saveWorlds, worldDir } from '../src/worlds.ts';

test('the first world takes the files of before worlds, and keeps the old map', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-worlds-'));
  writeFileSync(join(dir, 'events.jsonl'), '{"type":"RUN_STARTED"}\n');
  writeFileSync(join(dir, 'token'), 'secreto\n');
  const list = openWorlds(dir);
  assert.equal(list.current, 'mundo-1');
  assert.equal(list.worlds[0]?.seed, 7);
  assert.equal(readFileSync(join(worldDir(dir, 'mundo-1'), 'events.jsonl'), 'utf8'), '{"type":"RUN_STARTED"}\n');
  assert.ok(!existsSync(join(dir, 'events.jsonl')));
  assert.ok(existsSync(join(dir, 'token')), 'the pairing token is the game\'s, not a world\'s');
});

test('new worlds: numbered, named, their own map; saved with the control file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-worlds-'));
  const ctl = join(dir, 'ctl');
  mkdirSync(ctl);
  const list = openWorlds(dir);
  const w = addWorld(list, '  Mi   tienda  ', new Date(), () => 0.5);
  assert.deepEqual([w.id, w.name, w.seed], ['mundo-2', 'Mi tienda', 500001]);
  assert.equal(addWorld(list, '').name, 'Mundo 3');
  list.current = w.id;
  saveWorlds(dir, list, ctl);
  assert.equal(readFileSync(join(ctl, 'world'), 'utf8'), 'mundo-2\n');
  assert.ok(existsSync(worldDir(dir, 'mundo-2')));
  const again = openWorlds(dir);
  assert.equal(again.current, 'mundo-2');
  assert.equal(again.worlds.length, 3);
});

test('a list that names a world it doesn\'t have falls back to the first', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-worlds-'));
  writeFileSync(join(dir, 'worlds.json'), JSON.stringify({ current: '../etc', worlds: [{ id: 'mundo-4', name: 'A', seed: 1, created: '' }, { id: '../x', name: 'B', seed: 2, created: '' }] }));
  const list = openWorlds(dir);
  assert.equal(list.current, 'mundo-4');
  assert.equal(list.worlds.length, 1);
});
