import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answer, decisionInterrupt, initialWorld, reduce } from '@pac/protocol';
import type { AguiEvent, WorldState } from '@pac/protocol';
import { Translator, closeStaleRuns, headerKind, toolActivity } from '../src/translate.ts';
import type { HarnessApproval, HarnessEvent, HarnessQuestion } from '../src/harness.ts';

const U = 'agente';

/** A translator wired to a world state, as the client would see it. */
function harness() {
  const tr = new Translator();
  const events: AguiEvent[] = [];
  let world: WorldState = initialWorld();
  const take = (es: AguiEvent[]) => { for (const e of es) { events.push(e); world = reduce(world, e); } return es; };
  return {
    tr,
    events,
    get world() { return world; },
    take,
    on: (e: HarnessEvent) => take(tr.event(e)),
    /** The player answers one decision; returns the harness calls, if the answer completed the run. */
    decide(interruptId: string, choice: string | null, text?: string) {
      const res = answer(world, interruptId, choice, text);
      world = res.state;
      if (!res.resume) return [];
      const out = tr.resume(res.resume);
      take(out.events);
      return out.calls;
    },
  };
}

const busy = (turn: string): HarnessEvent => ({ type: 'busy', unit: U, turn });
const tool = (turn: string, phase: 'start' | 'end', name: string, id: string, args?: Record<string, unknown>): HarnessEvent => ({ type: 'tool', unit: U, turn, id, name, phase, ...(args ? { args } : {}) });
const end = (turn: string, state: 'final' | 'error' | 'aborted' = 'final', error?: string): HarnessEvent => ({ type: 'turn_end', unit: U, turn, state, ...(error ? { error } : {}) });
const approval = (id: string, extra: Partial<HarnessApproval> = {}): HarnessApproval => ({ id, unit: U, question: 'Quiere ejecutar: npm install left-pad', kind: 'build', replies: ['once', 'always', 'reject'], ...extra });
const deploy = { header: 'Construir', question: '¿Dónde despliego la landing?', options: [{ label: 'Staging (Recommended)', description: 'Sin riesgo' }, { label: 'Producción', description: 'La ve todo el mundo' }] };
const prompt = (id: string, questions: HarnessQuestion['questions'] = [deploy]): HarnessQuestion => ({ id, unit: U, questions });

test('a turn starts, uses tools, and ends', () => {
  const h = harness();
  h.on(busy('t1'));
  h.on(tool('t1', 'start', 'bash', 'c1', { command: 'npm test' }));
  assert.equal(h.world.agents[U]?.activity, 'Ejecutando: npm test');
  h.on(tool('t1', 'end', 'bash', 'c1'));
  h.on(end('t1'));
  assert.deepEqual(h.events.map((e) => e.type), ['RUN_STARTED', 'CUSTOM', 'CUSTOM', 'TOOL_CALL_START', 'TOOL_CALL_END', 'RUN_FINISHED', 'CUSTOM']);
  assert.equal(Object.values(h.world.runs)[0]?.status, 'finished');
  assert.equal(h.world.agents[U]?.activity, 'En el campamento');
});

test('what the unit says it is doing comes from the tool', () => {
  assert.equal(toolActivity('write', { filePath: '/workspace/src/index.html' }), 'Escribiendo index.html');
  assert.equal(toolActivity('read', { filePath: '/workspace/a.ts' }), 'Leyendo a.ts');
  assert.equal(toolActivity('question'), 'Preguntándote');
  assert.equal(toolActivity('todowrite'), 'Apuntando el plan');
  assert.equal(toolActivity('bash', { command: 'git add .\ngit commit' }), 'Ejecutando: git add .');
});

