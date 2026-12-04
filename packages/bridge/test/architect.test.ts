import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifierArchitect, keywordArchitect } from '../src/architect.ts';

test('keywords: the pomodoro gets its tomato and its clock; short tags are whole words', async () => {
  // «página web» outweighs «temporizador» for the body: keywords make it a shop (the classifier, a tower).
  assert.deepEqual(await keywordArchitect.design({ text: 'Un temporizador pomodoro en una página web' }), { base: 'tienda', emblem: 'tomate', facade: 'reloj' });
  const d = await keywordArchitect.design({ text: 'Una pantalla para ordenar la panadería' });
  assert.equal(d.emblem, 'pan', '«panadería» yes; «pantalla» is not bread');
  assert.equal((await keywordArchitect.design({ text: 'Algo', kind: 'auth' })).base, 'castillo', 'nothing matches: the kind decides');
});

const reply = (answers: object, status = 200): typeof fetch => async () => new Response(JSON.stringify({ answers }), { status });

test('classifier: catalog ids only; a weak emblem is no emblem; failures fall back to keywords', async () => {
  const brief = { text: 'Un temporizador pomodoro' };
  const url = 'http://classifier.test/v1/classifier';
  const good = classifierArchitect({ url, model: 'm', fetch: reply({ base: { choice: 'tienda', confidence: 0.9 }, emblem: { choice: 'tomate', confidence: 0.99 }, facade: { choice: 'reloj', confidence: 1 } }) });
  assert.deepEqual(await good.design(brief), { base: 'tienda', emblem: 'tomate', facade: 'reloj' });

  const weak = classifierArchitect({ url, model: 'm', fetch: reply({ base: { choice: 'casa', confidence: 0.6 }, emblem: { choice: 'vino', confidence: 0.3 }, facade: { choice: 'nada', confidence: 0.9 } }) });
  assert.equal((await weak.design(brief)).emblem, 'nada');

  const rogue = classifierArchitect({ url, model: 'm', fetch: reply({ base: { choice: 'nave espacial', confidence: 1 }, emblem: { choice: 'tomate', confidence: 1 }, facade: { choice: 'reloj', confidence: 1 } }) });
  assert.equal((await rogue.design(brief)).base, 'torre', 'not in the catalog: the keyword pick');

  const down = classifierArchitect({ url, model: 'm', fetch: reply({}, 503) });
  assert.deepEqual(await down.design(brief), await keywordArchitect.design(brief));

  let sent: any;
  const spy = classifierArchitect({ url, model: 'm', fetch: async (_u, init) => { sent = JSON.parse(String(init!.body)); return new Response('{"answers":{}}'); } });
  await spy.design(brief);
  assert.ok(!('nada' in sent.questions.emblem.criteria), '«nothing» is not offered: offered, it always wins');
});
