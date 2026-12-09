import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { migrateDesign } from '@pac/protocol';

/**
 * The building catalog's ids went from Spanish to English (see OLD_IDS in
 * protocol/architecture.ts). A world saved before that is rewritten once:
 * its event history and its orders, every design in them, with a copy of
 * each file as it was (`*.v1`) and a mark so it never runs again.
 */
const MARK = 'catalog-v2';

/** Every design (an object with base, emblem and facade) anywhere in a JSON value, migrated. */
export function migrateValue(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(migrateValue);
  if (typeof v !== 'object' || v === null) return v;
  const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, migrateValue(x)]));
  return 'base' in o && 'emblem' in o && 'facade' in o ? migrateDesign(o) : o;
}

/** Rewrites a world's files if they are from before; true if it did. */
export function migrateWorld(dir: string): boolean {
  if (existsSync(join(dir, MARK))) return false;
  let changed = false;
  const events = join(dir, 'events.jsonl');
  if (existsSync(events)) {
    const before = readFileSync(events, 'utf8');
    const after = before
      .split('\n')
      .map((line) => {
        if (!line.trim()) return line;
        try {
          return JSON.stringify(migrateValue(JSON.parse(line)));
        } catch {
          return line; // a line cut short by a crash stays as it was
        }
      })
      .join('\n');
    if (after !== before) {
      copyFileSync(events, `${events}.v1`);
      writeFileSync(events, after);
      changed = true;
    }
  }
  const orders = join(dir, 'orders.json');
  if (existsSync(orders)) {
    const before = readFileSync(orders, 'utf8');
    try {
      const after = JSON.stringify(migrateValue(JSON.parse(before)), null, 1);
      if (JSON.stringify(JSON.parse(after)) !== JSON.stringify(JSON.parse(before))) {
        copyFileSync(orders, `${orders}.v1`);
        writeFileSync(orders, after);
        changed = true;
      }
    } catch {
      // unreadable: the orders code deals with it
    }
  }
  if (existsSync(dir)) writeFileSync(join(dir, MARK), '');
  return changed;
}
