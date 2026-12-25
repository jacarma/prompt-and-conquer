import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answer, initialWorld, reduce } from '@pac/protocol';
import type { AguiEvent, WorldState } from '@pac/protocol';
import { Translator, toolActivity } from '../src/translate.ts';
import type { HarnessCall } from '../src/harness.ts';
import { Orders, classify, readBuilt, readPlan } from '../src/orders.ts';
import type { Step } from '../src/orders.ts';
import { setBridgeLang } from '../src/lang.ts';

const S = 'agente';

/** Orders + translator wired to a world state, as main.ts and the client do. */
function harness(opts: { file?: string; head?: () => string | undefined } = {}) {
  const tr = new Translator();
  let sha: string | undefined = 'c0';
  const orders = new Orders({
    translator: tr,
    ...(opts.file ? { file: opts.file } : {}),
    repo: {
      url: '/repo',
      head: async () => (opts.head ? opts.head() : sha),
      changes: async (since) => (sha && sha !== since ? [{ id: sha, message: 'Añadir la lista', lines: 320 }] : []),
      webUrl: (base, head) => `http://localhost:3000/agente/proyecto/compare/${base}...${head}`,
    },
    newId: () => '1',
    player: 'Javi',
    later: (s) => take(s),
  });
  let world: WorldState = initialWorld();
  const calls: HarnessCall[] = [];
  const take = (s: Step | AguiEvent[]) => {
    const events = Array.isArray(s) ? s : s.events;
    if (!Array.isArray(s)) calls.push(...s.calls);
    for (const e of events) world = reduce(world, e);
  };
  let run = 0;
  return {
    orders,
    take: (e: AguiEvent) => take([e]),
    calls,
    get world() { return world; },
    set head(v: string | undefined) { sha = v; },
    order(text: string, moduleId?: string) {
      const r = orders.create(S, text, moduleId);
      if ('busy' in r || 'unknown' in r) return r;
      take(r);
      return r;
    },
    /** The agent works a turn and ends it saying `text`. */
    async turn(text: string) {
      const turn = `t${++run}`;
      take(tr.event({ type: 'busy', unit: S, turn }));
      take(tr.event({ type: 'turn_end', unit: S, turn, state: 'final', text }));
      take(await orders.turnEnded({ unit: S, state: 'final', text }));
      await orders.designing;
    },
    async decide(choice: string | null, text?: string) {
      const d = world.decisions[0];
      assert.ok(d, 'a decision is open');
      const res = answer(world, d.interruptId, choice, text);
      world = res.state;
      assert.ok(res.resume);
      const out = tr.resume(res.resume);
      take(out.events);
      for (const a of out.local) take(await orders.answer(a));
    },
    lastMessage: () => {
      const c = calls.at(-1);
      return c?.type === 'send' ? c.text : undefined;
    },
  };
}

const PLAN = 'Vale, lo tengo claro.\n\n**PLAN:** Lista de la compra\n- Añadir y tachar productos\n- Se guarda en localStorage';

