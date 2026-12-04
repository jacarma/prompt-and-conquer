import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answer, initialWorld, reduce } from '@pac/protocol';
import type { AguiEvent, WorldState } from '@pac/protocol';
import { Translator, closeStaleRuns } from '../src/translate.ts';

const S = 'agent:main:main';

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
    gw: (name: string, payload: unknown) => take(tr.event(name, payload)),
    replay: (value: unknown) => take(tr.replay(value)),
    questions: (value: unknown) => take(tr.questions(value)),
    /** The player answers one decision; returns the Gateway calls, if the answer completed the run. */
    decide(interruptId: string, choice: string | null) {
      const res = answer(world, interruptId, choice);
      world = res.state;
      if (!res.resume) return [];
      const out = tr.resume(res.resume);
      take(out.events);
      return out.calls;
    },
  };
}

const chat = (runId: string, state: string, extra: object = {}) => ({ runId, sessionKey: S, seq: 1, state, ...extra });
const tool = (runId: string, phase: string, name: string, id: string) => ({ runId, seq: 1, ts: 0, stream: 'tool', data: { phase, name, toolCallId: id } });
const execApproval = (id: string, extra: object = {}) => ({
  id,
  urlPath: `/approvals/${id}`,
  createdAtMs: 1_000,
  expiresAtMs: Date.UTC(2026, 11, 3, 12),
  status: 'pending',
  presentation: { kind: 'exec', commandText: 'npm install left-pad', allowedDecisions: ['allow-once', 'allow-always', 'deny'], ...extra },
});
const pending = (approval: object) => ({ sessionKey: S, updatedAtMs: 1, phase: 'pending', approval });
const terminal = (approval: object, status = 'allowed') => ({ sessionKey: S, updatedAtMs: 2, phase: 'terminal', approval: { ...approval, status } });

test('a run starts, uses tools, and finishes', () => {
  const h = harness();
  h.gw('chat', chat('oc1', 'status'));
  h.gw('agent', tool('oc1', 'start', 'exec', 'call-1'));
  h.gw('agent', tool('oc1', 'result', 'exec', 'call-1'));
  h.gw('chat', chat('oc1', 'final'));
  assert.deepEqual(h.events.map((e) => e.type), ['RUN_STARTED', 'CUSTOM', 'TOOL_CALL_START', 'TOOL_CALL_END', 'RUN_FINISHED', 'CUSTOM']);
  assert.equal(Object.values(h.world.runs)[0]?.status, 'finished');
  assert.equal(h.world.agents[S]?.activity, 'En el campamento');
});

test('agent events without a session key are routed through the run', () => {
  const h = harness();
  h.gw('agent', tool('unknown-run', 'start', 'exec', 'c'));
  assert.equal(h.events.length, 0, 'nothing to route it to yet');
  h.gw('chat', chat('oc1', 'status'));
  h.gw('agent', tool('oc1', 'start', 'read', 'c1'));
  assert.equal(h.world.agents[S]?.activity, 'Leyendo código');
});

test('one unit per session, whatever agent id the chat events carry', () => {
  const h = harness();
  h.gw('question.requested', askRecord('q1', [deployQuestion]));
  h.gw('chat', chat('oc1', 'status', { agentId: 'main' }));
  h.gw('agent', tool('oc1', 'start', 'write', 'c1'));
  assert.deepEqual(Object.keys(h.world.agents), [S]);
  assert.equal(h.world.agents[S]?.activity, 'Esperando tu decisión');
});

test('an approval mid-run becomes a decision; answering it resolves it and the run goes on', () => {
  const h = harness();
  h.gw('chat', chat('oc1', 'status'));
  h.gw('session.approval', pending(execApproval('ap1', { warningText: 'Instala paquetes de npm' })));
  const d = h.world.decisions[0];
  assert.ok(d);
  assert.equal(d.question, 'Quiere ejecutar: npm install left-pad');
  assert.equal(d.risk, 'Instala paquetes de npm');
  assert.equal(d.kind, 'build');
  assert.deepEqual(d.options.map((o) => o.label), ['Permitir esta vez', 'Permitir siempre', 'Denegar']);
  assert.equal(d.expiresAt, '2026-12-03T12:00:00.000Z');
  assert.equal(h.world.agents[S]?.activity, 'Esperando tu decisión');

  const calls = h.decide('ap1', 'allow-once');
  assert.deepEqual(calls, [{ method: 'approval.resolve', params: { id: 'ap1', kind: 'exec', decision: 'allow-once' } }]);
  assert.equal(h.world.decisions.length, 0);

  const before = h.events.length;
  h.gw('agent', tool('oc1', 'start', 'exec', 'c2'));
  assert.ok(!h.events.slice(before).some((e) => e.type === 'RUN_STARTED'), 'the continuation is already open');
  h.gw('session.approval', terminal(execApproval('ap1')));
  assert.equal(h.events.at(-1)?.type, 'TOOL_CALL_START', 'the terminal event of an answered approval changes nothing');
  h.gw('chat', chat('oc1', 'final'));
  const runs = Object.values(h.world.runs);
  assert.deepEqual(runs.map((r) => r.status), ['interrupted', 'finished']);
});

