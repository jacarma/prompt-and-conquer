import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tr } from './lang.ts';
import { join } from 'node:path';

/**
 * Worlds: each one a project of its own, with its repo, its agent's clone,
 * its history and its orders. One is active at a time; switching restarts the
 * bridge (and the agent, which follows the control file).
 *
 *   <data>/worlds.json          the list, and which one is current
 *   <data>/worlds/<id>/         its event log, orders, harness sessions
 *   <ctl>/world                 the current id, for the agent's container
 */

export interface World {
  id: string;
  name: string;
  /** The map's seed: each world has its own peninsula. */
  seed: number;
  created: string;
}
export interface WorldList {
  current: string;
  worlds: World[];
}

/** What a world id looks like: it becomes a path in three containers. */
export const WORLD_ID = /^mundo-\d{1,4}$/;
/** Files that belong to a world (before worlds, they lived at the top of the data dir). */
const WORLD_FILES = ['events.jsonl', 'orders.json', 'opencode.json'];
/** The map the game always had: the first world keeps it. */
const FIRST_SEED = 7;

export const worldDir = (dataDir: string, id: string): string => join(dataDir, 'worlds', id);

/** The worlds, creating the first one (from the files of before worlds, if any). */
export function openWorlds(dataDir: string, now = new Date()): WorldList {
  const file = join(dataDir, 'worlds.json');
  let list: WorldList | undefined;
  if (existsSync(file)) {
    const v = JSON.parse(readFileSync(file, 'utf8')) as Partial<WorldList>;
    const worlds = (Array.isArray(v.worlds) ? v.worlds : []).filter((w): w is World => typeof w?.id === 'string' && WORLD_ID.test(w.id) && typeof w.name === 'string' && typeof w.seed === 'number');
    if (worlds.length) list = { current: worlds.some((w) => w.id === v.current) ? v.current! : worlds[0]!.id, worlds };
  }
  if (!list) {
    const first: World = { id: 'mundo-1', name: tr('World {n}', { n: 1 }), seed: FIRST_SEED, created: now.toISOString() };
    list = { current: first.id, worlds: [first] };
    mkdirSync(worldDir(dataDir, first.id), { recursive: true });
    for (const f of WORLD_FILES) {
      const old = join(dataDir, f);
      if (existsSync(old)) renameSync(old, join(worldDir(dataDir, first.id), f));
    }
  }
  mkdirSync(worldDir(dataDir, list.current), { recursive: true });
  return list;
}

/** A new world, added to the list (not yet current). */
export function addWorld(list: WorldList, name: string, now = new Date(), rnd = Math.random): World {
  const n = Math.max(0, ...list.worlds.map((w) => Number(w.id.slice('mundo-'.length)))) + 1;
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 40);
  const w: World = { id: `mundo-${n}`, name: clean || tr('World {n}', { n }), seed: 1 + Math.floor(rnd() * 1_000_000), created: now.toISOString() };
  list.worlds.push(w);
  return w;
}

/** Saves the list, and tells the agent's container which world is current. */
export function saveWorlds(dataDir: string, list: WorldList, ctlDir?: string): void {
  const file = join(dataDir, 'worlds.json');
  writeFileSync(`${file}.tmp`, JSON.stringify(list, null, 1));
  renameSync(`${file}.tmp`, file);
  mkdirSync(worldDir(dataDir, list.current), { recursive: true });
  if (ctlDir) {
    writeFileSync(join(ctlDir, 'world.tmp'), `${list.current}\n`);
    renameSync(join(ctlDir, 'world.tmp'), join(ctlDir, 'world'));
  }
}
