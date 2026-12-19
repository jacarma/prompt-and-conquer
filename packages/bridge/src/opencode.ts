import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { ApprovalReply, Harness, HarnessApproval, HarnessCall, HarnessEvent, HarnessQuestion, HarnessStatus, PlanStep } from './harness.ts';
import { tr } from './lang.ts';

/**
 * OpenCode (`opencode serve`) as the harness: its HTTP API and its event
 * stream (`GET /event`).
 *
 * Every unit has a current OpenCode session: a `fresh` message starts a new
 * one (each order gets a clean conversation), the rest go on in it. Sessions
 * the agent spawns (subagents) belong to their parent's unit. Which session
 * is whose is kept in `file`, so a restart doesn't lose the order in flight.
 */

export interface OpenCodeOptions {
  /** e.g. http://opencode:4096 */
  url: string;
  /** OPENCODE_SERVER_PASSWORD, if the server has one (HTTP basic auth). */
  password?: string;
  username?: string;
  /** `provider/model`, e.g. deepseek/deepseek-flash, or where to read it each time. Without it, the server's default. */
  model?: string | (() => string | undefined);
  /** The providers offered to the player (their API domains must be in the proxy's allowlist). */
  offered?: readonly string[];
  /**
   * The folder each unit works in (its own clone of the project), or none for
   * the server's own. OpenCode runs one instance per folder in the same server.
   */
  dirOf?: (unit: string) => string | undefined;
  /**
   * Whether an event from this folder is this harness's. One OpenCode serves
   * every world, and each world's harness hears all of it: without this, a
   * question in another world's folder would land here. Events without a
   * folder always pass.
   */
  owns?: (directory: string) => boolean;
  /** Every unit that may work, to look for what is pending in their folders after a (re)connect. */
  units?: () => readonly string[];
  /** JSON file for the unit → session map. */
  file?: string;
  /** Where questions and approvals of unknown sessions land. */
  defaultUnit?: string;
  fetch?: typeof fetch;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** An OpenCode question request → the harness's. */
export function readQuestion(v: unknown, unit: string): HarnessQuestion | undefined {
  const r = obj(v);
  const id = str(r?.['id']);
  if (!r || !id || !Array.isArray(r['questions'])) return undefined;
  const questions = r['questions'].flatMap((q: unknown): HarnessQuestion['questions'] => {
    const x = obj(q);
    const question = str(x?.['question']);
    if (!x || !question || !Array.isArray(x['options'])) return [];
    const options = x['options'].flatMap((o: unknown) => {
      const label = str(obj(o)?.['label']);
      const description = str(obj(o)?.['description']);
      return label ? [{ label, ...(description ? { description } : {}) }] : [];
    });
    return [{ header: str(x['header']) ?? '', question, options, ...(x['multiple'] === true ? { multiple: true } : {}), ...(x['custom'] === false ? { custom: false } : {}) }];
  });
  return questions.length ? { id, unit, questions } : undefined;
}

/** An OpenCode permission request → the harness's approval. */
export function readPermission(v: unknown, unit: string): HarnessApproval | undefined {
  const r = obj(v);
  const id = str(r?.['id']);
  const permission = str(r?.['permission']);
  if (!r || !id || !permission) return undefined;
  const meta = obj(r['metadata']) ?? {};
  const patterns = Array.isArray(r['patterns']) ? r['patterns'].filter((p): p is string => typeof p === 'string') : [];
  const what = str(meta['command']) ?? str(meta['filepath']) ?? str(meta['filePath']) ?? str(meta['url']) ?? patterns.join(', ');
  const question =
    permission === 'bash' ? tr('It wants to run: {what}', { what: clip(what, 200) })
    : permission === 'edit' ? tr('It wants to change {what}', { what: clip(what, 160) })
    : permission === 'webfetch' ? tr('It wants to open {what}', { what: clip(what, 160) })
    : permission === 'external_directory' ? tr('It wants to touch something outside the project: {what}', { what: clip(what, 160) })
    : permission === 'doom_loop' ? tr('It\'s repeating the same thing over and over: let it go on?')
    : (what ? tr('It asks for permission ({permission}): {what}', { permission, what: clip(what, 160) }) : tr('It asks for permission ({permission})', { permission }));
  const replies: ApprovalReply[] = ['once', 'always', 'reject'];
  return { id, unit, question, kind: permission === 'doom_loop' ? 'defense' : 'build', replies, ...(permission === 'bash' && what.length > 200 ? { detail: clip(what, 300) } : {}) };
}

/** An OpenCode todo list → steps. Cancelled ones drop out. */
export function readTodos(v: unknown): PlanStep[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((t: unknown): PlanStep[] => {
    const x = obj(t);
    const step = str(x?.['content'])?.trim();
    const status = str(x?.['status']);
    if (!step || status === 'cancelled') return [];
    return [{ step, status: status === 'completed' ? 'completed' : status === 'in_progress' ? 'in_progress' : 'pending' }];
  });
}

/** OpenCode's error object → a sentence. */
function errorText(v: unknown): string {
  const e = obj(v);
  const data = obj(e?.['data']);
  return clip(str(data?.['message']) ?? str(e?.['name']) ?? tr('The agent failed'), 300);
}

export function openCodeHarness(o: OpenCodeOptions): Harness {
  const get = o.fetch ?? fetch;
  const base = o.url.replace(/\/$/, '');
  const auth: Record<string, string> = o.password
    ? { authorization: `Basic ${Buffer.from(`${o.username ?? 'opencode'}:${o.password}`).toString('base64')}` }
    : {};
  /** The model to use now, as OpenCode wants it. */
  const modelNow = (): { providerID: string; modelID: string } | undefined => {
    const m = typeof o.model === 'function' ? o.model() : o.model;
    const slash = m?.indexOf('/') ?? -1;
    return m && slash > 0 ? { providerID: m.slice(0, slash), modelID: m.slice(slash + 1) } : undefined;
  };
  const defaultUnit = o.defaultUnit ?? 'agente';

  // unit → its current session; session → unit (its own and its subagents').
  // `awaiting`: units we sent a message to whose turn hasn't ended yet, so a
  // turn that ended while the bridge was away still gets its end.
  const kept = (o.file && existsSync(o.file) ? JSON.parse(readFileSync(o.file, 'utf8')) : {}) as { sessions?: Record<string, string>; awaiting?: string[] };
  const current = new Map<string, string>(Object.entries(kept.sessions ?? {}));
  const owner = new Map<string, string>([...current].map(([u, s]) => [s, u]));
  const awaiting = new Set<string>(kept.awaiting ?? []);
  const save = () => {
    if (!o.file) return;
    writeFileSync(`${o.file}.tmp`, JSON.stringify({ sessions: Object.fromEntries(current), awaiting: [...awaiting] }, null, 1));
    renameSync(`${o.file}.tmp`, o.file);
  };
  // Turn of each busy session, and tool parts already reported.
  const turns = new Map<string, number>();
  const busy = new Set<string>();
  const errors = new Map<string, string>();
  const toolsSeen = new Map<string, 'start' | 'end'>();
  // When each unit was last sent a message: a session that hasn't turned busy yet isn't idle.
  const sentAt = new Map<string, number>();

  const api = async (method: string, path: string, body?: unknown, timeoutMs = 30_000, dir?: string): Promise<unknown> => {
    const where = dir ? `${path.includes('?') ? '&' : '?'}directory=${encodeURIComponent(dir)}` : '';
    const r = await get(base + path + where, {
      method,
      headers: { ...auth, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) throw new Error(`OpenCode ${method} ${path}: HTTP ${r.status}`);
    const t = await r.text();
    return t ? (JSON.parse(t) as unknown) : undefined;
  };

  let stopped = false;
  let abort: AbortController | undefined;
  let emit: (e: HarnessEvent) => void = () => {};
  let status: (s: HarnessStatus) => void = () => {};

  const unitOf = (session: string | undefined) => (session ? owner.get(session) : undefined);
  const dirOf = (unit: string | undefined) => (unit ? o.dirOf?.(unit) : undefined);
  /** Each unit's subagents working now (sessions of its own, other than its main one). */
  const helping = new Map<string, Set<string>>();
  const helper = (u: string, session: string, on: boolean) => {
    const set = helping.get(u) ?? new Set<string>();
    const before = set.size;
    if (on) set.add(session); else set.delete(session);
    helping.set(u, set);
    if (set.size !== before) emit({ type: 'helpers', unit: u, count: set.size });
  };
  /** The folder a question or a permission was asked in: its answer goes there. */
  const askedIn = new Map<string, string | undefined>();
  const turnOf = (session: string) => `${session}:${turns.get(session) ?? 0}`;

  /** The last thing the agent said in this session. */
  async function lastWords(session: string): Promise<string> {
    const msgs = await api('GET', `/session/${session}/message`, undefined, 30_000, dirOf(unitOf(session))).catch(() => []);
    if (!Array.isArray(msgs)) return '';
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = obj(msgs[i]);
      if (str(obj(m?.['info'])?.['role']) !== 'assistant') continue;
      const parts = Array.isArray(m?.['parts']) ? m['parts'] : [];
      const text = parts.map((p: unknown) => (str(obj(p)?.['type']) === 'text' ? str(obj(p)?.['text']) ?? '' : '')).join('\n').trim();
      if (text) return text;
    }
    return '';
  }

  function started(session: string, unit: string) {
    if (busy.has(session)) return;
    busy.add(session);
    turns.set(session, (turns.get(session) ?? 0) + 1);
    emit({ type: 'busy', unit, turn: turnOf(session) });
  }

  async function handle(type: string, p: Json): Promise<void> {
    const session = str(p['sessionID']);
    switch (type) {
      case 'session.created':
      case 'session.updated': {
        // A subagent's session belongs to its parent's unit.
        const info = obj(p['info']);
        const parent = str(info?.['parentID']);
        const u = unitOf(parent);
        if (session && u && !owner.has(session)) owner.set(session, u);
        return;
      }
      case 'session.status': {
        const u = unitOf(session);
        const st = str(obj(p['status'])?.['type']);
        if (session && u && current.get(u) === session && st === 'busy') started(session, u);
        // A subagent at work, or done: a helper drone at its building.
        if (session && u && current.get(u) !== session) helper(u, session, st === 'busy' || st === 'retry');
        return;
      }
      case 'message.part.updated': {
        const part = obj(p['part']);
        const s = str(part?.['sessionID']) ?? session;
        const u = unitOf(s);
        if (!part || !s || !u || str(part['type']) !== 'tool') return;
        const state = obj(part['state']);
        const st = str(state?.['status']);
        const id = str(part['callID']) ?? str(part['id']) ?? '';
        const name = str(part['tool']) ?? 'herramienta';
        // Only the drone's own session drives its runs; a subagent's tools still show as activity.
        const main = current.get(u) ?? s;
        if (st === 'running' && !toolsSeen.has(id)) {
          toolsSeen.set(id, 'start');
          started(main, u);
          emit({ type: 'tool', unit: u, turn: turnOf(main), id, name, ...(obj(state?.['input']) ? { args: obj(state?.['input'])! } : {}), phase: 'start' });
        } else if ((st === 'completed' || st === 'error') && toolsSeen.get(id) === 'start') {
          toolsSeen.set(id, 'end');
          emit({ type: 'tool', unit: u, turn: turnOf(main), id, name, phase: 'end' });
        }
        return;
      }
      case 'todo.updated': {
        const u = unitOf(session);
        if (u && session === current.get(u)) emit({ type: 'steps', unit: u, steps: readTodos(p['todos']) });
        return;
      }
      case 'question.asked': {
        askedIn.set(str(p['id']) ?? '', dirOf(unitOf(session)));
        const q = readQuestion(p, unitOf(session) ?? defaultUnit);
        if (q) emit({ type: 'question', question: q });
        return;
      }
      case 'permission.asked': {
        askedIn.set(str(p['id']) ?? '', dirOf(unitOf(session)));
        const a = readPermission(p, unitOf(session) ?? defaultUnit);
        if (a) emit({ type: 'approval', approval: a });
        return;
      }
      case 'question.replied':
      case 'question.rejected':
      case 'permission.replied': {
        const id = str(p['requestID']);
        if (id) emit({ type: 'settled', id });
        return;
      }
      case 'session.error':
        if (session) errors.set(session, errorText(p['error']));
        return;
      case 'session.idle': {
        const u = unitOf(session);
        if (session && u && current.get(u) !== session) helper(u, session, false);
        if (session && u && current.get(u) === session && (busy.has(session) || awaiting.has(u))) await ended(session, u);
        return;
      }
      default:
        return;
    }
  }

  async function ended(session: string, u: string): Promise<void> {
    busy.delete(session);
    awaiting.delete(u);
    save();
    // The turn is over: its helpers too.
    if (helping.get(u)?.size) { helping.delete(u); emit({ type: 'helpers', unit: u, count: 0 }); }
    const turn = turnOf(session);
    const error = errors.get(session);
    errors.delete(session);
    if (error) {
      emit({ type: 'turn_end', unit: u, turn, state: /abort/i.test(error) ? 'aborted' : 'error', error });
      return;
    }
    emit({ type: 'turn_end', unit: u, turn, state: 'final', text: await lastWords(session) });
  }

  /** What is pending and who is working right now: the truth after a (re)connect. */
  async function sync(): Promise<void> {
    const units = [...new Set([...current.keys(), ...(o.units?.() ?? [])])];
    const dirs = [...new Set(units.map((u) => dirOf(u)))];
    const states: Json = {};
    const qs: unknown[] = [], ps: unknown[] = [];
    for (const dir of dirs) {
      Object.assign(states, obj(await api('GET', '/session/status', undefined, 30_000, dir).catch(() => ({}))) ?? {});
      const [q, a] = await Promise.all([api('GET', '/question', undefined, 30_000, dir).catch(() => []), api('GET', '/permission', undefined, 30_000, dir).catch(() => [])]);
      for (const x of Array.isArray(q) ? q : []) { qs.push(x); askedIn.set(str(obj(x)?.['id']) ?? '', dir); }
      for (const x of Array.isArray(a) ? a : []) { ps.push(x); askedIn.set(str(obj(x)?.['id']) ?? '', dir); }
    }
    for (const [u, session] of current) {
      const st = str(obj(states[session])?.['type']) ?? 'idle';
      if (st === 'busy' || st === 'retry') started(session, u);
      else if ((awaiting.has(u) || busy.has(session)) && Date.now() - (sentAt.get(u) ?? 0) > 15_000) await ended(session, u);
    }
    const questions = qs.flatMap((q: unknown) => {
      const x = readQuestion(q, unitOf(str(obj(q)?.['sessionID'])) ?? defaultUnit);
      return x ? [x] : [];
    });
    const approvals = ps.flatMap((a: unknown) => {
      const x = readPermission(a, unitOf(str(obj(a)?.['sessionID'])) ?? defaultUnit);
      return x ? [x] : [];
    });
    emit({ type: 'pending', questions, approvals });
  }

  async function listen(): Promise<void> {
    let wait = 1000;
    while (!stopped) {
      abort = new AbortController();
      let quiet: ReturnType<typeof setTimeout> | undefined;
      const alive = () => { clearTimeout(quiet); quiet = setTimeout(() => abort?.abort(), 90_000); };
      try {
        // A request sent while OpenCode is still starting can hang without an answer: try again.
        const ac = abort;
        const noAnswer = setTimeout(() => ac.abort(), 20_000);
        // Every folder's events in one stream (each wrapped with its folder).
        const r = await get(`${base}/global/event`, { headers: { ...auth, accept: 'text/event-stream' }, signal: abort.signal }).finally(() => clearTimeout(noAnswer));
        if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
        status({ state: 'connected' });
        wait = 1000;
        alive();
        void sync();
        const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          alive();
          buf += value;
          const blocks = buf.split(/\r?\n\r?\n/);
          buf = blocks.pop() ?? '';
          for (const block of blocks) {
            const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
            if (!data) continue;
            let e: Json | undefined;
            try { e = obj(JSON.parse(data)); } catch { continue; }
            if (e && 'payload' in e) {
              const dir = str(e['directory']);
              if (dir && o.owns && !o.owns(dir)) continue;
              e = obj(e['payload']);
            }
            const type = str(e?.['type']);
            if (type) await handle(type, obj(e!['properties']) ?? {}).catch((err: unknown) => console.error('[opencode] evento', type, err));
          }
        }
        throw new Error('the event stream closed');
      } catch (e) {
        if (stopped) return;
        status({ state: 'disconnected', reason: e instanceof Error ? e.message : String(e) });
      } finally {
        clearTimeout(quiet);
      }
      await new Promise((r) => setTimeout(r, wait));
      wait = Math.min(wait * 2, 15_000);
    }
  }

  return {
    name: 'OpenCode',
    start(on) {
      emit = on.event;
      status = on.status;
      void listen();
    },
    async call(c: HarnessCall) {
      switch (c.type) {
        case 'send': {
          let session = current.get(c.unit);
          if (c.fresh || !session) {
            // The first request of a fresh OpenCode prepares the project: it can take half a minute.
            const s = obj(await api('POST', '/session', { title: clip(c.text.split('\n').find((l) => l.trim()) ?? 'Encargo', 80) }, 120_000, dirOf(c.unit)));
            const id = str(s?.['id']);
            if (!id) throw new Error('OpenCode returned no session');
            if (session) owner.delete(session);
            session = id;
            current.set(c.unit, id);
            owner.set(id, c.unit);
            save();
          }
          awaiting.add(c.unit);
          sentAt.set(c.unit, Date.now());
          save();
          const model = modelNow();
          await api('POST', `/session/${session}/prompt_async`, { ...(model ? { model } : {}), parts: [{ type: 'text', text: c.text }] }, 120_000, dirOf(c.unit)).catch((e: unknown) => {
            awaiting.delete(c.unit);
            save();
            throw e;
          });
          return;
        }
        case 'answer':
          await api('POST', c.answers ? `/question/${c.id}/reply` : `/question/${c.id}/reject`, c.answers ? { answers: c.answers } : {}, 30_000, askedIn.get(c.id));
          return;
        case 'abort': {
          const session = current.get(c.unit);
          awaiting.delete(c.unit);
          save();
          if (session) await api('POST', `/session/${session}/abort`, {}, 30_000, dirOf(c.unit));
          return;
        }
        case 'approve':
          // OpenCode answers once the tool goes on, which can take a while: what matters is that it was sent.
          await api('POST', `/permission/${c.id}/reply`, { reply: c.reply }, 5_000, askedIn.get(c.id)).catch((e: unknown) => {
            if (!(e instanceof Error && e.name === 'TimeoutError')) throw e;
          });
          return;
      }
    },
    async providers() {
      const p = obj(await api('GET', '/provider'));
      const connected = new Set((Array.isArray(p?.['connected']) ? p['connected'] : []).filter((x): x is string => typeof x === 'string'));
      const defaults = obj(p?.['default']) ?? {};
      const all = (Array.isArray(p?.['all']) ? p['all'] : []).map(obj).filter((x): x is Json => !!x);
      return (o.offered ?? ['deepseek', 'anthropic', 'openai', 'openrouter']).flatMap((id) => {
        const x = all.find((a) => a['id'] === id);
        if (!x) return [];
        const models = Object.values(obj(x['models']) ?? {}).map(obj).filter((m): m is Json => !!m)
          .filter((m) => obj(m['capabilities'])?.['toolcall'] === true && m['status'] !== 'deprecated')
          .map((m) => ({ id: `${id}/${str(m['id']) ?? ''}`, name: str(m['name']) ?? str(m['id']) ?? '', date: str(m['release_date']) ?? '' }))
          // Newest first; a long catalog (OpenRouter) is cut to what fits a list on a phone.
          .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 60)
          .map(({ id: mid, name }) => ({ id: mid, name }));
        const suggested = str(defaults[id]);
        return [{ id, name: str(x['name']) ?? id, connected: connected.has(id), models, ...(suggested ? { suggested: `${id}/${suggested}` } : {}) }];
      });
    },
    async setKey(provider, key) {
      await api('PUT', `/auth/${encodeURIComponent(provider)}`, { type: 'api', key });
    },
    async choose(prompt, schema) {
      // Every tool off but the one that returns the JSON: structured output is a tool in OpenCode.
      const ids = await api('GET', '/experimental/tool/ids').catch(() => []);
      const tools = Object.fromEntries((Array.isArray(ids) ? ids : []).filter((i): i is string => typeof i === 'string').map((i) => [i, false]));
      const s = obj(await api('POST', '/session', { title: 'Arquitecto' }));
      const id = str(s?.['id']);
      if (!id) throw new Error('OpenCode returned no session');
      try {
        const model = modelNow();
        const r = obj(await api('POST', `/session/${id}/message`, {
          ...(model ? { model } : {}),
          tools,
          format: { type: 'json_schema', schema, retryCount: 1 },
          parts: [{ type: 'text', text: prompt }],
        }, 60_000));
        const out = obj(r?.['info'])?.['structured'];
        if (out === undefined) throw new Error('sin respuesta estructurada');
        return out;
      } finally {
        await api('DELETE', `/session/${id}`).catch(() => undefined);
      }
    },
    idle(unit) {
      const s = current.get(unit);
      return !awaiting.has(unit) && !(s && busy.has(s));
    },
    stop() {
      stopped = true;
      abort?.abort();
    },
    async release() {
      // Each folder's OpenCode instance goes (it comes back, as it was, on the next request there).
      const dirs = [...new Set((o.units?.() ?? []).map((u) => dirOf(u)).filter((d): d is string => !!d))];
      await Promise.all(dirs.map((d) => api('POST', '/instance/dispose', {}, 15_000, d).catch(() => {})));
    },
  };
}
