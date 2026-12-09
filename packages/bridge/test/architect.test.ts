import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLASSIFIER_MAX, classifierArchitect, keywordArchitect, modelArchitect, varietyBar } from '../src/architect.ts';

test('keywords: the pomodoro gets its tomato and its clock; short tags are whole words', async () => {
  // «página web» outweighs «temporizador» for the body: keywords make it a shop (the classifier, a tower).
  assert.deepEqual(await keywordArchitect.design({ text: 'Un temporizador pomodoro en una página web' }), { base: 'shop', emblem: 'tomato', facade: 'clock' });
  assert.equal((await keywordArchitect.design({ text: 'Avisos de incendios forestales' })).emblem, 'fire_truck');
  const d = await keywordArchitect.design({ text: 'Una pantalla para ordenar la panadería' });
  assert.equal(d.emblem, 'baguette', '«panadería» yes; «pantalla» is not bread');
  assert.equal((await keywordArchitect.design({ text: 'Algo', kind: 'auth' })).base, 'castle', 'nothing matches: the kind decides');
});

/**
 * A fake classifier: answers each request's questions from a table. For the
 * emblem, the favourite if it is among the candidates, else the «unused»
 * answer if that is; else a weak pick of the first candidate (a round the
 * favourite is not in).
 */
const reply = (answers: Record<string, any>, status = 200): typeof fetch => async (_u, init) => {
  const questions = JSON.parse(String(init!.body)).questions;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(questions)) {
    if (k !== 'emblem') { out[k] = answers[k]; continue; }
    const offered = Object.keys(questions[k].criteria);
    out[k] = [answers['emblem'], answers['unused']].find((a) => a && offered.includes(a.choice)) ?? { choice: offered[0], confidence: 0.01 };
  }
  return new Response(JSON.stringify({ answers: out }), { status });
};
const url = 'http://classifier.test/v1/classifier';
const brief = { text: 'Un temporizador pomodoro' };

test('classifier: catalog ids only; a weak emblem is no emblem; the clock is a yes/no; failures fall back to keywords', async () => {
  const good = classifierArchitect({ url, model: 'm', fetch: reply({ base: { choice: 'shop', confidence: 0.9 }, emblem: { choice: 'tomato', confidence: 0.99 }, time: { noul: 0.97 } }) });
  assert.deepEqual(await good.design(brief), { base: 'shop', emblem: 'tomato', facade: 'clock' });

  const weak = classifierArchitect({ url, model: 'm', fetch: reply({ base: { choice: 'house', confidence: 0.6 }, emblem: { choice: 'wine_glass', confidence: 0.4 }, time: { noul: 0.7 } }) });
  assert.deepEqual(await weak.design(brief), { base: 'house', emblem: 'none', facade: 'none' }, 'time 0.7 is not enough for a clock');

  const rogue = classifierArchitect({ url, model: 'm', fetch: reply({ base: { choice: 'nave espacial', confidence: 1 }, emblem: { choice: 'tomato', confidence: 1 }, time: { noul: 0.1 } }) });
  assert.equal((await rogue.design(brief)).base, (await keywordArchitect.design(brief)).base, 'not in the catalog: the keyword pick');

  const down = classifierArchitect({ url, model: 'm', fetch: reply({}, 503) });
  assert.deepEqual(await down.design(brief), await keywordArchitect.design(brief));
});