test('an approval mid-turn becomes a decision; answering it sends the reply and the turn goes on', () => {
  const h = harness();
  h.on(busy('t1'));
  h.on({ type: 'approval', approval: approval('ap1', { detail: 'Instala paquetes de npm' }) });
  const d = h.world.decisions[0];
  assert.ok(d);
  assert.equal(d.question, 'Quiere ejecutar: npm install left-pad');
  assert.equal(d.risk, 'Instala paquetes de npm');
  assert.deepEqual(d.options.map((o) => o.label), ['Permitir esta vez', 'Permitir siempre', 'Denegar']);
  assert.equal(h.world.agents[U]?.activity, 'Esperando tu decisión');

  assert.deepEqual(h.decide('ap1', 'once'), [{ type: 'approve', id: 'ap1', reply: 'once' }]);
  assert.equal(h.world.decisions.length, 0);
  const before = h.events.length;
  h.on(tool('t1', 'start', 'bash', 'c2'));
  assert.ok(!h.events.slice(before).some((e) => e.type === 'RUN_STARTED'), 'the continuation is already open');
  h.on({ type: 'settled', id: 'ap1' });
  assert.equal(h.events.at(-1)?.type, 'TOOL_CALL_START', 'settling an answered approval changes nothing');
  h.on(end('t1'));
  assert.deepEqual(Object.values(h.world.runs).map((r) => r.status), ['interrupted', 'finished']);
});

test('approvals of one unit travel together; cancelling or an unknown choice rejects', () => {
  const h = harness();
  h.on(busy('t1'));
  h.on({ type: 'approval', approval: approval('ap1') });
  h.on({ type: 'approval', approval: approval('ap2', { question: 'Quiere ejecutar: git push', replies: ['once', 'reject'] }) });
  assert.deepEqual(h.world.decisions.map((d) => d.interruptId), ['ap1', 'ap2']);
  assert.equal(new Set(h.world.decisions.map((d) => d.runId)).size, 1);
  assert.deepEqual(h.decide('ap1', 'always'), [], 'no partial resumes');
  assert.deepEqual(h.decide('ap2', null), [{ type: 'approve', id: 'ap1', reply: 'always' }, { type: 'approve', id: 'ap2', reply: 'reject' }]);

  h.on({ type: 'approval', approval: approval('ap3', { replies: ['once', 'reject'] }) });
  const out = h.tr.resume({ threadId: U, runId: h.world.decisions[0]!.runId, resume: [{ interruptId: 'ap3', status: 'resolved', payload: { choice: 'always' } }] });
  assert.deepEqual(out.calls, [{ type: 'approve', id: 'ap3', reply: 'reject' }]);
});

test('an approval settled elsewhere leaves the map; a late answer to it is rejected', () => {
  const h = harness();
  h.on(busy('t1'));
  h.on({ type: 'approval', approval: approval('ap1') });
  const runId = h.world.decisions[0]!.runId;
  h.on({ type: 'settled', id: 'ap1' });
  assert.equal(h.world.decisions.length, 0);
  assert.equal(h.world.agents[U]?.activity, 'Trabajando');
  const out = h.tr.resume({ threadId: U, runId, resume: [{ interruptId: 'ap1', status: 'resolved', payload: { choice: 'once' } }] });
  assert.deepEqual(out.calls, []);
  assert.equal(out.events[0]?.type, 'RUN_ERROR');
});

test('an approval with no turn in sight gets a run of its own, closed once answered', () => {
  const h = harness();
  h.on({ type: 'approval', approval: approval('ap1') });
  assert.equal(h.world.decisions.length, 1);
  h.decide('ap1', 'reject');
  assert.equal(h.world.decisions.length, 0);
  assert.ok(Object.values(h.world.runs).every((r) => r.status !== 'running'), 'nothing left running');
});

test('the turn failing while a decision is open clears it and says why', () => {
  const h = harness();
  h.on(busy('t1'));
  h.on({ type: 'approval', approval: approval('ap1') });
  h.on(end('t1', 'error', 'rate limit'));
  assert.equal(h.world.decisions.length, 0);
  assert.match(h.world.log.at(-1) ?? '', /rate limit/);
});

test('a new turn closes the previous one', () => {
  const h = harness();
  h.on(busy('t1'));
  h.on(busy('t2'));
  assert.deepEqual(Object.values(h.world.runs).map((r) => r.status), ['finished', 'running']);
});

