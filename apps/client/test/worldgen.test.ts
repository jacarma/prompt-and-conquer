import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Cell, cellAt, generateWorld, isWater } from '../src/scene/worldgen.ts';
import type { WorldMap } from '../src/scene/worldgen.ts';

const m = generateWorld();

/** Tiles reachable on foot from the base, optionally treating the pass as blocked. */
function reachable(map: WorldMap, passOpen: boolean): Set<number> {
  const seen = new Set<number>();
  const stack = [[map.base.x, map.base.z] as const];
  while (stack.length) {
    const [x, z] = stack.pop()!;
    const k = z * map.w + x;
    if (seen.has(k)) continue;
    const c = cellAt(map, x, z);
    if (isWater(c) || c === Cell.Mountain || (!passOpen && c === Cell.Pass)) continue;
    seen.add(k);
    stack.push([x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]);
  }
  return seen;
}
// The rows north of the range (the range is ~6 rows deep on the default map).
const reachesNorth = (s: Set<number>, map: WorldMap) => [...s].some((k) => Math.floor(k / map.w) < map.rangeEnd - 8);

test('the same seed gives the same map', () => {
  assert.deepEqual(generateWorld().cells, m.cells);
  assert.notDeepEqual(generateWorld({ seed: 8 }).cells, m.cells);
});

test('the base is a dry clearing', () => {
  for (let dz = -5; dz <= 5; dz++) for (let dx = -5; dx <= 5; dx++) {
    if (Math.hypot(dx, dz) <= 5) assert.equal(cellAt(m, m.base.x + dx, m.base.z + dz), Cell.Base);
  }
});

test('the range closes the peninsula: the only way north by land is the pass', () => {
  assert.equal(reachesNorth(reachable(m, false), m), false, 'without the pass the north is unreachable');
  assert.equal(reachesNorth(reachable(m, true), m), true, 'through the pass it is reachable');
});

test('the peninsula is surrounded by sea to the east, west and south', () => {
  for (let z = Math.round(m.d * 0.3); z < m.d; z++) {
    assert.equal(cellAt(m, 0, z), Cell.Sea);
    assert.equal(cellAt(m, m.w - 1, z), Cell.Sea);
  }
  for (let x = 0; x < m.w; x++) assert.equal(cellAt(m, x, m.d - 1), Cell.Sea);
});

test('the harbor is dry land with the sea right next to it', () => {
  assert.equal(isWater(cellAt(m, m.harbor.x, m.harbor.z)), false);
  assert.equal(cellAt(m, m.harbor.x + 1, m.harbor.z), Cell.Sea);
});

test('there is a river and it reaches the sea', () => {
  let river = 0, mouth = false;
  for (let z = 0; z < m.d; z++) for (let x = 0; x < m.w; x++) {
    if (cellAt(m, x, z) !== Cell.River) continue;
    river++;
    if ([[1, 0], [-1, 0], [0, 1]].some(([dx, dz]) => cellAt(m, x + dx!, z + dz!) === Cell.Sea)) mouth = true;
  }
  assert.ok(river > 40, `river has ${river} tiles`);
  assert.ok(mouth, 'the river has a mouth');
});

test('the simulated scenario puts its first port on this map\'s harbor', async () => {
  const { Simulator, firstWeek } = await import('@pac/simulator');
  const sim = new Simulator({ sleep: () => Promise.resolve() });
  let port: { x: number; z: number } | undefined;
  sim.on((e) => {
    if (e.type === 'CUSTOM' && e.name === 'game:territory_discovered') port = (e.value as { tile: { x: number; z: number } }).tile;
    if (e.type === 'RUN_FINISHED' && e.outcome?.type === 'interrupt') {
      const i = e.outcome.interrupts[0]!;
      queueMicrotask(() => sim.resume({ threadId: e.threadId, runId: e.runId, resume: [{ interruptId: i.id, status: 'cancelled' }] }));
    }
  });
  await sim.run(firstWeek);
  assert.deepEqual(port, { x: m.harbor.x - m.base.x, z: m.harbor.z - m.base.z });
});