test('classifier: variety; the unused emblem wins once it is good enough, and the bar drops with each repeat', async () => {
  const sent: any[] = [];
  const answers = (alt: number) => ({ base: { choice: 'shop', confidence: 0.9 }, emblem: { choice: 'pizza', confidence: 0.9 }, unused: { choice: 'burger', confidence: alt }, time: { noul: 0 } });
  const arch = (alt: number) => {
    const inner = reply(answers(alt));
    return classifierArchitect({ url, model: 'm', fetch: async (u, init) => { sent.push(JSON.parse(String(init!.body))); return inner(u, init); } });
  };

  assert.equal((await arch(0.45).design({ text: 'La web del restaurante' })).emblem, 'pizza', 'nothing on the map: the favourite');
  const asked = sent.map((r) => Object.keys(r.questions).join('+'));
  assert.equal(asked.at(-1), 'base+time');
  assert.ok(asked.slice(0, -1).every((q) => q === 'emblem'), 'the emblem asked alone');
  assert.ok(sent.slice(0, -1).every((r) => Object.keys(r.questions.emblem.criteria).length <= CLASSIFIER_MAX), 'never more candidates than a question takes');
  const final = sent.at(-2).questions.emblem.criteria;
  assert.ok(Object.keys(final).length < 10 && 'pizza' in final, 'a final among the rounds\' picks');
  assert.ok(sent.every((r) => !('none' in (r.questions.emblem?.criteria ?? {}))), '«nothing» is not offered: offered, it always wins');

  sent.length = 0;
  assert.equal((await arch(0.45).design({ text: 'Reservas', inUse: { pizza: 1 } })).emblem, 'pizza', '0.45 < 0.5: repeat');
  const second = sent.slice(sent.findIndex((r, i) => i > 0 && Object.keys(r.questions.emblem?.criteria ?? {}).length > 10 && !('pizza' in r.questions.emblem.criteria)));
  assert.ok(second.length > 1, 'asked again, leaving out what the map has');
  assert.equal((await arch(0.45).design({ text: 'La carta', inUse: { pizza: 2 } })).emblem, 'burger', 'second repeat: 0.45 > 0.3');
  assert.equal(varietyBar(1), 0.5);
  assert.ok(varietyBar(3) < 0.2);
});

test('keywords: variety too, among the emblems that match', async () => {
  const text = 'La web de la pizzería, con pedidos';
  assert.equal((await keywordArchitect.design({ text })).emblem, 'pizza');
  assert.equal((await keywordArchitect.design({ text, inUse: { pizza: 1 } })).emblem, 'pizza_box');
});

test('the agent\'s model as architect: catalog ids only, a second emblem for variety, keywords if it fails', async () => {
  let asked = '';
  let schema: { properties: { emblem: { enum: string[] } } } | undefined;
  const answering = (r: unknown) => modelArchitect(async (prompt, s) => { asked = prompt; schema = s as typeof schema; return r; });
  const pomodoro = { text: 'Un temporizador pomodoro' };
  assert.deepEqual(await answering({ base: 'tower', emblem: 'tomato', emblem2: 'coffee', clock: true }).design(pomodoro), { base: 'tower', emblem: 'tomato', facade: 'clock' });
  assert.match(asked, /Order .*: Un temporizador pomodoro/);
  assert.ok(schema?.properties.emblem.enum.includes('tomato') && schema.properties.emblem.enum.includes('none'), 'the enum is the catalog');

  assert.equal((await answering({ base: 'tower', emblem: 'tomato', emblem2: 'coffee', clock: false }).design({ ...pomodoro, inUse: { tomato: 1 } })).emblem, 'coffee', 'the favourite is on the map: the second');
  assert.match(asked, /already on the map .*tomato \(1\)/);
  assert.equal((await answering({ base: 'tower', emblem: 'tomato', emblem2: 'coffee', clock: false }).design({ ...pomodoro, inUse: { tomato: 1, coffee: 3 } })).emblem, 'tomato', 'the second is even more repeated');
  assert.deepEqual(await answering({ base: 'rascacielos', emblem: 'dragón', clock: 'sí' }).design(pomodoro), await keywordArchitect.design(pomodoro), 'off-catalog answers: keywords');
  const failing = modelArchitect(async () => { throw new Error('sin red'); });
  assert.deepEqual(await failing.design(pomodoro), await keywordArchitect.design(pomodoro));
});
