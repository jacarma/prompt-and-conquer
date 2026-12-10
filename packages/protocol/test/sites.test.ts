import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAMP, Cell, SITE_GAP, cellAt, generateWorld, levelAt, nextSite } from '../src/index.ts';
import type { Tile } from '../src/index.ts';

test('sites fill the clearing first, then spill onto flat land around it; never water, slopes or the camp', () => {
  for (const seed of [7, 549574, 373646, 1, 42]) {
    const m = generateWorld({ seed });
    const home = levelAt(m, m.base.x, m.base.z);
    const used: Tile[] = [];
    for (let i = 0; i < 30; i++) {
      const s = nextSite(m, used);
      assert.ok(s, `seed ${seed}: room for 30 buildings`);
      const x = m.base.x + s.x, z = m.base.z + s.z;
      assert.ok(([Cell.Base, Cell.Meadow, Cell.Forest] as number[]).includes(cellAt(m, x, z)), `seed ${seed}: dry land`);
      assert.equal(levelAt(m, x, z), home, `seed ${seed}: at the clearing's height`);
      assert.ok(Math.hypot(s.x - CAMP.x, s.z - CAMP.z) >= 3, 'clear of the camp');
      for (const u of used) assert.ok(Math.hypot(s.x - u.x, s.z - u.z) >= SITE_GAP, 'spaced out');
      used.push(s);
    }
    assert.equal(cellAt(m, m.base.x + used[0]!.x, m.base.z + used[0]!.z), Cell.Base, 'the first one in the clearing');
    assert.ok(used.some((u) => cellAt(m, m.base.x + u.x, m.base.z + u.z) !== Cell.Base), 'later ones outside it');
  }
});

test('buildings already standing (closer together, from before) are kept clear of', () => {
  const m = generateWorld({ seed: 7 });
  const old: Tile[] = [{ x: -2, z: -2 }, { x: 2, z: -2 }, { x: 0, z: -3 }];
  const s = nextSite(m, old)!;
  for (const u of old) assert.ok(Math.hypot(s.x - u.x, s.z - u.z) >= SITE_GAP);
});

test('a world founded keeps when (its mothership lands then); worlds from before have no date', async () => {
  const { gameEvent, initialWorld, reduce } = await import('../src/index.ts');
  assert.equal(initialWorld().founded, undefined);
  const s = reduce(initialWorld(), gameEvent('game:world_founded', { name: 'Mundo 4', at: 1_796_900_000_000 }));
  assert.equal(s.founded, 1_796_900_000_000);
});
