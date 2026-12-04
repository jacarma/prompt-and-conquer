/**
 * Compares the architects on real orders (orders.json from the bridge's volume).
 *
 *   node --experimental-strip-types scripts/try-architect.ts orders.json [model]
 *
 * Uses Featherless' public demo (no key, 2 requests/s, 2k tokens): for trying
 * things out only. Don't send anything private to it.
 */
import { readFileSync } from 'node:fs';
import { classifierArchitect, keywordArchitect } from '../src/architect.ts';
import type { Brief } from '../src/architect.ts';

const [file, model = 'featherless-ai/Qwen3.6-35B-A3B-classifier'] = process.argv.slice(2);
const orders = JSON.parse(readFileSync(file!, 'utf8')) as (Brief & { id: string })[];
let last: unknown;
const spy: typeof fetch = async (url, init) => {
  const t = Date.now();
  const r = await fetch(url, init);
  last = { ms: Date.now() - t, body: await r.clone().json().catch(() => null) };
  return r;
};
const demo = classifierArchitect({ url: 'https://simple-jev-demo-api.featherless.ai/v1/classifier', model, fetch: spy, timeoutMs: 20_000 });

for (const o of orders) {
  const brief: Brief = { text: o.text, ...(o.name ? { name: o.name } : {}), ...(o.plan ? { plan: o.plan } : {}) };
  const kw = await keywordArchitect.design(brief);
  last = undefined;
  const cl = await demo.design(brief);
  const l = last as { ms: number; body: { answers?: Record<string, { choice: string; confidence: number }>; usage?: unknown; error?: unknown; detail?: unknown } } | undefined;
  const conf = l?.body?.answers ? Object.entries(l.body.answers).map(([q, a]) => `${q}=${a.choice}(${a.confidence.toFixed(2)})`).join(' ') : JSON.stringify(l?.body?.error ?? l?.body?.detail ?? l?.body).slice(0, 200);
  console.log(`\n«${o.text.slice(0, 70)}»`);
  console.log(`  palabras:      ${kw.base} / ${kw.emblem} / ${kw.facade}`);
  console.log(`  clasificador:  ${cl.base} / ${cl.emblem} / ${cl.facade}   [${l?.ms ?? '?'} ms] ${conf}`);
  await new Promise((r) => setTimeout(r, 700));
}
