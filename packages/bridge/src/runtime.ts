import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { gameEvent, generateWorld, isGameEvent } from '@pac/protocol';
import type { Port, Remote } from '@pac/protocol';
import type { EventLog } from './log.ts';
import { Translator } from './translate.ts';
import type { HarnessCall, HarnessStatus } from './harness.ts';
import { openCodeHarness } from './opencode.ts';
import { localRepo } from './git.ts';
import { githubPort } from './github.ts';
import type { GithubPort } from './github.ts';
import type { SealKey } from './seal.ts';
import { Orders } from './orders.ts';
import type { Repo, Step } from './orders.ts';
import { classifierArchitect, keywordArchitect, modelArchitect } from './architect.ts';
import { worldDir } from './worlds.ts';
import type { World } from './worlds.ts';
import type { ServerOptions } from './server.ts';
import { bridgeLang, tr } from './lang.ts';
import { DEFAULT_RULES, commitRules, ensureRepo, parseRules, readRulesFile, withRules } from './rules.ts';

/** What every world shares: the bridge's configuration, the settings, the one preview. */
export interface Shared {
  dataDir: string;
  /** The first drone's name (the others are dron-2, dron-3…). */
  unit: string;
  /** Where the drones' clones are, in the agent's container (`<workspace>/<world>[--dron-N]`). */
  workspace?: string;
  /** Where the worlds' bare repos are (`<root>/w/<world>`), and how the agent sees its project. */
  repoRoot?: string;
  repoUrl?: string;
  player?: string;
  opencode: { url: string; password?: string };
  offered: readonly string[];
  model: () => string | undefined;
  /** Drones at once, in each world. */
  drones: () => number;
  architect: { url?: string; model?: string; key?: string; keywords?: boolean };
  seal: SealKey;
  /**
   * The one preview (it serves the world being looked at). `show` makes this
   * world the one it serves, and opens or closes it as the world left it.
   */
  preview?: { open(): Promise<void>; close(): Promise<void>; show(id: string): Promise<void>; publicUrl?: string; publicPort?: number };
}

/** A world at work: its agents, orders, GitHub port; what the server needs from it. */
export interface WorldRuntime {
  connected(): boolean;
  /** Something under way: orders waiting, being talked about or built. A busy world doesn't sleep. */
  busy(): boolean;
  /** Queued orders go out, if there are drones for them (after the settings change). */
  drain(): void;
  /** What the preview says, while it serves this world. */
  portFeed(p: Port): Promise<void>;
  /** The server's routes for this world. */
  api: Pick<ServerOptions, 'onResume' | 'onOrder' | 'rules' | 'github' | 'port'>;
  /** Goes to sleep: no more events, and OpenCode lets go of its folders. */
  stop(): Promise<void>;
}

const lastOf = <T>(log: EventLog, name: string) => (log.since().filter((e) => isGameEvent(e) && e.name === name).at(-1) as { value: T } | undefined)?.value;

/** Whether the world's port was left open (so the preview opens when it is looked at). */
export const portLeftOpen = (log: EventLog): boolean => { const p = lastOf<Port>(log, 'game:port'); return !!p && p.state !== 'closed'; };
export const lastPort = (log: EventLog): Port | undefined => lastOf<Port>(log, 'game:port');

