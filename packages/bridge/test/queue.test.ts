import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialWorld, reduce } from '@pac/protocol';
import type { AguiEvent, WorldState } from '@pac/protocol';
import { Translator } from '../src/translate.ts';
import type { HarnessCall } from '../src/harness.ts';
import { Orders } from '../src/orders.ts';
import type { Step } from '../src/orders.ts';

/** Two drones, a queue, and a world built from what comes out (as main.ts does, draining after each step). */
function colony(units = ['a', 'b']) {
  const tr = new Translator();
  let n = 0, sha = 'c0';
  const orders = new Orders({
    translator: tr,
    units: () => units,
    repo: { url: '/repo', head: async () => sha, changes: async () => [] },
    newId: () => String(++n),
  });
  let world: WorldState = initialWorld();
  const calls: HarnessCall[] = [];
  const apply = (s: Step) => {
    for (const e of s.events) world = reduce(world, e as AguiEvent);
    calls.push(...s.calls);
    if (s.events.length || s.calls.length) {
      const next = orders.drain();
      if (next.events.length || next.calls.length) apply(next);
    }
  };
  return {
    orders, calls, units,
    get world() { return world; },
    set head(v: string) { sha = v; },
    order(text: string, moduleId?: string) {
      const r = orders.order(text, moduleId);
      assert.ok(!('unknown' in r));
      apply(r);
      return r;
    },
    /** `unit` ends a turn saying `text`. */
    async turn(unit: string, text: string) {
      apply(await orders.turnEnded({ unit, state: 'final', text }));
    },
    sentTo: () => calls.filter((c): c is Extract<HarnessCall, { type: 'send' }> => c.type === 'send' && !!c.fresh).map((c) => c.unit),
  };
}

test('orders go to free drones; the rest wait on the ship and go out as drones come free', async () => {
  const c = colony();
  c.order('Una lista de la compra');
  c.order('Un pomodoro');
  const third = c.order('Un calendario');
  assert.deepEqual(c.sentTo(), ['a', 'b'], 'one order per drone, at once');
  assert.equal(third.queued, true);
  assert.equal(c.world.queue, 1);
  assert.equal(c.world.modules['obra-3']?.status, 'planned', 'its site is kept while it waits');

  await c.turn('a', 'PLAN: Lista\n- Añadir');
  c.head = 'c1';
  await c.turn('a', 'CONSTRUIDO: hecho');
  assert.equal(c.world.modules['obra-1']?.status, 'done');
  assert.deepEqual(c.sentTo(), ['a', 'b', 'a'], 'drone a, free, takes the queued order');
  assert.equal(c.world.queue, 0);
  assert.equal(c.orders.active('a')?.id, 'obra-3', 'the same order, with its site');
});

test('one drone per building: improving one that is being worked on waits, even with a drone free', async () => {
  const c = colony();
  c.order('Una lista de la compra');
  await c.turn('a', 'PLAN: Lista\n- Añadir');
  c.head = 'c1';
  await c.turn('a', 'CONSTRUIDO: hecho');
  c.order('Mejora: compartir', 'obra-1');
  assert.equal(c.orders.active('a')?.moduleId, 'obra-1', 'a free drone improves it');
  const again = c.order('Mejora: colores', 'obra-1');
  assert.equal(again.queued, true, 'drone b is free, but the building has a drone on it');
  assert.equal(c.orders.active('b'), undefined);
  await c.turn('a', 'PLAN: Compartir\n- Enlace');
  c.head = 'c2';
  await c.turn('a', 'CONSTRUIDO: se comparte');
  assert.ok(c.orders.active('a') ?? c.orders.active('b'), 'then the next improvement goes out');
  assert.equal(c.world.queue, 0);
});

test('with one drone, everything waits its turn, in order', async () => {
  const c = colony(['a']);
  c.order('Uno');
  c.order('Dos');
  c.order('Tres');
  assert.equal(c.world.queue, 2);
  await c.turn('a', 'PLAN: Uno\n- x');
  c.head = 'c1';
  await c.turn('a', 'CONSTRUIDO: uno');
  assert.match(c.orders.active('a')?.text ?? '', /Dos/, 'the oldest first');
});

