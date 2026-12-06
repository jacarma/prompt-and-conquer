import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifierArchitect, keywordArchitect, modelArchitect, varietyBar } from '../src/architect.ts';

test('keywords: the pomodoro gets its tomato and its clock; short tags are whole words', async () => {
  // «página web» outweighs «temporizador» for the body: keywords make it a shop (the classifier, a tower).
  assert.deepEqual(await keywordArchitect.design({ text: 'Un temporizador pomodoro en una página web' }), { base: 'tienda', emblem: 'tomate', facade: 'reloj' });
  assert.equal((await keywordArchitect.design({ text: 'Avisos de incendios forestales' })).emblem, 'bomberos');
  const d = await keywordArchitect.design({ text: 'Una pantalla para ordenar la panadería' });
  assert.equal(d.emblem, 'pan', '«panadería» yes; «pantalla» is not bread');
  assert.equal((await keywordArchitect.design({ text: 'Algo', kind: 'auth' })).base, 'castillo', 'nothing matches: the kind decides');
});

/** A fake classifier: answers each request's questions from a table (emblem answers in order, for the repeat). */
const reply = (answers: Record<string, any>, status = 200): typeof fetch => {
  let emblems = 0;
  return async (_u, init) => {
    const q = Object.keys(JSON.parse(String(init!.body)).questions);
    const out: Record<string, unknown> = {};
    for (const k of q) out[k] = k === 'emblem' ? (emblems++ === 0 ? answers['emblem'] : answers['unused']) : answers[k];
    return new Response(JSON.stringify({ answers: out }), { status });
  };
};
const url = 'http://classifier.test/v1/classifier';
const brief = { text: 'Un temporizador pomodoro' };

test('classifier: catalog ids only; a weak emblem is no emblem; the clock is a yes/no; failures fall back to keywords', async () => {
  const good = classifierArchitect({ url, model: 'm', fetch: reply({ base: { choice: 'tienda', confidence: 0.9 }, emblem: { choice: 'tomate', confidence: 0.99 }, time: { noul: 0.97 } }) });
  assert.deepEqual(await good.design(brief), { base: 'tienda', emblem: 'tomate', facade: 'reloj' });

  const weak = classifierArchitect({ url, model: 'm', fetch: reply({ base: { choice: 'casa', confidence: 0.6 }, emblem: { choice: 'vino', confidence: 0.4 }, time: { noul: 0.7 } }) });
  assert.deepEqual(await weak.design(brief), { base: 'casa', emblem: 'nada', facade: 'nada' }, 'time 0.7 is not enough for a clock');

  const rogue = classifierArchitect({ url, model: 'm', fetch: reply({ base: { choice: 'nave espacial', confidence: 1 }, emblem: { choice: 'tomate', confidence: 1 }, time: { noul: 0.1 } }) });
  assert.equal((await rogue.design(brief)).base, (await keywordArchitect.design(brief)).base, 'not in the catalog: the keyword pick');

  const down = classifierArchitect({ url, model: 'm', fetch: reply({}, 503) });
  assert.deepEqual(await down.design(brief), await keywordArchitect.design(brief));
});

test('classifier: variety; the unused emblem wins once it is good enough, and the bar drops with each repeat', async () => {
  const sent: any[] = [];
  const answers = (alt: number) => ({ base: { choice: 'tienda', confidence: 0.9 }, emblem: { choice: 'pizza', confidence: 0.9 }, unused: { choice: 'hamburguesa', confidence: alt }, time: { noul: 0 } });
  const arch = (alt: number) => {
    const inner = reply(answers(alt));
    return classifierArchitect({ url, model: 'm', fetch: async (u, init) => { sent.push(JSON.parse(String(init!.body))); return inner(u, init); } });
  };

  assert.equal((await arch(0.45).design({ text: 'La web del restaurante' })).emblem, 'pizza', 'nothing on the map: the favourite');
  assert.deepEqual(sent.map((r) => Object.keys(r.questions).join('+')), ['emblem', 'base+time'], 'the emblem asked alone; no second emblem question');
  assert.ok(!('nada' in sent[0].questions.emblem.criteria), '«nothing» is not offered: offered, it always wins');

  sent.length = 0;
  assert.equal((await arch(0.45).design({ text: 'Reservas', inUse: { pizza: 1 } })).emblem, 'pizza', '0.45 < 0.5: repeat');
  assert.ok(!('pizza' in sent[1].questions.emblem.criteria), 'the second emblem question leaves out what the map has');
  assert.equal((await arch(0.45).design({ text: 'La carta', inUse: { pizza: 2 } })).emblem, 'hamburguesa', 'second repeat: 0.45 > 0.3');
  assert.equal(varietyBar(1), 0.5);
  assert.ok(varietyBar(3) < 0.2);
});

test('keywords: variety too, among the emblems that match', async () => {
  const text = 'La web de la pizzería, con pedidos';
  assert.equal((await keywordArchitect.design({ text })).emblem, 'pizza');
  assert.equal((await keywordArchitect.design({ text, inUse: { pizza: 1 } })).emblem, 'furgoneta');
});

test('the agent\'s model as architect: catalog ids only, a second emblem for variety, keywords if it fails', async () => {
  let asked = '';
  let schema: { properties: { emblem: { enum: string[] } } } | undefined;
  const answering = (r: unknown) => modelArchitect(async (prompt, s) => { asked = prompt; schema = s as typeof schema; return r; });
  const pomodoro = { text: 'Un temporizador pomodoro' };
  assert.deepEqual(await answering({ base: 'torre', emblem: 'tomate', emblem2: 'cafe', clock: true }).design(pomodoro), { base: 'torre', emblem: 'tomate', facade: 'reloj' });
  assert.match(asked, /Encargo: Un temporizador pomodoro/);
  assert.ok(schema?.properties.emblem.enum.includes('tomate') && schema.properties.emblem.enum.includes('nada'), 'the enum is the catalog');

  assert.equal((await answering({ base: 'torre', emblem: 'tomate', emblem2: 'cafe', clock: false }).design({ ...pomodoro, inUse: { tomate: 1 } })).emblem, 'cafe', 'the favourite is on the map: the second');
  assert.match(asked, /ya hay en el mapa .*tomate \(1\)/);
  assert.equal((await answering({ base: 'torre', emblem: 'tomate', emblem2: 'cafe', clock: false }).design({ ...pomodoro, inUse: { tomate: 1, cafe: 3 } })).emblem, 'tomate', 'the second is even more repeated');
  assert.deepEqual(await answering({ base: 'rascacielos', emblem: 'dragón', clock: 'sí' }).design(pomodoro), await keywordArchitect.design(pomodoro), 'off-catalog answers: keywords');
  const failing = modelArchitect(async () => { throw new Error('sin red'); });
  assert.deepEqual(await failing.design(pomodoro), await keywordArchitect.design(pomodoro));
});