test('an order: the site at once, the plan starts the building, done only with a new commit', async () => {
  const h = harness();
  h.order('Una lista de la compra');
  assert.match(h.lastMessage()!, /New order from Javi: «Una lista de la compra»/);
  assert.match(h.lastMessage()!, /The project's repo: \/repo \(branch main\)/);
  assert.deepEqual(h.calls.at(-1), { type: 'send', unit: S, text: h.lastMessage(), fresh: true }, 'each order in a conversation of its own');
  const site = h.world.modules['obra-1']!;
  assert.deepEqual([site.name, site.status], ['Una lista de la compra', 'planned'], 'the site is there while they talk');
  assert.deepEqual(h.world.agents[S]?.tile, site.tile, 'and the drone goes to it');

  await h.turn(PLAN);
  assert.equal(h.world.decisions.length, 0, 'no «are you sure?»: the plan starts the building');
  const m = h.world.modules['obra-1']!;
  assert.deepEqual([m.name, m.kind, m.status], ['Lista de la compra', 'web', 'building']);
  assert.match(m.report?.plan ?? '', /localStorage/, 'tapping the site shows the plan');
  assert.deepEqual(h.world.agents[S]?.tile, m.tile, 'the drone goes to the site');
  assert.match(h.lastMessage()!, /Go ahead with «Lista de la compra»/);

  await h.turn('CONSTRUIDO: listo');
  assert.equal(h.world.modules['obra-1']?.progress, 0, 'no made-up percentage');
  assert.notEqual(h.world.modules['obra-1']?.status, 'done', 'no new commit: not built');
  assert.match(h.lastMessage()!, /has no new commits/);

  h.head = 'c1';
  await h.turn('CONSTRUIDO: index.html con la lista; ábrelo en el navegador.');
  assert.equal(h.world.modules['obra-1']?.status, 'done');
  assert.deepEqual(h.world.modules['obra-1']?.report, {
    plan: '- Añadir y tachar productos\n- Se guarda en localStorage',
    summary: 'index.html con la lista; ábrelo en el navegador.',
    changes: [{ id: 'c1', message: 'Añadir la lista' }],
    url: 'http://localhost:3000/agente/proyecto/compare/c0...c1',
    design: { base: 'shop', emblem: 'none', facade: 'none', size: 2 },
  });
  assert.ok(h.world.log.some((l) => /built: index\.html/.test(l)), h.world.log.join(' / '));
  assert.equal(h.world.agents[S]?.activity, 'At the camp');
});

test('the agent\'s step list is the progress, and the step it is on shows on the unit', async () => {
  const h = harness();
  h.order('Una lista de la compra');
  await h.turn(PLAN);
  assert.match(h.lastMessage()!, /task list/, 'the agent is asked to keep one');
  assert.equal((h.calls.at(-1) as { fresh?: boolean }).fresh, undefined, 'building goes on in the same conversation');
  const step = h.orders.steps(S, [
    { step: 'Estructura HTML', status: 'completed' },
    { step: 'Guardar en localStorage', status: 'in_progress' },
    { step: 'Estilos', status: 'pending' },
    { step: '  ', status: 'pending' },
    { step: 'Commit y push', status: 'pending' },
  ]);
  for (const e of step.events) h.take(e);
  const m = h.world.modules['obra-1']!;
  assert.equal(m.progress, 25);
  assert.equal(m.report?.steps?.length, 4);
  assert.equal(h.world.agents[S]?.activity?.split('\n')[0], 'Step 2/4 · Guardar en localStorage');
  assert.deepEqual(h.orders.steps(S, []).events, [], 'an empty list changes nothing');
});

test('improving a building: the unit works on it, it keeps its name and look, and its changes add up', async () => {
  const h = harness();
  h.order('Una lista de la compra');
  await h.turn(PLAN);
  h.head = 'c1';
  await h.turn('CONSTRUIDO: la lista');
  const tile = h.world.modules['obra-1']!.tile;

  assert.ok('unknown' in h.orders.create(S, 'x', 'no-existe'));
  h.order('Que se pueda compartir', 'obra-1');
  assert.deepEqual(Object.keys(h.world.modules), ['obra-1'], 'no new site');
  assert.deepEqual(h.world.agents[S]?.tile, tile, 'the drone goes back to the building');
  assert.match(h.lastMessage()!, /Improvement to «Lista de la compra»/);
  assert.match(h.lastMessage()!, /What was said when it was finished: la lista/);
  assert.match(h.lastMessage()!, /«Que se pueda compartir»/);

  await h.turn('PLAN: Compartir la lista\n- Un enlace para compartir');
  const m = h.world.modules['obra-1']!;
  assert.deepEqual([m.name, m.status], ['Lista de la compra', 'done'], 'same name, still standing');
  assert.equal(m.report?.plan, '- Un enlace para compartir');

  h.head = 'c2';
  await h.turn('CONSTRUIDO: ahora se comparte');
  const r = h.world.modules['obra-1']!.report!;
  assert.equal(r.summary, 'ahora se comparte');
  assert.deepEqual(r.changes?.map((c) => c.id), ['c2', 'c1'], 'the improvement\'s commits, then the original ones');
  assert.ok(h.world.log.some((l) => /«Lista de la compra» improved/.test(l)));
});

test('the architect designs the building when it starts; it grows with the lines; an improvement keeps its body', async () => {
  const h = harness();
  h.order('Un temporizador pomodoro en una página web');
  await h.turn('PLAN: Pomodoro\n- 25/5 con descansos');
  assert.deepEqual(h.world.modules['obra-1']?.report?.design, { base: 'shop', emblem: 'tomato', facade: 'clock', size: 1 });
  h.head = 'c1';
  await h.turn('CONSTRUIDO: hecho');
  assert.equal(h.world.modules['obra-1']?.report?.design?.size, 2, '320 lines: a size-2 building');
  assert.equal(h.world.modules['obra-1']?.report?.changes?.[0]?.message, 'Añadir la lista', 'line counts stay in the bridge');

  h.order('Que tenga estadísticas semanales', 'obra-1');
  await h.turn('PLAN: Estadísticas\n- Gráfica semanal');
  assert.equal(h.world.modules['obra-1']?.report?.design?.base, 'shop', 'same building, same body');
  h.head = 'c2';
  await h.turn('CONSTRUIDO: con estadísticas');
  assert.equal(h.world.modules['obra-1']?.report?.design?.size, 3, '640 lines in all: it grew');
});

test('discarding an order while talking takes its site off the map', async () => {
  const h = harness();
  h.order('Algo con usuarios');
  await h.turn('¿Con Google o con email?');
  assert.equal(h.world.decisions[0]?.moduleId, 'obra-1', 'the question belongs to the site');
  await h.decide('discard');
  assert.deepEqual(Object.keys(h.world.modules), []);
  assert.equal(h.world.agents[S]?.activity, 'At the camp');
  assert.equal(h.orders.active(S), undefined, 'a new order can start');
});

test('a turn that ends with a question in prose becomes a decision to reply to', async () => {
  const h = harness();
  h.order('Una API de tareas');
  await h.turn('¿La quieres en Node o en Python?');
  assert.equal(h.world.decisions[0]?.question, '¿La quieres en Node o en Python?');
  await h.decide('reply', 'Node');
  assert.match(h.lastMessage()!, /^Node\n\n\(The player reads English/);
  await h.turn(PLAN);
  assert.equal(h.world.modules['obra-1']?.kind, 'api', 'the order text decides the shape too');
});

test('one order at a time per agent', () => {
  const h = harness();
  h.order('Una landing');
  const r = h.orders.create(S, 'Otra cosa');
  assert.ok('busy' in r);
});

test('orders and their open decisions survive a restart', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'pac-orders-')), 'orders.json');
  const h = harness({ file });
  h.order('Una lista de la compra');
  await h.turn('¿Para cuántas personas?');
  const again = new Orders({ translator: new Translator(), file });
  const events = again.reopen();
  const world = events.reduce(reduce, initialWorld());
  assert.equal(world.decisions[0]?.question, '¿Para cuántas personas?');
  assert.deepEqual(world.agents[S]?.tile, h.world.modules['obra-1']?.tile, 'the drone is back at the site');
});

