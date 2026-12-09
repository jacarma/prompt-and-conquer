import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Cell, cellAt, generateWorld } from '../src/scene/worldgen.ts';
import { PATH_DIP, SNAP, heightAt, heightField } from '../src/scene/heightfield.ts';

const seeds = [7, 11, 42];

test('every sample is on a terrace or clearly on a slope (no "barely sloped" ground)', () => {
  for (const seed of seeds) {
    const f = heightField(generateWorld({ seed }));
    for (const h of f.height) {
      if (h === Math.fround(PATH_DIP)) continue;
      const off = Math.abs(h - Math.round(h));
      assert.ok(off === 0 || off >= SNAP - 1e-6, `seed ${seed}: ${h} is ${off} off a step`);
    }
  }
});

test('the camp is flat lowland, and rivers and lakes are under water at their centres', () => {
  for (const seed of seeds) {
    const map = generateWorld({ seed });
    const f = heightField(map);
    for (let z = 0; z < map.d; z++) for (let x = 0; x < map.w; x++) {
      const c = cellAt(map, x, z), h = heightAt(f, x, z);
      if (c === Cell.Base) assert.equal(h, 1, `seed ${seed}: camp tile ${x},${z} at ${h}`);
      if (c === Cell.River || c === Cell.Lake || c === Cell.Sea) assert.ok(h < 1, `seed ${seed}: water tile ${x},${z} at ${h}`);
    }
  }
});

test('dry land never sinks under the water at a tile centre', () => {
  for (const seed of seeds) {
    const map = generateWorld({ seed });
    const f = heightField(map);
    for (let z = 0; z < map.d; z++) for (let x = 0; x < map.w; x++) {
      const c = cellAt(map, x, z);
      if (c === Cell.Sea || c === Cell.Lake || c === Cell.River || c === Cell.Pass) continue;
      // A shore may slope (down to lv - 0.45 at the centre), but stays above the water line (~0.37 steps).
      assert.ok(heightAt(f, x, z) >= 0.55, `seed ${seed}: ${x},${z} (${c}) at ${heightAt(f, x, z)}`);
    }
  }
});
