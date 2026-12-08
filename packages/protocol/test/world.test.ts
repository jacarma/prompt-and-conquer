import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answer, decisionInterrupt, gameEvent, initialWorld, reduce } from '../src/index.ts';
import type { AguiEvent, WorldState } from '../src/index.ts';

const play = (events: AguiEvent[], s: WorldState = initialWorld()) => events.reduce(reduce, s);

test('modules go from planned to building to done', () => {
  let s = play([gameEvent('game:module_planned', { moduleId: 'auth', name: 'Auth', kind: 'auth', tile: { x: 4, z: 10 } })]);
  assert.equal(s.modules['auth']?.status, 'planned');
  s = play([gameEvent('game:module_progress', { moduleId: 'auth', progress: 34 })], s);
  assert.deepEqual([s.modules['auth']?.status, s.modules['auth']?.progress], ['building', 34]);
  s = play([gameEvent('game:module_progress', { moduleId: 'auth', progress: 140 })], s);
  assert.equal(s.modules['auth']?.progress, 100, 'progress is clamped');
  s = play([gameEvent('game:module_completed', { moduleId: 'auth' })], s);
  assert.equal(s.modules['auth']?.status, 'done');
});

test('a module report merges: the plan first, the result later', () => {
  let s = play([gameEvent('game:module_planned', { moduleId: 'm', name: 'Pomodoro', kind: 'web', tile: { x: 1, z: 1 } })]);
  s = play([gameEvent('game:module_report', { moduleId: 'm', plan: '- 25/5' })], s);
  s = play([gameEvent('game:module_report', { moduleId: 'm', summary: 'Hecho', changes: [{ id: 'abc1234', message: 'Añadir pomodoro' }] })], s);
  assert.deepEqual(s.modules['m']?.report, { plan: '- 25/5', summary: 'Hecho', changes: [{ id: 'abc1234', message: 'Añadir pomodoro' }] });
});

test('planning a module again renames it and keeps its progress; removing it takes it off the map', () => {
  let s = play([
    gameEvent('game:module_planned', { moduleId: 'm', name: 'Un temporizador…', kind: 'web', tile: { x: 1, z: 1 } }),
    gameEvent('game:module_progress', { moduleId: 'm', progress: 0 }),
    gameEvent('game:module_report', { moduleId: 'm', plan: '- 25/5' }),
    gameEvent('game:module_planned', { moduleId: 'm', name: 'Pomodoro', kind: 'web', tile: { x: 1, z: 1 } }),
  ]);
  assert.deepEqual([s.modules['m']?.name, s.modules['m']?.status, s.modules['m']?.report?.plan], ['Pomodoro', 'building', '- 25/5']);
  s = play([gameEvent('game:module_removed', { moduleId: 'm' })], s);
  assert.deepEqual(s.modules, {});
});

test('events about unknown modules are ignored', () => {
  const s0 = initialWorld();
  const s = reduce(s0, gameEvent('game:module_progress', { moduleId: 'nope', progress: 10 }));
  assert.equal(s, s0);
});

test('incidents attach to a module and resolve', () => {
  let s = play([
    gameEvent('game:module_planned', { moduleId: 'checkout', name: 'Checkout', kind: 'payments', tile: { x: 3, z: 10 } }),
    gameEvent('game:incident', { incidentId: 'inc1', moduleId: 'checkout', severity: 'critical', message: '500s en /checkout' }),
  ]);
  assert.equal(s.modules['checkout']?.incidents.length, 1);
  assert.match(s.log.at(-1) ?? '', /500s/);
  s = reduce(s, gameEvent('game:incident_resolved', { incidentId: 'inc1' }));
  assert.equal(s.modules['checkout']?.incidents.length, 0);
});

test('costs add up without float noise', () => {
  const s = play([gameEvent('game:cost', { amountEur: 0.1 }), gameEvent('game:cost', { amountEur: 0.2 })]);
  assert.equal(s.budget.spentEur, 0.3);
});

const authQuestion = decisionInterrupt({
  id: 'int1',
  question: '¿Cómo entran los usuarios?',
  kind: 'build',
  moduleId: 'auth',
  recommended: 'magic',
  options: [
    { id: 'magic', label: 'Solo email (magic link)' },
    { id: 'google', label: 'Google + email' },
  ],
});

test('an interrupted run becomes a decision with labelled options', () => {
  const s = play([
    { type: 'RUN_STARTED', threadId: 't1', runId: 'r1' },
    { type: 'RUN_FINISHED', threadId: 't1', runId: 'r1', outcome: { type: 'interrupt', interrupts: [authQuestion] } },
  ]);
  assert.equal(s.decisions.length, 1);
  const d = s.decisions[0]!;
  assert.equal(d.kind, 'build');
  assert.equal(d.moduleId, 'auth');
  assert.equal(d.recommended, 'magic');
  assert.deepEqual(d.options.map((o) => o.id), ['magic', 'google']);
  assert.equal(s.runs['r1']?.status, 'interrupted');
});

