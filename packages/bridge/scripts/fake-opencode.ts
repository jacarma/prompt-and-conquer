/**
 * A fake OpenCode, to work on the game without a real agent (and without
 * spending): it plays every order the same way, waiting for your answers.
 *
 *   1st message (the order): asks a question, then ends with «PLAN:».
 *   2nd message (go ahead):  asks for a permission, works through three
 *                            steps and ends with «CONSTRUIDO:».
 *
 *   node --experimental-strip-types packages/bridge/scripts/fake-opencode.ts   # :4096
 *   OPENCODE_URL=http://127.0.0.1:4096 PAC_STATIC_DIR=../../apps/client/dist pnpm --filter @pac/bridge start
 */
import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';

const port = Number(process.env['PORT'] ?? 4096);
const streams = new Set<ServerResponse>();
const emit = (type: string, properties: object) => {
  for (const s of streams) s.write(`data: ${JSON.stringify({ id: `evt_${Date.now()}`, type, properties })}\n\n`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const messages = new Map<string, unknown[]>();
const turns = new Map<string, number>();
const waiting = new Map<string, () => void>();
const pending: { questions: unknown[]; permissions: unknown[] } = { questions: [], permissions: [] };

function say(session: string, text: string) {
  messages.get(session)!.push({ info: { role: 'assistant' }, parts: [{ type: 'text', text }] });
}
async function tool(session: string, name: string, input: object) {
  const part = { id: `prt_${++n}`, sessionID: session, messageID: 'msg_1', type: 'tool', callID: `call_${n}`, tool: name };
  emit('message.part.updated', { sessionID: session, time: Date.now(), part: { ...part, state: { status: 'running', input } } });
  await sleep(1500);
  emit('message.part.updated', { sessionID: session, time: Date.now(), part: { ...part, state: { status: 'completed', input } } });
}
const answer = (id: string) => new Promise<void>((r) => waiting.set(id, r));

async function play(session: string) {
  const turn = (turns.get(session) ?? 0) + 1;
  turns.set(session, turn);
  emit('session.status', { sessionID: session, status: { type: 'busy' } });
  await tool(session, 'read', { filePath: '/workspace/README.md' });
  if (turn === 1) {
    const q = { id: `que_${++n}`, sessionID: session, questions: [{ header: 'Construir', question: '¿Cómo lo guardamos?', options: [{ label: 'En el navegador (Recomendado)', description: 'Sin servidor' }, { label: 'En un fichero', description: 'Hay que descargarlo' }] }] };
    pending.questions.push(q);
    emit('question.asked', q);
    await answer(q.id);
    say(session, 'PLAN: Prueba falsa\n- Una página\n- Guardado en el navegador\n- Un commit');
  } else {
    const p = { id: `per_${++n}`, sessionID: session, permission: 'bash', patterns: ['npm install'], metadata: { command: 'npm install left-pad' }, always: [] };
    pending.permissions.push(p);
    emit('permission.asked', p);
    await answer(p.id);
    const steps = ['Página', 'Guardado', 'Commit'];
    for (let i = 0; i <= steps.length; i++) {
      emit('todo.updated', { sessionID: session, todos: steps.map((s, j) => ({ content: s, status: j < i ? 'completed' : j === i ? 'in_progress' : 'pending', priority: 'high' })) });
      if (i < steps.length) await tool(session, i === 2 ? 'bash' : 'write', i === 2 ? { command: 'git push origin main' } : { filePath: `/workspace/${steps[i]!.toLowerCase()}.html` });
    }
    say(session, 'CONSTRUIDO: una página de prueba (falsa); no hay nada de verdad en el repo.');
  }
  emit('session.status', { sessionID: session, status: { type: 'idle' } });
  emit('session.idle', { sessionID: session });
}

createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const path = (req.url ?? '/').split('?')[0]!;
  const json = (v: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(v));
  if (path === '/event' || path === '/global/event') {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ type: 'server.connected', properties: {} })}\n\n`);
    streams.add(res);
    const beat = setInterval(() => res.write(`data: ${JSON.stringify({ type: 'server.heartbeat', properties: {} })}\n\n`), 20_000);
    req.on('close', () => { streams.delete(res); clearInterval(beat); });
    return;
  }
  if (path === '/session' && req.method === 'POST') {
    const id = `ses_fake${++n}`;
    messages.set(id, []);
    return json({ id });
  }
  const prompt = /^\/session\/([^/]+)\/prompt_async$/.exec(path);
  if (prompt) {
    messages.get(prompt[1]!) ?? messages.set(prompt[1]!, []);
    void play(prompt[1]!);
    return void res.writeHead(204).end();
  }
  const msgs = /^\/session\/([^/]+)\/message$/.exec(path);
  if (msgs) return json(messages.get(msgs[1]!) ?? []);
  if (path === '/question') return json(pending.questions);
  if (path === '/permission') return json(pending.permissions);
  if (path === '/session/status') return json({});
  const reply = /^\/(question|permission)\/([^/]+)\/(reply|reject)$/.exec(path);
  if (reply) {
    const id = reply[2]!;
    pending.questions = pending.questions.filter((q) => (q as { id: string }).id !== id);
    pending.permissions = pending.permissions.filter((p) => (p as { id: string }).id !== id);
    emit(reply[1] === 'question' ? `question.${reply[3] === 'reply' ? 'replied' : 'rejected'}` : 'permission.replied', { sessionID: '', requestID: id, answers: [], reply: 'once' });
    console.log(`[fake-opencode] ${reply[1]} ${id}: ${body}`);
    waiting.get(id)?.();
    return json(true);
  }
  res.writeHead(404).end();
}).listen(port, '127.0.0.1', () => console.log(`[fake-opencode] escuchando en http://127.0.0.1:${port}`));
