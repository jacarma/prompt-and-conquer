# Prompt & Conquer — notes for agents

Mobile-first RTS-style client for steering AI agents. See README.md for the idea and architecture.

## Layout
- `packages/protocol` — AG-UI subset, `game:*` events, pure `reduce()` → `WorldState`, `answer()` → `ResumeInput`. No runtime dependencies.
- `packages/simulator` — scripted scenarios emitting AG-UI events; `Simulator.resume()` continues interrupted runs.
- `apps/client` — Vite + Three.js PWA. `backend.ts` is the only place that knows where events come from.
  - `scene/worldgen.ts` is pure (no three.js): procedural peninsula, tested in Node. `toAscii()` previews a seed.
  - `scene/terrain.ts` renders the map as 16×16 chunks of BatchedMesh; never merge or add static meshes outside it.
- Event tiles are relative to the base centre; convert with `layout.rel()`, never with absolute map coordinates.

## Rules
- TypeScript strict, ESM, `.ts` extensions in relative imports, erasable syntax only (no enums, namespaces or parameter properties): tests run with `node --experimental-strip-types`.
- The world state is a projection of events. Don't add client-side state that a real backend couldn't explain with an event.
- Keep everything about the AG-UI interrupt draft inside `packages/protocol`.
- Anything coming from agents reaches the DOM via `textContent`, never `innerHTML`.
- Rendering is on demand: call `world.wake()` after changing the scene; never add an unconditional render loop.
- Code and identifiers in English; user-facing copy in Spanish.

## Commands
`pnpm test`, `pnpm typecheck`, `pnpm dev`.
