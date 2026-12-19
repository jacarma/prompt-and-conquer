# Prompt & Conquer — notes for agents

Mobile-first RTS-style client for steering AI agents. See README.md for the idea and docs/architecture.md for how it is built.

## Layout
- `packages/protocol` — AG-UI subset, `game:*` events, pure `reduce()` → `WorldState`, `answer()` → `ResumeInput`. No runtime dependencies.
  - `worldgen.ts` is pure: procedural peninsula from a seed, tested in Node. `toAscii()` previews a seed. Here so the bridge sees the same map the client draws.
  - `sites.ts`: where each new building goes (`nextSite()`): free flat land nearest the camp, spaced out; the clearing first, then meadows and woods. The bridge picks, the client draws.
- `packages/simulator` — scripted scenarios emitting AG-UI events; `Simulator.resume()` continues interrupted runs.
- `apps/client` — Vite + Three.js PWA. `backend.ts` is the only place that knows where events come from.
  - `scene/heightfield.ts` is pure too: the tile levels as a continuous height field (flat tile cores, straight ramps, heights near a step snapped onto it, rivers as channels). The ground and everything standing on it read it.
  - `scene/landmesh.ts` meshes the field with `delatin`: one flat-shaded mesh, one solid colour per triangle by its corners' heights. Fix artefacts in the field, not with colour thresholds.
  - `scene/terrain.ts` places the props (trees, rocks, the pass's path) as 16×16 chunks of BatchedMesh; add props there, never as loose meshes. A prop stands only where the field has a terrace under it, and is hidden where a building stands.
  - `tutorial/`: what opens with no bridge (Netlify). `backend.ts` scripts the events a bridge would send (an order, the ports); `guide.ts` shows one step at a time and, with `?tutorial=auto`, taps through them itself (the video).
  - In `pnpm dev`, a long press on the land writes the triangle under it to `apps/client/.reports/terrain.jsonl`: read it when the user reports terrain artefacts.
- Event tiles are relative to the base centre; convert with `layout.rel()`, never with absolute map coordinates.

## Rules
- TypeScript strict, ESM, `.ts` extensions in relative imports, erasable syntax only (no enums, namespaces or parameter properties): tests run with `node --experimental-strip-types`.
- The world state is a projection of events. Don't add client-side state that a real backend couldn't explain with an event.
- Keep everything about the AG-UI interrupt draft inside `packages/protocol`.
- Anything coming from agents reaches the DOM via `textContent`, never `innerHTML`.
- Rendering is on demand: call `world.wake()` after changing the scene; never add an unconditional render loop.
- English first, Spanish as an option: code, identifiers and user-facing copy in English; each piece of copy goes through `t()` (client) or `tr()` (bridge) with its Spanish in `packages/protocol/src/i18n.ts` (a test fails if one is missing). Prompts to agents are in English and end with the player's language. Commit messages in English.

## Commands
`pnpm test`, `pnpm typecheck`, `pnpm dev`.
