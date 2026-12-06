/**
 * Drives a real order through a running bridge, headless: what the phone does.
 * Places the order, answers every decision (the recommended option, or the
 * first), and follows the building until it is finished.
 *
 *   PAC_TOKEN=… node --experimental-strip-types packages/bridge/scripts/e2e.ts \
 *     [http://localhost:8080] "Una página con un contador de clics"
 */
import { answer, initialWorld, reduce } from '@pac/protocol';
import type { AguiEvent, WorldState } from '@pac/protocol';

const [base = 'http://localhost:8080', text = 'Una página con un contador de clics'] = process.argv.slice(2);
const token = process.env['PAC_TOKEN'];
if (!token) throw new Error('Falta PAC_TOKEN');
const headers = { authorization: `Bearer ${token}` };
const t0 = Date.now();
const say = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s]`, ...a);

let world: WorldState = initialWorld();
let live = false;
let moduleId: string | undefined;
const answered = new Set<string>();

async function decide(): Promise<void> {
  for (const d of world.decisions) {
    if (answered.has(d.interruptId)) continue;
    answered.add(d.interruptId);
    // The bridge's own «what now?» after a turn without a plan: ask for the plan.
    const choice = d.options.some((o) => o.id === 'plan') ? 'plan' : (d.recommended ?? d.options[0]!.id);
    say('DECISIÓN', JSON.stringify(d.question), '→', choice);
    const res = answer(world, d.interruptId, choice);
    world = res.state;
    if (res.resume) {
      const r = await fetch(new URL('resume', base), { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(res.resume) });
      if (!r.ok) say('resume', r.status);
    }
  }
}

function seen(e: AguiEvent) {
  world = reduce(world, e);
  if (!live) return;
  if (e.type === 'CUSTOM') {
    const v = e.value as Record<string, unknown>;
    if (e.name === 'game:agent_moved') say('dron:', String(v['activity']).replace('\n', ' · '));
    else if (e.name === 'game:notice') say('aviso:', v['message']);
    else if (e.name === 'game:module_planned') { moduleId ??= String(v['moduleId']); say('obra:', v['name']); }
    else if (e.name === 'game:module_report' && v['design']) say('diseño:', JSON.stringify(v['design']));
    else if (e.name === 'game:module_completed') say('TERMINADO', v['moduleId']);
  } else if (e.type === 'RUN_ERROR') say('error:', e.message);
}

const r = await fetch(new URL('events', base), { headers });
if (!r.ok || !r.body) throw new Error(`events: HTTP ${r.status}`);
const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
let buf = '';
let ordered = false;
const deadline = Date.now() + 20 * 60_000;
while (Date.now() < deadline) {
  const { value, done } = await reader.read();
  if (done) break;
  buf += value;
  const blocks = buf.split('\n\n');
  buf = blocks.pop() ?? '';
  for (const b of blocks) {
    if (b.includes('event: live')) live = true;
    const data = b.split('\n').find((l) => l.startsWith('data: '))?.slice(6);
    if (data && !b.includes('event: live')) seen(JSON.parse(data) as AguiEvent);
  }
  if (live && !ordered) {
    ordered = true;
    const o = await fetch(new URL('order', base), { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
    say('ENCARGO', JSON.stringify(text), '→', o.status, o.ok ? '' : await o.text());
    // Busy: follow the order already under way instead.
    if (o.status === 409) moduleId = Object.values(world.modules).find((m) => m.status !== 'done')?.id;
    else if (!o.ok) process.exit(1);
  }
  if (live) await decide();
  if (moduleId && world.modules[moduleId]?.status === 'done') {
    const m = world.modules[moduleId]!;
    say('informe:', JSON.stringify({ name: m.name, summary: m.report?.summary, changes: m.report?.changes, steps: m.report?.steps?.length, design: m.report?.design }));
    process.exit(0);
  }
}
say('sin terminar a tiempo');
process.exit(1);