test('approvals of one thread travel together and are resumed together', () => {
  const h = harness();
  h.gw('chat', chat('oc1', 'status'));
  h.gw('session.approval', pending(execApproval('ap1')));
  h.gw('session.approval', pending(execApproval('ap2', { commandText: 'git push' })));
  assert.deepEqual(h.world.decisions.map((d) => d.interruptId), ['ap1', 'ap2']);
  assert.equal(new Set(h.world.decisions.map((d) => d.runId)).size, 1);
  assert.deepEqual(h.decide('ap1', 'allow-once'), [], 'no partial resumes');
  const calls = h.decide('ap2', null);
  assert.deepEqual(calls, [
    { method: 'approval.resolve', params: { id: 'ap1', kind: 'exec', decision: 'allow-once' } },
    { method: 'approval.resolve', params: { id: 'ap2', kind: 'exec', decision: 'deny' } },
  ]);
});

test('a choice the approval does not allow is sent as deny', () => {
  const h = harness();
  h.gw('chat', chat('oc1', 'status'));
  h.gw('session.approval', pending(execApproval('ap1', { allowedDecisions: ['allow-once', 'deny'] })));
  assert.deepEqual(h.world.decisions[0]?.options.map((o) => o.id), ['allow-once', 'deny']);
  const out = h.tr.resume({ threadId: S, runId: h.world.decisions[0]!.runId, resume: [{ interruptId: 'ap1', status: 'resolved', payload: { choice: 'allow-always' } }] });
  assert.deepEqual(out.calls, [{ method: 'approval.resolve', params: { id: 'ap1', kind: 'exec', decision: 'deny' } }]);
});

test('an approval settled elsewhere takes its decision off the map', () => {
  const h = harness();
  h.gw('chat', chat('oc1', 'status'));
  h.gw('session.approval', pending(execApproval('ap1')));
  h.gw('session.approval', terminal(execApproval('ap1'), 'expired'));
  assert.equal(h.world.decisions.length, 0);
  assert.equal(h.world.agents[S]?.activity, 'Trabajando');
});

test('a resume for a run that is no longer waiting is rejected', () => {
  const h = harness();
  h.gw('chat', chat('oc1', 'status'));
  h.gw('session.approval', pending(execApproval('ap1')));
  const runId = h.world.decisions[0]!.runId;
  h.gw('session.approval', terminal(execApproval('ap1'), 'denied'));
  const out = h.tr.resume({ threadId: S, runId, resume: [{ interruptId: 'ap1', status: 'resolved', payload: { choice: 'allow-once' } }] });
  assert.deepEqual(out.calls, []);
  assert.equal(out.events[0]?.type, 'RUN_ERROR');
});

test('an approval with no run in sight gets a run of its own, closed once settled', () => {
  const h = harness();
  h.gw('session.approval', pending(execApproval('ap1')));
  assert.equal(h.world.decisions.length, 1);
  h.decide('ap1', 'deny');
  assert.equal(h.world.decisions.length, 0);
  assert.ok(Object.values(h.world.runs).every((r) => r.status !== 'running'), 'nothing left running');
});

test('the run ending while a decision is open clears it', () => {
  const h = harness();
  h.gw('chat', chat('oc1', 'status'));
  h.gw('session.approval', pending(execApproval('ap1')));
  h.gw('chat', chat('oc1', 'error', { errorMessage: 'rate limit' }));
  assert.equal(h.world.decisions.length, 0);
  assert.match(h.world.log.at(-1) ?? '', /rate limit/);
});