test('a question becomes a decision, with its own words as a way out; the answer goes back by label', () => {
  const h = harness();
  h.on(busy('t1'));
  h.on({ type: 'question', question: prompt('q1') });
  const d = h.world.decisions[0];
  assert.ok(d);
  assert.equal(d.question, '¿Dónde despliego la landing?');
  assert.deepEqual(d.options.map((o) => [o.id, o.label, o.detail]), [
    ['Staging (Recommended)', 'Staging', 'Sin riesgo'],
    ['Producción', 'Producción', 'La ve todo el mundo'],
    ['__own', 'Otra respuesta', undefined],
  ]);
  assert.equal(d.recommended, 'Staging (Recommended)');
  assert.equal(d.kind, 'build');
  assert.deepEqual(h.decide(d.interruptId, 'Producción'), [{ type: 'answer', id: 'q1', answers: [['Producción']] }]);
  assert.equal(h.world.decisions.length, 0);

  h.on({ type: 'question', question: prompt('q2') });
  assert.deepEqual(h.decide('q2/0', '__own', 'En mi servidor de casa'), [{ type: 'answer', id: 'q2', answers: [['En mi servidor de casa']] }]);
  h.on({ type: 'question', question: prompt('q3', [{ ...deploy, custom: false }]) });
  assert.ok(!h.world.decisions[0]!.options.some((o) => o.id === '__own'), 'only when the agent allows it');
});

test('the questions of one prompt are answered together; skipping one rejects the prompt', () => {
  const h = harness();
  h.on({ type: 'question', question: prompt('q1', [deploy, { header: 'Conquista', question: '¿Dominio?', options: [{ label: 'pac.dev' }, { label: 'pac.app' }] }]) });
  assert.deepEqual(h.world.decisions.map((d) => d.kind), ['build', 'conquest'], 'the header names the kind');
  assert.deepEqual(h.decide('q1/0', 'Staging (Recommended)'), []);
  assert.deepEqual(h.decide('q1/1', 'pac.dev'), [{ type: 'answer', id: 'q1', answers: [['Staging (Recommended)'], ['pac.dev']] }]);

  h.on({ type: 'question', question: prompt('q2', [deploy, deploy]) });
  h.decide('q2/0', null);
  assert.deepEqual(h.decide('q2/1', 'Producción'), [{ type: 'answer', id: 'q2', answers: null }], 'a skipped first one wins over a later answer');
});

test('questions and approvals of a unit travel in the same run', () => {
  const h = harness();
  h.on(busy('t1'));
  h.on({ type: 'approval', approval: approval('ap1') });
  h.on({ type: 'question', question: prompt('q1') });
  assert.equal(new Set(h.world.decisions.map((d) => d.runId)).size, 1);
  h.decide('ap1', 'once');
  assert.deepEqual(h.decide('q1/0', 'Producción').map((c) => c.type), ['approve', 'answer']);
});

test('after reconnecting, the pending list raises what is open and drops what is not', () => {
  const h = harness();
  h.on({ type: 'question', question: prompt('q1') });
  h.on({ type: 'approval', approval: approval('ap1') });
  h.on({ type: 'pending', questions: [prompt('q2')], approvals: [approval('ap1')] });
  assert.deepEqual(h.world.decisions.map((d) => d.interruptId).sort(), ['ap1', 'q2/0']);
  h.on({ type: 'pending', questions: [], approvals: [] });
  assert.equal(h.world.decisions.length, 0);
});

test('the bridge\'s own questions outlive the turn they came after', () => {
  const h = harness();
  h.on(busy('t1'));
  h.on(end('t1'));
  h.take(h.tr.ask(U, decisionInterrupt({ id: 'obra-1/1', question: '¿Contestas?', kind: 'build', options: [{ id: 'a', label: 'A' }] })));
  assert.equal(h.world.decisions.length, 1);
  h.on(busy('t2'));
  h.on(end('t2'));
  assert.deepEqual(h.world.decisions.map((d) => d.interruptId), ['obra-1/1'], 'still there');
});

test('after a restart, decisions left open in the log are closed', () => {
  const h = harness();
  h.on(busy('t1'));
  h.on({ type: 'approval', approval: approval('ap1') });
  const cleanup = closeStaleRuns(h.events, 't0');
  const world = [...h.events, ...cleanup].reduce(reduce, initialWorld());
  assert.equal(world.decisions.length, 0);
  assert.deepEqual(closeStaleRuns([...h.events, ...cleanup], 't1'), [], 'a second restart has nothing to close');
});

test('decision kinds read from the header, in Spanish or English', () => {
  assert.deepEqual(['Construir', 'Defensa', 'Conquista'].map(headerKind), ['build', 'defense', 'conquest']);
  assert.deepEqual(['Build', 'Defence', 'Defense', 'Conquest'].map(headerKind), ['build', 'defense', 'defense', 'conquest']);
});
