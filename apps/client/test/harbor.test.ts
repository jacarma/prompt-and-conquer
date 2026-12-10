import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '@pac/protocol';

const m = generateWorld();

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
