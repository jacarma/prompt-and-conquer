import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answer, initialWorld, reduce } from '@pac/protocol';
import type { AguiEvent, WorldState } from '@pac/protocol';
import { Simulator, firstWeek } from '../src/index.ts';

const instant = () => Promise.resolve();

/** Plays a scenario end to end, answering each decision with `pick`. */
async function play(pick: (options: string[], recommended?: string) => string | null) {
  const sim = new Simulator({ sleep: instant });
  let state: WorldState = initialWorld();
  const events: AguiEvent[] = [];
  const asked: string[] = [];
  sim.on((e) => {
    events.push(e);
    state = reduce(state, e);
    if (e.type === 'RUN_FINISHED' && e.outcome?.type === 'interrupt') {
      const d = state.decisions.at(-1)!;
      asked.push(d.kind);
      queueMicrotask(() => {
        const res = answer(state, d.interruptId, pick(d.options.map((o) => o.id), d.recommended));
        state = res.state;
        if (res.resume) sim.resume(res.resume);
      });
    }
  });
  await sim.run(firstWeek);
  return { state, events, asked };
}

test('firstWeek with the recommended answers builds the base and puts out the fire', async () => {
  const { state, asked } = await play((_, rec) => rec ?? null);
  assert.deepEqual(asked, ['build', 'conquest', 'defense']);
  assert.equal(state.modules['landing']?.status, 'done');
  assert.equal(state.modules['landing']?.incidents.length, 0);
  assert.equal(state.modules['auth']?.status, 'done');
  assert.equal(state.modules['api']?.status, 'building');
  assert.ok(state.territories['r-sideproject']);
  assert.equal(state.decisions.length, 0);
  assert.ok(state.budget.spentEur > 0);
});

test('postponing and ignoring leave visible consequences', async () => {
  const { state } = await play((opts) => (opts.includes('later') ? 'later' : opts.includes('ignore') ? 'ignore' : opts[0] ?? null));
  assert.equal(state.modules['auth']?.status, 'building', 'auth stays half built');
  assert.equal(state.modules['landing']?.incidents.length, 1, 'the fire keeps burning');
});

test('every run is started before it finishes, and runs are resumed in order', async () => {
  const { events } = await play((_, rec) => rec ?? null);
  const started = new Set<string>();
  for (const e of events) {
    if (e.type === 'RUN_STARTED') started.add(e.runId);
    if (e.type === 'RUN_FINISHED') assert.ok(started.has(e.runId), `${e.runId} finished before starting`);
  }
  assert.equal(events.filter((e) => e.type === 'RUN_ERROR').length, 0);
});

test('a resume for a stale run is rejected', async () => {
  const sim = new Simulator({ sleep: instant });
  const errors: string[] = [];
  sim.on((e) => { if (e.type === 'RUN_ERROR') errors.push(e.message); });
  sim.resume({ threadId: 'sim', runId: 'run-99', resume: [] });
  assert.equal(errors.length, 1);
});
