import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { BASES, EMBLEMS } from '@pac/protocol';
import type { BaseId, Design, EmblemId } from '@pac/protocol';
import { blueprint, keyOf, modelsOf, seedOf, variants } from '../src/scene/buildings.ts';
import { readTuning } from '../src/scene/tuning.ts';

const design = (base: BaseId, size: Design['size'], emblem: EmblemId = 'nada', facade: Design['facade'] = 'nada'): Design => ({ base, emblem, facade, size });

test('every base, size, emblem and seed points at models that exist', () => {
  for (const base of Object.keys(BASES) as BaseId[]) for (const size of [1, 2, 3, 4] as const) for (const emblem of Object.keys(EMBLEMS) as EmblemId[]) for (let seed = 0; seed < 8; seed++) {
    for (const m of modelsOf(blueprint(design(base, size, emblem), seed))) {
      assert.ok(existsSync(new URL(`../public/models/${m}.glb`, import.meta.url)), `${base}/${size}/${emblem}: ${m}`);
    }
  }
});

test('a clock tower: taller with size, the clock on its last floor', () => {
  const small = blueprint(design('torre', 1, 'nada', 'reloj'), 0);
  const big = blueprint(design('torre', 4, 'nada', 'reloj'), 0);
  assert.equal(small.body.length, 2);
  assert.equal(big.body.length, 4, 'three floors and the roof at most');
  assert.ok(big.body.every((p, i) => i === 0 || p.y > big.body[i - 1]!.y), 'stacked upwards');
  for (const b of [small, big]) assert.ok(b.clockAt! > 0.2 && b.clockAt! < 0.8, String(b.clockAt));
  assert.ok(big.clockAt! > small.clockAt!, 'higher up on a taller tower');
});

test('the clock: on a tower, its face; elsewhere, on the roof if the roof is free', () => {
  const tower = blueprint(design('torre', 2, 'nada', 'reloj'), 0);
  assert.ok(tower.clockAt && !tower.roofClock);
  const shop = blueprint(design('tienda', 1, 'nada', 'reloj'), 0);
  assert.ok(shop.roofClock && shop.clockAt === undefined);
  const busy = blueprint(design('tienda', 1, 'tomate', 'reloj'), 0);
  assert.equal(busy.emblem, 'food/tomato');
  assert.ok(!busy.roofClock && busy.clockAt === undefined, 'the emblem keeps the roof');
  assert.equal(blueprint({ base: 'casa', emblem: 'naranja' as never, facade: 'nada', size: 1 }, 0).emblem, undefined, 'an old id: no emblem, no crash');
});

test('same building, same look; different buildings vary', () => {
  assert.equal(seedOf('obra-1'), seedOf('obra-1'));
  const looks = new Set(['obra-1', 'obra-2', 'obra-3', 'obra-4', 'obra-5', 'obra-6'].map((id) => blueprint(design('casa', 2), seedOf(id)).body[0]!.model));
  assert.ok(looks.size > 1, 'six houses are not all the same');
});

test('the studio: every variant of a base, and «off» ones are never picked', () => {
  const shops = variants(design('tienda', 2));
  assert.equal(shops.length, 4, 'building-a, b, d, h');
  const off = keyOf(shops[0]!);
  const tuning = readTuning({ bodies: { [off]: { off: true } } });
  for (let seed = 0; seed < 20; seed++) assert.notEqual(keyOf(blueprint(design('tienda', 2), seed, tuning)), off);
  assert.ok(variants(design('torre', 3)).length > 1, 'towers vary too: windows, roofs');
});

test('tuning from the network is made safe', () => {
  const t = readTuning({ bodies: { a: { scale: 99, emblem: { dy: 0.2, evil: 1 }, clock: { r: 'x' } }, b: 'no' }, emblems: { 'food/tomato': { rot: 1, scale: -5 } }, junk: 1 });
  assert.deepEqual(t, { bodies: { a: { scale: 3, emblem: { dy: 0.2 } } }, emblems: { 'food/tomato': { rot: 1, scale: 0.2 } } });
  assert.deepEqual(readTuning(null), { bodies: {}, emblems: {} });
});

test('city buildings are turned round: their front, not their back, faces the camera', () => {
  for (const base of ['tienda', 'casa', 'oficina'] as const) for (const b of variants(design(base, 2))) {
    const p = b.body[0]!;
    assert.equal(p.rotY, /^(commercial|suburban)\//.test(p.model) ? Math.PI : undefined, p.model);
  }
  assert.equal(blueprint(design('torre', 2), 0).body[0]!.rotY, undefined, 'castle pieces already face the camera');
});