export function startWorld(world: World, log: EventLog, sh: Shared): WorldRuntime {
  const worldData = worldDir(sh.dataDir, world.id);
  const tag = `[${world.id}]`;
  const translator = new Translator();
  const publish = (events: readonly Parameters<EventLog['append']>[0][]) => { for (const e of events) log.append(e); };

  const repoDir = sh.repoRoot ? join(sh.repoRoot, 'w', world.id) : undefined;
  let github: GithubPort | undefined;
  let githubWeb: string | undefined;
  const repo: Repo | undefined = repoDir ? localRepo(repoDir, sh.repoUrl || repoDir, () => githubWeb) : undefined;

  const units = () => Array.from({ length: sh.drones() }, (_, i) => (i === 0 ? sh.unit : `dron-${i + 1}`));
  const home = sh.workspace ? `${sh.workspace}/${world.id}` : undefined;
  const dirOf = (u: string) => (home ? `${home}${u === sh.unit ? '' : `--${u}`}` : undefined);
  const harness = openCodeHarness({
    url: sh.opencode.url,
    ...(sh.opencode.password ? { password: sh.opencode.password } : {}),
    model: sh.model,
    file: join(worldData, 'opencode.json'),
    defaultUnit: sh.unit,
    offered: sh.offered,
    dirOf,
    units,
    // Another world's folder isn't ours (a world's clones: <home> and <home>--dron-N).
    ...(home ? { owns: (d: string) => d === home || d.startsWith(`${home}--`) } : {}),
  });

  const a = sh.architect;
  const architect = a.url && a.model
    ? classifierArchitect({ url: a.url, model: a.model, ...(a.key ? { key: a.key } : {}) })
    : harness.choose && !a.keywords ? modelArchitect((prompt, schema) => harness.choose!(prompt, schema)) : keywordArchitect;

  let apply: (step: Step) => void = () => {};
  const orders = new Orders({
    translator, architect, units, authorOf: (u) => (sh.workspace ? `dron-${units().indexOf(u) + 1}` : undefined), file: join(worldData, 'orders.json'), ...(repo ? { repo } : {}), ...(sh.player ? { player: sh.player } : {}),
    later: (step) => apply(step),
    // The same peninsula the client draws from the seed: buildings go on free flat land.
    map: generateWorld({ seed: world.seed }),
  });
  publish(orders.reopen());
  void orders.backfill().then(publish);

  const call = (c: HarnessCall) => {
    harness.call(c).catch((e: unknown) => {
      const why = e instanceof Error ? e.message : String(e);
      // A lost message would leave its order waiting forever: the player decides.
      if (c.type === 'send') apply(orders.undelivered(c.unit, why));
      else log.append({ type: 'RUN_ERROR', message: tr('{harness} didn\'t accept the answer: {why}', { harness: harness.name, why }) });
    });
  };
  apply = (step: Step) => {
    publish(step.events);
    for (const c of step.calls) call(c);
    // A drone may have come free (or a building): queued orders go out.
    if (step.events.length || step.calls.length) {
      const next = orders.drain();
      if (next.events.length || next.calls.length) apply(next);
    }
  };
  const applyLater = (p: Promise<Step>) => p.then(apply, (e: unknown) => log.append({ type: 'RUN_ERROR', message: tr('Error with the order: {error}', { error: e instanceof Error ? e.message : String(e) }) }));

  let lastStatus = '';
  let connected = false;
  const onStatus = (s: HarnessStatus) => {
    const line = s.state === 'connected' ? tr('Connected to {harness}', { harness: harness.name }) : tr('No connection to {harness}', { harness: harness.name });
    connected = s.state === 'connected';
    console.log(`[bridge] ${tag} ${line}${s.state === 'disconnected' ? ` (${s.reason})` : ''}`);
    // Only transitions reach the game log, not every reconnect attempt.
    if (line === lastStatus) return;
    lastStatus = line;
    if (s.state !== 'connected') log.append({ type: 'RUN_ERROR', message: line, code: 'harness_disconnected' });
  };

  harness.start({
    event: (e) => {
      publish(translator.event(e));
      if (e.type === 'steps') apply(orders.steps(e.unit, e.steps));
      // After (re)connecting: an order the agent isn't on, with nothing left to arrive, would wait forever.
      if (e.type === 'pending') {
        setTimeout(() => {
          for (const u of units()) if (harness.idle(u) && orders.active(u) && !orders.active(u)!.decision) apply(orders.undelivered(u));
        }, 10_000);
      }
      // A subscription whose session couldn't be renewed, or a key that stopped working: the player signs in again.
      if (e.type === 'turn_end' && e.error && /\b401\b|unauthori[sz]ed|invalid[ _-]?(api[ _-]?)?(key|token)|expired|authentication/i.test(e.error)) {
        publish([gameEvent('game:notice', { message: tr('The model provider doesn\'t accept the session or the key: on the computer, sign in again with ./start.sh --provider') })]);
      }
      if (e.type === 'turn_end') {
        applyLater(orders.turnEnded({ unit: e.unit, state: e.state, ...(e.text !== undefined ? { text: e.text } : {}), ...(e.error ? { error: e.error } : {}) }));
      }
    },
    status: onStatus,
  });

  // The GitHub port: the world's main copied to GitHub, by the bridge (the token never reaches the agent).
  if (repoDir && repo) {
    const lastRemote = lastOf<Remote>(log, 'game:remote');
    let lastRemoteJson = JSON.stringify(lastRemote ?? null);
    githubWeb = lastRemote?.url;
    github = githubPort({
      file: join(worldData, 'github.json'),
      gitDir: repoDir,
      head: () => repo.head(),
      publish: (r) => {
        githubWeb = r.state === 'closed' ? undefined : r.url;
        const j = JSON.stringify(r);
        if (j === lastRemoteJson) return;
        lastRemoteJson = j;
        const notice = r.state === 'failed' ? tr('GitHub: main couldn\'t be copied: {error}', { error: r.error ?? 'error' }) : r.state === 'closed' ? tr('The GitHub port, closed: nothing is copied any more.') : undefined;
        publish([gameEvent('game:remote', r), ...(notice ? [gameEvent('game:notice', { message: notice })] : [])]);
      },
    });
  }

  // The project's rules (AGENTS.md, the player's). A brand-new world starts with the game's defaults.
  let rulesLock: Promise<unknown> = Promise.resolve();
  const saveRules = (text: string, message: string) => {
    const p = rulesLock.then(() => commitRules(repoDir!, text, message));
    rulesLock = p.catch(() => {});
    return p;
  };
  if (repoDir) {
    void ensureRepo(repoDir).then(() => readRulesFile(repoDir)).then((f) => {
      if (!f.main) return saveRules(withRules('', DEFAULT_RULES, bridgeLang()), tr('Project rules, the starting ones'));
      return undefined;
    }).catch((e: unknown) => console.error(`[bridge] ${tag} starting rules`, e));
  }

  // The port. The one preview serves the world being looked at; what it says counts here
  // only once the player has opened the port in this world, and only about this world's commits.
  let portOwned = log.since().some((e) => isGameEvent(e) && e.name === 'game:port' && (e.value as Port).state !== 'closed');
  let lastPortState = lastPort(log);
  const ours = (sha: string) => !repoDir ? Promise.resolve(true) : new Promise<boolean>((res) => execFile('git', ['-c', 'safe.directory=*', `--git-dir=${repoDir}`, 'cat-file', '-e', `${sha}^{commit}`], (err) => res(!err)));

  return {
    connected: () => connected,
    busy: () => orders.all().some((o) => o.phase === 'queued' || o.phase === 'talking' || o.phase === 'building'),
    drain: () => apply(orders.drain()),
    async portFeed(p) {
      if (!portOwned) return;
      if (p.sha && !(await ours(p.sha))) return;
      const was = lastPortState;
      lastPortState = p;
      const short = p.sha ? ` (${p.sha.slice(0, 7)})` : '';
      const stopped = p.state === 'failed' ? p.arch?.find((x) => x.state === 'failed')?.name : undefined;
      const notice =
        p.state === 'ready' ? tr('The port: new version ready{sha}', { sha: short })
        : stopped ? tr('The port: version{sha} stopped at the arch: «{piece}» didn\'t pass', { sha: short, piece: stopped })
        : p.state === 'failed' ? tr('The port: version{sha} doesn\'t start: {error}', { sha: short, error: p.error ?? 'error' })
        : p.state === 'unsupported' && was?.state !== 'unsupported' ? tr('The port doesn\'t know what to show: {error}', { error: p.error ?? '' })
        : p.state === 'closed' ? tr('The port, closed')
        : undefined;
      publish([gameEvent('game:port', p), ...(notice ? [gameEvent('game:notice', { message: notice })] : [])]);
      // A building whose version doesn't run isn't really standing: its agent can fix it.
      if (p.state === 'failed' && p.sha) apply(orders.portFailed(p.sha, p.error ?? 'error', p.log, stopped));
    },
    api: {
      onResume: (input) => {
        const { calls, events, local } = translator.resume(input);
        publish(events);
        for (const c of calls) call(c);
        for (const x of local) applyLater(orders.answer(x));
      },
      onOrder: (text, moduleId) => {
        if (!connected) return { ok: false, status: 503, message: tr('No connection to {harness}.', { harness: harness.name }) };
        const r = orders.order(text, moduleId);
        if ('unknown' in r) return { ok: false, status: 404, message: tr('That building wasn\'t built by an agent: it can\'t be improved from here.') };
        apply(r);
        return { ok: true };
      },
      ...(sh.preview ? { port: {
        open: async () => { portOwned = true; await sh.preview!.show(world.id); await sh.preview!.open(); },
        close: async () => { await sh.preview!.show(world.id); await sh.preview!.close(); },
        ...(sh.preview.publicUrl ? { publicUrl: sh.preview.publicUrl } : { publicPort: sh.preview.publicPort ?? 8081 }),
      } } : {}),
      ...(repoDir ? { rules: {
        get: async () => {
          const f = await readRulesFile(repoDir).catch(() => ({ text: undefined }));
          const kept = f.text === undefined ? undefined : parseRules(f.text);
          return { text: f.text ?? '', rules: kept ?? DEFAULT_RULES, form: f.text === undefined || !!kept };
        },
        save: async (b) => {
          try {
            const now = (await readRulesFile(repoDir)).text ?? '';
            const text = 'text' in b ? b.text : withRules(now, b.rules, bridgeLang());
            const done = await saveRules(text, tr('Project rules, changed from the game'));
            if (done) publish([gameEvent('game:notice', { message: tr('Rules saved: the drones follow them from their next order.') })]);
            return undefined;
          } catch (e) {
            console.error(`[bridge] ${tag} rules`, e);
            return tr('The rules couldn\'t be saved.');
          }
        },
      } } : {}),
      ...(github ? { github: { open: github.open, close: github.close, seal: sh.seal } } : {}),
    },
    async stop() {
      harness.stop();
      github?.stop();
      await harness.release?.();
    },
  };
}
