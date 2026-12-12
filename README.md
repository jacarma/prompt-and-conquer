# Prompt & Conquer

*How to install and play: [INSTALL.md](INSTALL.md).*

A mobile-first RTS-style (real-time strategy) interface for steering AI agents that work on your real projects.

Each project is a game. It starts as untouched land: mountains, forests, a river. Every module the agents build (landing page, auth, API…) shows up as a building that grows. When an agent needs a decision, a marker appears on the map and you pick from a few options in seconds. Production incidents are fires to put out, and business is territory to conquer across the river.

The idea is to replace endless scrolling with something just as quick for idle moments, but that leaves something useful behind.

## Status

It works with real agents: [OpenCode](https://opencode.ai) in a local sandbox (`infra/sandbox/`), with any model provider. You order something from your phone, the agent asks, plans and builds, and a building is only finished when there is a new commit. Without agents, the map runs on a **simulator**. The plan for letting others try it is in [`docs/mvp-plan.md`](docs/mvp-plan.md) (in Spanish).

## Architecture

```
 agent backend                 protocol                        client (PWA)
 ┌──────────────────┐   AG-UI + game:* events    ┌───────────────────────────────┐
 │ simulator        │ ─────────────────────────► │ store: reduce(state, event)   │
 │ OpenCode (bridge)│ ◄───────────────────────── │ World3D (Three.js) + overlay  │
 └──────────────────┘   resume (answers)         │ decision card                 │
                                                 └───────────────────────────────┘
```

- **`packages/protocol`**: the contract. A subset of [AG-UI](https://docs.ag-ui.com) (runs, interrupts with a `responseSchema`, `CUSTOM` events), the `game:*` events, and `reduce()`, a pure projection from events to `WorldState`. If the map shows something, there is an event behind it. It also holds what both ends must agree on: the building catalog, the map generator and where each new building goes.
- **`packages/simulator`**: scripted scenarios that speak AG-UI just as a real backend would. Runs end in interrupts and only continue when the `resume` arrives. `firstWeek` lands the mothership, builds the base, asks about login, discovers a community and starts a production fire.
- **`packages/bridge`**: the agent adapter (OpenCode). It translates its turns, tools, questions and permissions into AG-UI, runs the orders (from construction site to finished building) and serves the PWA with an SSE stream. See its README and `infra/sandbox/` to run it isolated.
- **`apps/client`**: a PWA with Vite and Three.js. Perspective camera, on-demand rendering (it stops completely after 12 s without activity) and HTML overlays.
  - **The map** (`packages/protocol/src/worldgen.ts`) is procedural and deterministic per seed: a 48×64-tile peninsula closed to the north by a mountain range with a single pass, with sea around it, a river, lakes and forests. The base starts in a clearing inland. The coast (ports: public sites, sales channels) and the pass (defences) are the ways out to the world.
  - **The terrain is a single mesh**: the tile heights become a continuous field (`scene/heightfield.ts`) that `delatin` approximates with as few triangles as possible, each one a solid colour (`scene/landmesh.ts`). **What stands on it comes in chunks** of 16×16 tiles, with one `BatchedMesh` per material in each chunk. Chunks out of view are culled whole, so the cost per frame depends on what is visible, not on the size of the map. Shadows follow the camera and switch off when zoomed far out.

### Design decisions

- **Event tiles are relative to the base.** The backend doesn't need to know how the map was generated.
- **The world state is a projection of events.** The client makes nothing up: no event, no building, fire or marker.
- **Decisions are standard AG-UI interrupts** (`reason: "input_required"`). The options go as an `enum` in the `responseSchema` (for any AG-UI client) and with labels in `metadata["game:options"]` (for this game). See `decisionInterrupt()`.
- **No partial answers.** AG-UI requires answering all of a run's open interrupts at once. `answer()` keeps the answers until it has them all and only then returns the `ResumeInput`.
- **Nothing goes out without approval.** Conquest actions (publishing, replying, sending) always go through a decision.
- **The backend is swappable.** The client only sees AG-UI events: simulator or bridge is up to `apps/client/src/backend.ts`. And the bridge only sees the types in `harness.ts`: another harness would be another adapter.

## Usage

Requires Node ≥ 22.6 and pnpm.

```sh
pnpm install
pnpm dev          # open the URL Vite prints (also reachable from a phone on the same network)
pnpm test         # every package's tests (node --test with strip-types)
pnpm typecheck
```

Without a bridge the game opens on the **tutorial** (`apps/client/src/tutorial/`): a guided first order, the preview port and the GitHub port, all scripted, no server needed. `?tutorial=auto` plays it by itself, with a visible finger, to record the video; `?lang=en|es` picks the language. `?backend=sim` plays the older demo scenario instead, and `?speed=4` plays it four times faster.

With real agents, the game is served by `packages/bridge`, and the PWA detects it by itself (see `infra/sandbox/`). To try it without an agent or any cost there is a fake OpenCode that plays every order the same way: a question, the plan, a permission, three steps and done:

```sh
pnpm build
node --experimental-strip-types packages/bridge/scripts/fake-opencode.ts
OPENCODE_URL=http://127.0.0.1:4096 PAC_STATIC_DIR=../../apps/client/dist pnpm --filter @pac/bridge start   # the #pair=… link in the log
```

`?backend=sim` or `?backend=bridge` force one or the other. `PAC_BRIDGE=http://127.0.0.1:8080 pnpm dev` proxies to a local bridge while you work on the client.

## Deployment

Netlify publishes every push to `main` at https://prompt-and-conquer.netlify.app (settings in `netlify.toml`). GitHub Actions runs tests, typecheck and build on every push and PR.

## Next steps

See [`docs/mvp-plan.md`](docs/mvp-plan.md): the MVP1 milestones and what comes after.

## Credits

3D models: [Kenney](https://www.kenney.nl) kits (Tower Defense, Nature, Castle, City, Food, Pirate, Watercraft, Car, Train, Space, Space Station, Furniture), under the CC0 licence. The licences are in `apps/client/public/models/`.