test('a new run on the thread closes the previous one', () => {
  const h = harness();
  h.gw('chat', chat('oc1', 'status'));
  h.gw('chat', chat('oc2', 'status'));
  assert.deepEqual(Object.values(h.world.runs).map((r) => r.status), ['finished', 'running']);
});

test('the approval replay on (re)subscribe raises what is pending and drops what is not', () => {
  const h = harness();
  h.replay({ sessionKey: S, updatedAtMs: 1, approvals: [execApproval('ap1'), execApproval('ap2')], truncated: false });
  assert.deepEqual(h.world.decisions.map((d) => d.interruptId), ['ap1', 'ap2']);
  h.replay({ sessionKey: S, updatedAtMs: 2, approvals: [execApproval('ap2')], truncated: false });
  assert.deepEqual(h.world.decisions.map((d) => d.interruptId), ['ap2']);
  h.replay({ sessionKey: S, updatedAtMs: 3, approvals: [], truncated: true });
  assert.deepEqual(h.world.decisions.map((d) => d.interruptId), ['ap2'], 'a truncated replay proves nothing');
  h.replay({ sessionKey: S, updatedAtMs: 4, approvals: [], truncated: false });
  assert.equal(h.world.decisions.length, 0);
});

test('actions that leave the sandbox are conquest', () => {
  const h = harness();
  h.gw('session.approval', pending(execApproval('ap1', { scope: { kind: 'external-post', target: 'reddit', visibility: 'public' } })));
  h.gw('session.approval', pending({
    ...execApproval('ap2'),
    presentation: { kind: 'plugin', title: 'Enviar correo', description: 'A 3 destinatarios', severity: 'warning', scope: { kind: 'message-send', target: 'email', recipientCount: 3, audience: 'external' }, allowedDecisions: ['allow-once', 'deny'] },
  }));
  h.gw('session.approval', pending(execApproval('ap3', { scope: { kind: 'message-send', target: 'slack', recipientCount: 1, audience: 'internal' } })));
  assert.deepEqual(h.world.decisions.map((d) => d.kind), ['conquest', 'conquest', 'build']);
  assert.equal(h.world.decisions[1]?.question, 'Enviar correo');
  assert.equal(h.world.decisions[1]?.risk, 'A 3 destinatarios');
});

test('malformed payloads are ignored', () => {
  const tr = new Translator();
  for (const [name, payload] of [
    ['chat', null], ['chat', { runId: 'r' }], ['chat', { runId: 'r', sessionKey: S, state: 'weird' }],
    ['agent', { runId: 'r', stream: 'tool' }], ['session.approval', pending({ id: 'x', presentation: { kind: 'exec' } })],
    ['session.approval', pending(execApproval('x', { allowedDecisions: [] }))], ['tick', {}],
  ] as const) {
    assert.deepEqual(tr.event(name, payload), [], `${name} ${JSON.stringify(payload)}`);
  }
  assert.deepEqual(tr.replay({ approvals: 'no' }), []);
});

test('after a restart, decisions left open in the log are closed', () => {
  const h = harness();
  h.gw('chat', chat('oc1', 'status'));
  h.gw('session.approval', pending(execApproval('ap1')));
  const cleanup = closeStaleRuns(h.events, 't0');
  const world = [...h.events, ...cleanup].reduce(reduce, initialWorld());
  assert.equal(world.decisions.length, 0);
  assert.deepEqual(closeStaleRuns([...h.events, ...cleanup], 't1'), [], 'a second restart has nothing to close');
});

const askRecord = (id: string, questions: object[], extra: object = {}) => ({
  id,
  questions,
  sessionKey: S,
  runId: 'oc1',
  createdAtMs: 1,
  expiresAtMs: Date.UTC(2026, 11, 3, 13),
  status: 'pending',
  ...extra,
});
const deployQuestion = {
  questionId: 'deploy_target',
  header: 'Construir',
  question: '¿Dónde despliego la landing?',
  options: [
    { label: 'Staging (Recommended)', description: 'Sin riesgo' },
    { label: 'Producción', description: 'La ve todo el mundo' },
  ],
};

