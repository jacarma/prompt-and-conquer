import { answer, initialWorld, reduce } from '@pac/protocol';
import type { AguiEvent, WorldState } from '@pac/protocol';
import type { Backend } from './backend.ts';

type Listener = (state: WorldState, prev: WorldState) => void;

/** The world state, fed by the backend's events and by the player's answers. */
export function createStore(backend: Backend) {
  let state = initialWorld();
  const listeners = new Set<Listener>();
  const set = (next: WorldState) => {
    const prev = state;
    state = next;
    if (next !== prev) for (const l of listeners) l(next, prev);
  };
  backend.on((e: AguiEvent) => set(reduce(state, e)));
  return {
    get: () => state,
    subscribe(l: Listener) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    /** `null` cancels the decision; `text` goes with options that ask for it. */
    decide(interruptId: string, choice: string | null, text?: string) {
      const res = answer(state, interruptId, choice, text);
      set(res.state);
      if (res.resume) backend.resume(res.resume);
    },
  };
}

export type Store = ReturnType<typeof createStore>;