test('plans and endings are read through markdown', () => {
  assert.deepEqual(readPlan('x\n## PLAN: Tienda online\n- pagos'), { name: 'Tienda online', plan: '- pagos', parts: [] });
  assert.equal(readPlan('sin plan'), undefined);
  assert.equal(readBuilt('Hecho.\n**CONSTRUIDO:** la web está en main'), 'la web está en main');
  assert.equal(readBuilt('Done.\nBUILT: the page is on main'), 'the page is on main', 'in English too');
  assert.equal(classify('cobrar con Stripe'), 'payments');
  assert.equal(toolActivity('write', { path: '/workspace/proyecto/index.html' }), 'Writing index.html');
  assert.equal(toolActivity('exec', { command: 'npm test -- --watch=false\nmás' }), 'Running: npm test -- --watch=false');
  assert.equal(classify('pantalla de login'), 'auth');
  assert.equal(classify('Componente para elegir una fecha. Cuando el usuario elige un año, se anima'), 'web', '«usuario» is not auth');
  assert.equal(classify('Guardar las notas en SQLite'), 'data');
  assert.equal(classify('Un temporizador pomodoro en una página web', 'Pitido y notificación del navegador'), 'web', '«notificación» is not CI');
  assert.equal(classify('Una API de tareas'), 'api');
  assert.equal(classify('algo', 'con una rapidez enorme'), 'web', '«rapidez» is not an API');
});