test('an ask_user question becomes a decision; the answer goes back with question.resolve', () => {
  const h = harness();
  h.gw('chat', chat('oc1', 'status'));
  h.gw('question.requested', askRecord('q1', [deployQuestion]));
  const d = h.world.decisions[0];
  assert.ok(d);
  assert.equal(d.question, '¿Dónde despliego la landing?');
  assert.deepEqual(d.options.map((o) => [o.id, o.label, o.detail]), [
    ['Staging (Recommended)', 'Staging', 'Sin riesgo'],
    ['Producción', 'Producción', 'La ve todo el mundo'],
  ]);
  assert.equal(d.recommended, 'Staging (Recommended)');
  assert.equal(d.kind, 'build');
  assert.equal(d.expiresAt, '2026-12-03T13:00:00.000Z');

  const calls = h.decide(d.interruptId, 'Producción');
  assert.deepEqual(calls, [{ method: 'question.resolve', params: { id: 'q1', answers: { answers: { deploy_target: ['Producción'] } } } }]);
  assert.equal(h.world.decisions.length, 0);
  h.gw('question.resolved', { id: 'q1', status: 'answered', answers: { answers: { deploy_target: ['Producción'] } } });
  assert.equal(h.world.decisions.length, 0);
});

test('the questions of one prompt are answered together; skipping one skips the prompt', () => {
  const h = harness();
  h.gw('question.requested', askRecord('q1', [deployQuestion, { ...deployQuestion, questionId: 'domain', header: 'Conquista', question: '¿Dominio?', options: [{ label: 'pac.dev' }, { label: 'pac.app' }] }]));
  assert.deepEqual(h.world.decisions.map((d) => d.kind), ['build', 'conquest'], 'the header names the kind');
  const [a, b] = h.world.decisions;
  assert.deepEqual(h.decide(a!.interruptId, 'Staging (Recommended)'), []);
  assert.deepEqual(h.decide(b!.interruptId, 'pac.dev'), [
    { method: 'question.resolve', params: { id: 'q1', answers: { answers: { deploy_target: ['Staging (Recommended)'], domain: ['pac.dev'] } } } },
  ]);

  h.gw('question.requested', askRecord('q2', [deployQuestion, { ...deployQuestion, questionId: 'other' }]));
  const [c, e] = h.world.decisions;
  h.decide(c!.interruptId, 'Producción');
  assert.deepEqual(h.decide(e!.interruptId, null), [{ method: 'question.resolve', params: { id: 'q2', cancel: true } }]);
});

test('questions and approvals of a thread travel in the same run', () => {
  const h = harness();
  h.gw('chat', chat('oc1', 'status'));
  h.gw('session.approval', pending(execApproval('ap1')));
  h.gw('question.requested', askRecord('q1', [deployQuestion]));
  assert.equal(new Set(h.world.decisions.map((d) => d.runId)).size, 1);
  h.decide('ap1', 'allow-once');
  const calls = h.decide('q1/deploy_target', 'Staging (Recommended)');
  assert.deepEqual(calls.map((c) => c.method), ['approval.resolve', 'question.resolve']);
});

test('a question answered elsewhere, or expired, leaves the map', () => {
  const h = harness();
  h.gw('chat', chat('oc1', 'status'));
  h.gw('question.requested', askRecord('q1', [deployQuestion]));
  h.gw('question.resolved', { id: 'q1', status: 'expired' });
  assert.equal(h.world.decisions.length, 0);
});

test('questions without a session key follow their run', () => {
  const h = harness();
  h.gw('chat', chat('oc1', 'status'));
  h.gw('question.requested', askRecord('q1', [deployQuestion], { sessionKey: undefined }));
  assert.equal(h.world.decisions[0]?.threadId, S);
});

test('secrets, forms and free text are left to OpenClaw, with a notice', () => {
  const h = harness();
  h.gw('question.requested', askRecord('q1', [{ ...deployQuestion, isSecret: true }]));
  h.gw('question.requested', askRecord('q1', [{ ...deployQuestion, isSecret: true }]));
  h.gw('question.requested', askRecord('q2', [{ ...deployQuestion, options: [] }]));
  assert.equal(h.world.decisions.length, 0);
  assert.equal(h.world.log.filter((l) => l.includes('contestar en OpenClaw')).length, 2, 'once per prompt');
});

test('question.list after reconnecting raises what is pending and drops what is not', () => {
  const h = harness();
  h.gw('question.requested', askRecord('q1', [deployQuestion]));
  h.questions({ questions: [askRecord('q2', [deployQuestion]), askRecord('q3', [deployQuestion], { status: 'answered' })] });
  assert.deepEqual(h.world.decisions.map((d) => d.interruptId), ['q2/deploy_target']);
});
