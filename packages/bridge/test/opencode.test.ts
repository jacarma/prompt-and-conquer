import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { openCodeHarness, readPermission, readQuestion, readTodos } from '../src/opencode.ts';
import type { HarnessEvent, HarnessStatus } from '../src/harness.ts';

/** A tiny OpenCode: the event stream, sessions, prompts and the pending lists. */
async function fakeOpenCode() {
  const streams = new Set<ServerResponse>();
  const requests: { method: string; path: string; body: unknown; auth?: string }[] = [];
  let sessions = 0;
  const state = {
    messages: [] as unknown[],
    questions: [] as unknown[],
    status: {} as Record<string, { type: string }>,
  };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const path = req.url ?? '/';
    requests.push({ method: req.method ?? '', path, body: body ? JSON.parse(body) : undefined, ...(req.headers.authorization ? { auth: req.headers.authorization } : {}) });
    const json = (v: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(v));
    if (path === '/event' || path === '/global/event') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ type: 'server.connected', properties: {} })}\n\n`);
      streams.add(res);
      req.on('close', () => streams.delete(res));
      return;
    }
    if (path === '/session' && req.method === 'POST') return json({ id: `ses_${++sessions}` });
    if (/\/prompt_async$/.test(path)) return void res.writeHead(204).end();
    if (/^\/session\/[^/]+\/message$/.test(path)) return json(state.messages);
    if (path === '/question') return json(state.questions);
    if (path === '/permission') return json([]);
    if (path === '/session/status') return json(state.status);
    if (/^\/(question|permission)\//.test(path)) return json(true);
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    state,
    // As /global/event sends them: each one wrapped, with its folder.
    emit: (type: string, properties: object) => { for (const s of streams) s.write(`data: ${JSON.stringify({ directory: '/workspace', payload: { id: 'evt_x', type, properties } })}\n\n`); },
    close: () => new Promise<void>((r) => { for (const s of streams) s.end(); server.closeAllConnections(); server.close(() => r()); }),
  };
}

const until = async (cond: () => boolean, what: string) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(cond(), `timed out waiting for ${what}`);
};

test('a whole turn: busy, tools, steps, a question, and its last words', async () => {
  const oc = await fakeOpenCode();
  const file = join(mkdtempSync(join(tmpdir(), 'pac-oc-')), 'opencode.json');
  const h = openCodeHarness({ url: oc.url, password: 'pw', model: 'deepseek/deepseek-flash', file });
  const events: HarnessEvent[] = [];
  const statuses: HarnessStatus[] = [];
  h.start({ event: (e) => events.push(e), status: (s) => statuses.push(s) });
  try {
    await until(() => statuses.some((s) => s.state === 'connected'), 'the stream');
    await h.call({ type: 'send', unit: 'agente', text: 'Encargo nuevo: una lista', fresh: true });
    const prompt = oc.requests.find((r) => r.path === '/session/ses_1/prompt_async');
    assert.deepEqual(prompt?.body, { model: { providerID: 'deepseek', modelID: 'deepseek-flash' }, parts: [{ type: 'text', text: 'Encargo nuevo: una lista' }] });
    assert.equal(prompt?.auth, `Basic ${Buffer.from('opencode:pw').toString('base64')}`);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).sessions, { agente: 'ses_1' }, 'which session is whose survives a restart');

    oc.emit('session.status', { sessionID: 'ses_1', status: { type: 'busy' } });
    oc.emit('message.part.updated', { sessionID: 'ses_1', time: 1, part: { id: 'prt_1', sessionID: 'ses_1', type: 'tool', callID: 'call_1', tool: 'write', state: { status: 'running', input: { filePath: '/workspace/index.html' } } } });
    oc.emit('message.part.updated', { sessionID: 'ses_1', time: 2, part: { id: 'prt_1', sessionID: 'ses_1', type: 'tool', callID: 'call_1', tool: 'write', state: { status: 'running', input: { filePath: '/workspace/index.html' } } } });
    oc.emit('message.part.updated', { sessionID: 'ses_1', time: 3, part: { id: 'prt_1', sessionID: 'ses_1', type: 'tool', callID: 'call_1', tool: 'write', state: { status: 'completed' } } });
    oc.emit('todo.updated', { sessionID: 'ses_1', todos: [{ content: 'HTML', status: 'completed', priority: 'high' }, { content: 'Estilos', status: 'in_progress', priority: 'high' }, { content: 'Nada', status: 'cancelled', priority: 'low' }] });
    oc.emit('question.asked', { id: 'que_1', sessionID: 'ses_1', questions: [{ question: '¿Color?', header: 'Build', options: [{ label: 'Azul', description: 'frío' }] }] });
    oc.emit('question.replied', { sessionID: 'ses_1', requestID: 'que_1', answers: [['Azul']] });
    oc.state.messages = [
      { info: { role: 'user' }, parts: [{ type: 'text', text: 'Encargo' }] },
      { info: { role: 'assistant' }, parts: [{ type: 'tool' }, { type: 'text', text: 'PLAN: Lista\n- Añadir' }] },
    ];
    oc.emit('session.idle', { sessionID: 'ses_1' });
    await until(() => events.some((e) => e.type === 'turn_end'), 'the turn end');

    assert.deepEqual(events.filter((e) => e.type !== 'pending').map((e) => e.type), ['busy', 'tool', 'tool', 'steps', 'question', 'settled', 'turn_end']);
    const [busy, start] = [events.find((e) => e.type === 'busy'), events.find((e) => e.type === 'tool')];
    assert.deepEqual(busy, { type: 'busy', unit: 'agente', turn: 'ses_1:1' });
    assert.deepEqual(start, { type: 'tool', unit: 'agente', turn: 'ses_1:1', id: 'call_1', name: 'write', args: { filePath: '/workspace/index.html' }, phase: 'start' });
    assert.deepEqual(events.find((e) => e.type === 'steps'), { type: 'steps', unit: 'agente', steps: [{ step: 'HTML', status: 'completed' }, { step: 'Estilos', status: 'in_progress' }] });
    assert.deepEqual(events.find((e) => e.type === 'turn_end'), { type: 'turn_end', unit: 'agente', turn: 'ses_1:1', state: 'final', text: 'PLAN: Lista\n- Añadir' });

    // The next message goes on in the same session; a fresh one starts another.
    await h.call({ type: 'send', unit: 'agente', text: 'Adelante' });
    assert.ok(oc.requests.some((r) => r.path === '/session/ses_1/prompt_async' && (r.body as { parts: { text: string }[] }).parts[0]!.text === 'Adelante'));
    await h.call({ type: 'send', unit: 'agente', text: 'Otro encargo', fresh: true });
    assert.ok(oc.requests.some((r) => r.path === '/session/ses_2/prompt_async'));

    await h.call({ type: 'answer', id: 'que_9', answers: [['Azul'], ['Mi texto']] });
    await h.call({ type: 'answer', id: 'que_8', answers: null });
    await h.call({ type: 'approve', id: 'per_1', reply: 'always' });
    assert.deepEqual(oc.requests.filter((r) => /^\/(question|permission)\//.test(r.path)).map((r) => [r.path, r.body]), [
      ['/question/que_9/reply', { answers: [['Azul'], ['Mi texto']] }],
      ['/question/que_8/reject', {}],
      ['/permission/per_1/reply', { reply: 'always' }],
    ]);
  } finally {
    h.stop();
    await oc.close();
  }
});

test('errors end the turn with their reason; other sessions and subagents are told apart', async () => {
  const oc = await fakeOpenCode();
  const h = openCodeHarness({ url: oc.url });
  const events: HarnessEvent[] = [];
  let up = false;
  h.start({ event: (e) => events.push(e), status: (s) => { up = s.state === 'connected'; } });
  try {
    await until(() => up, 'the stream');
    await h.call({ type: 'send', unit: 'agente', text: 'Hola', fresh: true });
    oc.emit('session.status', { sessionID: 'ses_99', status: { type: 'busy' } });
    oc.emit('session.created', { sessionID: 'ses_sub', info: { id: 'ses_sub', parentID: 'ses_1' } });
    oc.emit('session.status', { sessionID: 'ses_1', status: { type: 'busy' } });
    oc.emit('message.part.updated', { sessionID: 'ses_sub', time: 1, part: { id: 'p', sessionID: 'ses_sub', type: 'tool', callID: 'sub_1', tool: 'bash', state: { status: 'running', input: { command: 'ls' } } } });
    oc.emit('session.error', { sessionID: 'ses_1', error: { name: 'APIError', data: { message: 'Saldo insuficiente' } } });
    oc.emit('session.idle', { sessionID: 'ses_1' });
    await until(() => events.some((e) => e.type === 'turn_end'), 'the turn end');
    const busy = events.filter((e) => e.type === 'busy');
    assert.equal(busy.length, 1, 'a session that isn\'t ours is not our turn');
    assert.deepEqual(events.find((e) => e.type === 'tool'), { type: 'tool', unit: 'agente', turn: 'ses_1:1', id: 'sub_1', name: 'bash', args: { command: 'ls' }, phase: 'start' }, 'a subagent\'s work shows on its unit');
    assert.deepEqual(events.find((e) => e.type === 'turn_end'), { type: 'turn_end', unit: 'agente', turn: 'ses_1:1', state: 'error', error: 'Saldo insuficiente' });
  } finally {
    h.stop();
    await oc.close();
  }
});

test('after a restart, a turn that ended while away still ends, and what is pending comes back', async () => {
  const oc = await fakeOpenCode();
  const file = join(mkdtempSync(join(tmpdir(), 'pac-oc-')), 'opencode.json');
  const first = openCodeHarness({ url: oc.url, file });
  // Started, then the bridge went away before the turn ended.
  await first.call({ type: 'send', unit: 'agente', text: 'Hola', fresh: true });
  oc.state.messages = [{ info: { role: 'assistant' }, parts: [{ type: 'text', text: 'CONSTRUIDO: hecho' }] }];
  oc.state.status = {};
  oc.state.questions = [{ id: 'que_1', sessionID: 'ses_1', questions: [{ question: '¿Sí?', header: 'Build', options: [{ label: 'Sí' }] }] }];
  const realNow = Date.now;
  Date.now = () => realNow() + 60_000; // the message went out long ago
  const events: HarnessEvent[] = [];
  const again = openCodeHarness({ url: oc.url, file });
  again.start({ event: (e) => events.push(e), status: () => {} });
  try {
    await until(() => events.some((e) => e.type === 'turn_end') && events.some((e) => e.type === 'pending'), 'the catch-up');
    assert.deepEqual(events.find((e) => e.type === 'turn_end'), { type: 'turn_end', unit: 'agente', turn: 'ses_1:0', state: 'final', text: 'CONSTRUIDO: hecho' });
    const pending = events.find((e) => e.type === 'pending');
    assert.deepEqual(pending?.type === 'pending' && pending.questions.map((q) => [q.id, q.unit]), [['que_1', 'agente']]);
  } finally {
    Date.now = realNow;
    again.stop();
    await oc.close();
  }
});

test('OpenCode requests read into the harness\'s terms', () => {
  assert.equal(readQuestion({ id: 'que_1', questions: [] }, 'u'), undefined, 'no questions, nothing to ask');
  assert.deepEqual(readQuestion({ id: 'que_1', questions: [{ question: '¿A?', header: 'H', options: [{ label: 'x' }, { nope: 1 }], custom: false, multiple: true }] }, 'u'), {
    id: 'que_1', unit: 'u', questions: [{ header: 'H', question: '¿A?', options: [{ label: 'x' }], multiple: true, custom: false }],
  });
  assert.equal(readPermission({ id: 'per_1', permission: 'bash', patterns: [], metadata: { command: 'rm -rf node_modules' } }, 'u')?.question, 'It wants to run: rm -rf node_modules');
  assert.equal(readPermission({ id: 'per_2', permission: 'external_directory', patterns: ['/tmp/*'], metadata: {} }, 'u')?.question, 'It wants to touch something outside the project: /tmp/*');
  assert.equal(readPermission({ id: 'per_3', permission: 'doom_loop', patterns: [], metadata: {} }, 'u')?.kind, 'defense');
  assert.deepEqual(readTodos([{ content: ' a ', status: 'weird' }, { status: 'pending' }]), [{ step: 'a', status: 'pending' }]);
});