test('a message that never arrived, or an agent no longer on the order, asks to try again', async () => {
  const h = harness();
  h.order('Una lista de la compra');
  const first = h.lastMessage();
  for (const e of h.orders.undelivered(S, 'timeout').events) h.take(e);
  assert.match(h.world.decisions[0]?.question ?? '', /didn't reach the agent \(timeout\)/);
  await h.decide('retry');
  assert.deepEqual(h.calls.at(-1), { type: 'send', unit: S, text: first, fresh: true }, 'the same message, again in a fresh conversation');

  for (const e of h.orders.undelivered(S).events) h.take(e);
  assert.match(h.world.decisions[0]?.question ?? '', /isn't working on «Una lista de la compra»/);
  await h.decide('discard');
  assert.equal(h.orders.active(S), undefined);
});

test('a building under way can be abandoned, which stops the agent; a retry with nothing kept resends the order, not a bare «go on»', async () => {
  const h = harness();
  h.order('Una lista de la compra');
  await h.turn(PLAN);
  await h.turn('Me he quedado sin ideas.');
  assert.deepEqual(h.world.decisions[0]?.options.map((o) => o.id), ['reply', 'continue', 'discard']);
  await h.decide('discard');
  assert.deepEqual(h.calls.at(-1), { type: 'abort', unit: S });
  assert.deepEqual(Object.keys(h.world.modules), []);

  // An order from before messages were kept.
  h.order('Una agenda');
  const o = h.orders.active(S)!;
  delete o.lastMessage;
  for (const e of h.orders.undelivered(S).events) h.take(e);
  await h.decide('retry');
  assert.match(h.lastMessage()!, /New order from Javi: «Una agenda»/);
  assert.equal((h.calls.at(-1) as { fresh?: boolean }).fresh, true);
});

test('a finished building whose version doesn\'t run in the port: its agent can fix it', async () => {
  const h = harness();
  h.order('Una lista de la compra');
  await h.turn(PLAN);
  h.head = 'c1';
  await h.turn('CONSTRUIDO: la lista');
  assert.deepEqual(h.orders.portFailed('otro', 'x').events, [], 'a version no building left');
  for (const e of h.orders.portFailed('c1', 'el servidor se paró al arrancar (1)', ['$ npm run start', 'Error: Cannot find module']).events) h.take(e);
  assert.match(h.world.decisions[0]?.question ?? '', /«Lista de la compra» doesn't start in the port/);
  assert.deepEqual(h.orders.portFailed('c1', 'x').events, [], 'asked once per version');
  await h.decide('fix');
  assert.match(h.lastMessage()!, /Improvement to «Lista de la compra»/);
  assert.match(h.lastMessage()!, /Cannot find module/, 'with what the port said');
  assert.equal(h.world.modules['obra-1']?.status, 'done', 'the building stays while it is fixed');

  const g = harness();
  g.order('Una agenda');
  await g.turn(PLAN);
  g.head = 'c1';
  await g.turn('CONSTRUIDO: hecho');
  for (const e of g.orders.portFailed('c1', 'falla').events) g.take(e);
  await g.decide('ignore');
  assert.equal(g.orders.active(S), undefined, 'left as it is');
  assert.equal(g.world.modules['obra-1']?.status, 'done');
});

test('a version stopped at the arch: the decision names the piece, and the fix keeps the check', async () => {
  const h = harness();
  h.order('Una lista de la compra');
  await h.turn(PLAN);
  h.head = 'c1';
  await h.turn('BUILT: la lista');
  for (const e of h.orders.portFailed('c1', '«tests» didn\'t pass at the arch', ['FAIL list.test.ts > adds an item'], 'tests').events) h.take(e);
  assert.match(h.world.decisions[0]?.question ?? '', /didn't pass the port's arch: «tests» failed/);
  await h.decide('fix');
  assert.match(h.lastMessage()!, /didn't pass «tests» at the port's arch/);
  assert.match(h.lastMessage()!, /FAIL list\.test\.ts/, 'with the log');
  assert.match(h.lastMessage()!, /never remove, skip or weaken a check or a test/);
});

test('the agent is told the player\'s language, once per message', async () => {
  setBridgeLang('es');
  try {
    const h = harness();
    h.order('Una agenda');
    const m = h.lastMessage()!;
    assert.match(m, /^\[Prompt & Conquer\] New order from/, 'the order itself is in English');
    assert.match(m, /\(The player reads Spanish: write your questions and their options, the plan, the steps and the summary in Spanish\. The PLAN:, PARTS: and BUILT: markers stay in English, exactly as written\.\)$/);
    assert.equal(m.match(/The player reads/g)?.length, 1);
  } finally {
    setBridgeLang('en');
  }
});
