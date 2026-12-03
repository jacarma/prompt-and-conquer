/**
 * A stand-in OpenClaw Gateway for development: no OpenClaw, no model, no key.
 * Accepts any client, then plays a short session on the first followed
 * session: the agent works, asks to run a command (approval), asks a
 * question (ask_user), and finishes. It waits for the real answers.
 *
 *   pnpm --filter @pac/bridge fake-gateway            # ws://127.0.0.1:18789
 *   OPENCLAW_GATEWAY_URL=ws://127.0.0.1:18789 PAC_STATIC_DIR=../../apps/client/dist pnpm --filter @pac/bridge start
 */
import { WebSocketServer } from 'ws';


const port = Number(process.env['PORT'] ?? 18789);
const wss = new WebSocketServer({ port, host: '127.0.0.1' });
console.log(`[fake-gateway] ws://127.0.0.1:${port}`);

type Req = { type: 'req'; id: string; method: string; params?: Record<string, unknown> };

wss.on('connection', (ws) => {
  // Frame seq orders the connection and must have no gaps; payload seq is per run.
  let frameSeq = 0;
  let runSeq = 0;
  const send = (event: string, payload: unknown) => ws.send(JSON.stringify({ type: 'event', event, seq: ++frameSeq, payload }));
  const waiting = new Map<string, (params: Record<string, unknown>) => void>();
  const answer = (method: string, id: string) => new Promise<Record<string, unknown>>((r) => waiting.set(`${method}:${id}`, r));
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  let playing = false;

  send('connect.challenge', { nonce: `n-${Date.now()}`, ts: Date.now() });

  async function play(sessionKey: string) {
    if (playing) return;
    playing = true;
    const runId = `run-${Date.now()}`;
    const chat = (state: string) => send('chat', { runId, sessionKey, agentId: 'main', seq: ++runSeq, state });
    const tool = (phase: string, name: string, id: string) => send('agent', { runId, sessionKey, seq: ++runSeq, ts: Date.now(), stream: 'tool', data: { phase, name, toolCallId: id } });

    await sleep(1500);
    chat('status');
    tool('start', 'read', 't1');
    await sleep(2000);
    tool('result', 'read', 't1');
    tool('start', 'write', 't2');
    await sleep(2000);
    tool('result', 'write', 't2');

    const approval = {
      id: `ap-${Date.now()}`,
      urlPath: '/approvals/1',
      createdAtMs: Date.now(),
      expiresAtMs: Date.now() + 15 * 60_000,
      status: 'pending',
      presentation: { kind: 'exec', commandText: 'npm install @supabase/supabase-js', warningText: 'Instala un paquete de npm', allowedDecisions: ['allow-once', 'allow-always', 'deny'] },
    };
    send('session.approval', { sessionKey, updatedAtMs: Date.now(), phase: 'pending', approval });
    const { decision } = await answer('approval.resolve', approval.id);
    console.log(`[fake-gateway] approval: ${String(decision)}`);
    send('session.approval', { sessionKey, updatedAtMs: Date.now(), phase: 'terminal', approval: { ...approval, status: decision === 'deny' ? 'denied' : 'allowed' } });

    tool('start', 'exec', 't3');
    await sleep(2000);
    tool('result', 'exec', 't3');

    const question = {
      id: `q-${Date.now()}`,
      sessionKey,
      runId,
      createdAtMs: Date.now(),
      expiresAtMs: Date.now() + 15 * 60_000,
      status: 'pending',
      questions: [{
        questionId: 'login',
        header: 'Construir',
        question: '¿Cómo entran los usuarios?',
        options: [
          { label: 'Solo email (magic link) (Recommended)', description: 'Lo más rápido' },
          { label: 'Google + email', description: 'Un día más de trabajo' },
        ],
      }],
    };
    send('question.requested', question);
    const resolved = await answer('question.resolve', question.id);
    console.log(`[fake-gateway] question: ${JSON.stringify(resolved)}`);
    send('question.resolved', resolved['cancel'] ? { id: question.id, status: 'cancelled' } : { id: question.id, status: 'answered', answers: resolved['answers'] });

    tool('start', 'edit', 't4');
    await sleep(2500);
    tool('result', 'edit', 't4');
    chat('final');
    playing = false;
  }

  ws.on('message', (data) => {
    const f = JSON.parse(String(data)) as Req;
    const reply = (payload: unknown) => ws.send(JSON.stringify({ type: 'res', id: f.id, ok: true, payload }));
    switch (f.method) {
      case 'connect':
        reply({
          type: 'hello-ok',
          protocol: 4,
          server: { version: 'fake', connId: 'fake-1' },
          features: { methods: [], events: [] },
          snapshot: { presence: [], health: {}, stateVersion: { presence: 0, health: 0 }, uptimeMs: 0 },
          auth: { role: 'operator', scopes: (f.params?.['scopes'] as string[]) ?? [] },
          policy: { maxPayload: 1_000_000, maxBufferedBytes: 1_000_000, tickIntervalMs: 15_000 },
        });
        return;
      case 'question.list':
        return reply({ questions: [] });
      case 'sessions.messages.subscribe': {
        const key = String(f.params?.['key']);
        reply({ subscribed: true, key, approvalReplay: { sessionKey: key, updatedAtMs: Date.now(), approvals: [], truncated: false } });
        void play(key);
        return;
      }
      case 'approval.resolve':
      case 'question.resolve': {
        const id = String(f.params?.['id']);
        waiting.get(`${f.method}:${id}`)?.(f.params ?? {});
        waiting.delete(`${f.method}:${id}`);
        return reply(f.method === 'approval.resolve' ? { applied: true } : { status: f.params?.['cancel'] ? 'cancelled' : 'answered' });
      }
      default:
        return reply({});
    }
  });

  // Keep the reference client's tick watch happy.
  const tick = setInterval(() => send('tick', { ts: Date.now() }), 10_000);
  ws.on('close', () => clearInterval(tick));
});
