import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { AguiEvent } from '@pac/protocol';

type Listener = (e: AguiEvent, index: number) => void;

/**
 * Every AG-UI event the bridge has published, in order. The world state is a
 * projection of events, so a client that connects late (or reconnects) gets
 * the whole log and rebuilds the same world. Kept as JSON lines on disk so a
 * restart doesn't wipe the map.
 */
export class EventLog {
  private events: AguiEvent[] = [];
  private listeners = new Set<Listener>();
  private readonly file: string | undefined;

  constructor(file?: string) {
    this.file = file;
    if (!file) return;
    mkdirSync(dirname(file), { recursive: true });
    let text = '';
    try {
      text = readFileSync(file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        this.events.push(JSON.parse(line) as AguiEvent);
      } catch {
        // A line cut short by a crash: skip it.
      }
    }
  }

  get length(): number {
    return this.events.length;
  }

  /** Events from `from` (an index) onwards. */
  since(from = 0): readonly AguiEvent[] {
    return this.events.slice(Math.max(0, from));
  }

  append(e: AguiEvent): void {
    const stamped: AguiEvent = { ...e, timestamp: e.timestamp ?? Date.now() };
    const index = this.events.push(stamped) - 1;
    if (this.file) appendFileSync(this.file, `${JSON.stringify(stamped)}\n`);
    for (const l of this.listeners) l(stamped, index);
  }

  on(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}
