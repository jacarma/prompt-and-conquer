import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { BASES, EMBLEMS } from '@pac/protocol';
import type { BaseId, Design, EmblemId } from '@pac/protocol';
import { blueprint, modelsOf, seedOf } from '../src/scene/buildings.ts';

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

test('the pomodoro: a tomato on the roof and a clock on the front', () => {
  const b = blueprint(design('tienda', 1, 'tomate', 'reloj'), seedOf('obra-be7beabb'));
  assert.equal(b.emblem, 'food/tomato');
  assert.ok(b.clockAt);
});

test('same building, same look; different buildings vary', () => {
  assert.equal(seedOf('obra-1'), seedOf('obra-1'));
  const looks = new Set(['obra-1', 'obra-2', 'obra-3', 'obra-4', 'obra-5', 'obra-6'].map((id) => blueprint(design('casa', 2), seedOf(id)).body[0]!.model));
  assert.ok(looks.size > 1, 'six houses are not all the same');
});