test('a plan in parts: each one a building of its own (new or existing), each with its drone', async () => {
  const c = colony(['a', 'b', 'c']);
  c.order('Una paleta');
  await c.turn('a', 'PLAN: Paleta\n- x');
  c.head = 'c1';
  await c.turn('a', 'CONSTRUIDO: paleta');
  const sent = c.calls.length;
  c.order('Un selector de color, un creador de paletas, y que la paleta se elija desde el selector');
  const asked = c.calls.at(-1);
  assert.match(asked?.type === 'send' ? asked.text : '', /\[obra-1\]/, 'the agent is told which buildings exist');
  await c.turn('a', [
    'PLAN: Colores',
    '- Todo lo de color',
    'PARTES:',
    '- [nuevo] Selector de color: un panel con la paleta activa',
    '- [nuevo] Creador de paletas: crear y guardar paletas',
    '- [obra-1] Paleta: elegir otra paleta desde el selector',
  ].join('\n'));
  const fresh = c.calls.slice(sent).flatMap((x) => (x.type === 'send' && x.fresh ? [x.unit] : []));
  assert.deepEqual(fresh, ['a', 'b', 'c'], 'the talking drone keeps one part; two more drones take the others at once');
  assert.equal(c.world.modules['obra-2']?.name, 'Selector de color', 'the order\'s own site is the first new part');
  assert.equal(c.world.modules['obra-3']?.name, 'Creador de paletas');
  assert.equal(c.orders.active('c')?.moduleId, 'obra-1', 'and the existing building gets an improvement');
  assert.equal(c.orders.active('b')?.phase, 'building', 'parts were agreed already: straight to building');
  const toB = c.calls.filter((x) => x.type === 'send' && x.unit === 'b').at(-1);
  assert.match(toB?.type === 'send' ? toB.text : '', /Meanwhile, other agents are doing: «Selector de color», «Paleta»/);
});

test('a plan whose only part is another building: the order moves there', async () => {
  const c = colony(['a', 'b']);
  c.order('Una paleta');
  await c.turn('a', 'PLAN: Paleta\n- x');
  c.head = 'c1';
  await c.turn('a', 'CONSTRUIDO: paleta');
  c.order('Que la paleta tenga modo oscuro');
  await c.turn('a', 'PLAN: Modo oscuro\n- tema\nPARTES:\n- [obra-1] Paleta: modo oscuro');
  assert.equal(c.world.modules['obra-2'], undefined, 'no new site');
  assert.equal(c.orders.all().find((o) => o.id === 'obra-2')?.phase, 'discarded');
  const busy = c.orders.active('a') ?? c.orders.active('b');
  assert.equal(busy?.moduleId, 'obra-1', 'a drone improves the existing building');
});

test('an improvement whose plan names a building that does not exist stays on its own building', async () => {
  const c = colony(['a', 'b']);
  c.order('Un selector de tiempo');
  await c.turn('a', 'PLAN: Selector\n- x');
  c.head = 'c1';
  await c.turn('a', 'CONSTRUIDO: selector');
  c.order('Haz la animación más lenta', 'obra-1');
  const asked = c.calls.at(-1);
  assert.match(asked?.type === 'send' ? asked.text : '', /\[obra-1\] line/, 'the agent is told the building\'s id');
  await c.turn('a', 'PLAN: tiempo-lento\n- 3 s\nPARTES:\n- [obra-selector] Selector temporal: duración a 3 s');
  assert.deepEqual(Object.keys(c.world.modules), ['obra-1'], 'no new building');
  const o = c.orders.active('a');
  assert.equal(o?.moduleId, 'obra-1');
  assert.equal(o?.phase, 'building', 'the improvement goes ahead');
});

test('made-up ids in an improvement: by name to an existing building, else to the one improved; one part per building', async () => {
  const c = colony(['a', 'b', 'c']);
  c.order('Una vitrina');
  await c.turn('a', 'PLAN: Vitrina de componentes\n- x');
  c.head = 'c1';
  await c.turn('a', 'CONSTRUIDO: vitrina');
  c.order('Un selector de tiempo');
  await c.turn('a', 'PLAN: Selector temporal animado\n- x');
  c.head = 'c2';
  await c.turn('a', 'CONSTRUIDO: selector');
  c.order('Zoom total al hacer scroll', 'obra-2');
  await c.turn('a', [
    'PLAN: Zoom total por scroll',
    '- zoom',
    'PARTES:',
    '- [obra-selector] Selector temporal animado: motor de zoom',
    '- [obra-demo] Demo del selector: texto de la demo',
    '- [obra-vitrina] Vitrina de componentes: nota del selector',
  ].join('\n'));
  assert.deepEqual(Object.keys(c.world.modules).sort(), ['obra-1', 'obra-2'], 'no new buildings');
  const busy = c.orders.all().filter((o) => o.phase === 'building' || o.phase === 'queued');
  assert.deepEqual(busy.map((o) => o.moduleId).sort(), ['obra-1', 'obra-2'], 'one drone per building');
  assert.match(busy.find((o) => o.moduleId === 'obra-2')?.plan ?? '', /motor de zoom; texto de la demo/);
});

test('with the map, new buildings go on free flat land, spaced out, nearest the camp first', async () => {
  const { generateWorld, nextSite, SITE_GAP } = await import('@pac/protocol');
  const map = generateWorld({ seed: 7 });
  let n = 0;
  const orders = new Orders({ translator: new Translator(), units: () => ['a', 'b', 'c'], map, newId: () => String(++n) });
  const tiles = ['Uno', 'Dos', 'Tres'].map((t) => {
    const r = orders.order(t);
    assert.ok(!('unknown' in r));
    return orders.all().at(-1)!.tile!;
  });
  assert.deepEqual(tiles[0], nextSite(map, []));
  for (const [i, a] of tiles.entries()) for (const b of tiles.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= SITE_GAP);
});