test('a generic AG-UI interrupt still works: options from the schema enum', () => {
  const s = play([
    { type: 'RUN_FINISHED', threadId: 't', runId: 'r', outcome: { type: 'interrupt', interrupts: [{ id: 'x', reason: 'input_required', responseSchema: { type: 'object', properties: { choice: { enum: ['a', 'b'] } } } }] } },
  ]);
  assert.deepEqual(s.decisions[0]?.options, [{ id: 'a', label: 'a' }, { id: 'b', label: 'b' }]);
});

test('answering the only interrupt produces a resume', () => {
  const s = play([{ type: 'RUN_FINISHED', threadId: 't1', runId: 'r1', outcome: { type: 'interrupt', interrupts: [authQuestion] } }]);
  const { state, resume } = answer(s, 'int1', 'magic');
  assert.equal(state.decisions.length, 0);
  assert.deepEqual(resume, { threadId: 't1', runId: 'r1', resume: [{ interruptId: 'int1', status: 'resolved', payload: { choice: 'magic' } }] });
});

test('an option can ask for text, which goes back with the choice', () => {
  const plan = decisionInterrupt({
    id: 'plan', question: '¿Construimos esto?', kind: 'build',
    options: [{ id: 'build', label: '¡A construir!' }, { id: 'change', label: 'Cambiar algo', input: '¿Qué cambiamos?' }],
  });
  assert.ok(plan.responseSchema?.properties?.['text'], 'generic clients see a text field');
  const s = play([{ type: 'RUN_FINISHED', threadId: 't1', runId: 'r1', outcome: { type: 'interrupt', interrupts: [plan] } }]);
  assert.equal(s.decisions[0]?.options[1]?.input, '¿Qué cambiamos?');
  const { resume } = answer(s, 'plan', 'change', 'Que tenga modo oscuro');
  assert.deepEqual(resume?.resume, [{ interruptId: 'plan', status: 'resolved', payload: { choice: 'change', text: 'Que tenga modo oscuro' } }]);
});

test('no partial resumes: wait until every interrupt of the run is answered', () => {
  const second = { ...authQuestion, id: 'int2' };
  const s = play([{ type: 'RUN_FINISHED', threadId: 't1', runId: 'r1', outcome: { type: 'interrupt', interrupts: [authQuestion, second] } }]);
  const first = answer(s, 'int1', 'google');
  assert.equal(first.resume, undefined);
  assert.equal(first.state.decisions.length, 1);
  const done = answer(first.state, 'int2', null);
  assert.deepEqual(done.resume?.resume, [
    { interruptId: 'int1', status: 'resolved', payload: { choice: 'google' } },
    { interruptId: 'int2', status: 'cancelled' },
  ]);
});

test('discovering a territory is logged once', () => {
  const found = gameEvent('game:territory_discovered', { territoryId: 'r', name: 'r/SideProject', tile: { x: 36, z: 0 } });
  const s = play([found, found]);
  assert.equal(s.log.filter((l) => l.includes('r/SideProject')).length, 1);
});

test('a new run on the thread supersedes the decisions of earlier runs', () => {
  const s = play([
    { type: 'RUN_FINISHED', threadId: 't1', runId: 'r1', outcome: { type: 'interrupt', interrupts: [authQuestion] } },
    { type: 'RUN_FINISHED', threadId: 't2', runId: 'r9', outcome: { type: 'interrupt', interrupts: [{ ...authQuestion, id: 'other' }] } },
    { type: 'RUN_STARTED', threadId: 't1', runId: 'r2' },
  ]);
  assert.deepEqual(s.decisions.map((d) => d.interruptId), ['other'], 'only the decisions of thread t1 go away');
  assert.equal(s.runs['r2']?.status, 'running');
});

test('notices go to the log', () => {
  const s = play([gameEvent('game:notice', { message: 'Contesta en OpenClaw' })]);
  assert.equal(s.log.at(-1), 'Contesta en OpenClaw');
});

test('the port: absent until opened, then its latest state', () => {
  let w = initialWorld();
  assert.equal(w.port, undefined);
  w = reduce(w, gameEvent('game:port', { state: 'building', sha: 'abc' }));
  w = reduce(w, gameEvent('game:port', { state: 'ready', sha: 'abc', kind: 'static' }));
  assert.deepEqual(w.port, { state: 'ready', sha: 'abc', kind: 'static' });
});

test('a closed port stays, marked closed', () => {
  let s = play([gameEvent('game:port', { state: 'ready', sha: 'abc' })]);
  assert.equal(s.port?.state, 'ready');
  s = play([gameEvent('game:port', { state: 'closed' })], s);
  assert.deepEqual(s.port, { state: 'closed' });
});

test('a port closed before it was ever opened is no port (a new world)', () => {
  const s = play([gameEvent('game:port', { state: 'closed' })]);
  assert.equal(s.port, undefined);
});
