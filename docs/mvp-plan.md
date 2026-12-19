# Plan: MVP1, so others can try it

Status as of 10 December 2026. Overrides the decisions in `sandbox-plan.md` where they clash (OpenClaw, Forgejo, LAN access).

## Progress

- **Milestone 0, done.** The agent can no longer reach the bridge (`pac-control` network), pairing token on every API route and a `Host` check. Phone paired by QR on 6 December: first order from the phone ("24h flip clock") end to end, with the port.
- **Milestone 1, done: OpenCode works.** Tested in the sandbox (OpenCode 1.19.6, DeepSeek V4 Flash): its question tool (options, description and free-text answer), the to-do list with its own events (`todo.updated`), each tool's activity with its arguments, answerable permissions, end of turn (`session.idle`), JSON output constrained to a schema (for the architect: no tools, or it reads files before answering), cost per message, and OAuth login through the API (untested: no subscription). Details: the first request to a freshly started OpenCode takes ~30 s (it prepares the project); answering a permission keeps the HTTP request open until the tool carries on; it downloads its model catalogue from `models.opencode.ai` (on the allowlist).
- **Milestone 2, done.** `harness.ts` (neutral types), `opencode.ts` (the adapter), translator and orders with no trace of OpenClaw; OpenClaw and Forgejo out of the sandbox. The project is a bare git repo in a volume (`/repo`), migrated from Forgejo with its history. Each order is a new OpenCode session. If a message doesn't arrive, or after a restart the agent is no longer on the order, a decision appears to retry or discard; discarding stops the agent. Tested end to end (`scripts/e2e.ts`): "Persistent counter", from order to finished building with two commits, in 34 s. To develop without spending: `scripts/fake-opencode.ts`.
- **Milestone 5, done (without drawing the ship).** `packages/preview` (supervisor: watches `main`, builds each commit in its own folder, switches version only when the new one works) and `preview` in the sandbox. Published on `:8081` by Caddy behind a gate in the bridge: single-use pass → `HttpOnly` cookie for the port's origin. State in the world (`game:port`) and port card in "Explore". Tested in the sandbox with the real project (the showcase and the counter). If the version a building left doesn't start, a decision appears on that building so its agent fixes it (an improvement with the error and the log). Missing: the port and the ships on the map.
- **Milestone 8, done.** The architect is the agent's default model (`modelArchitect`, via `harness.choose()`: OpenCode's JSON output with every tool switched off except the one that returns it). Base, emblem, second emblem for variety, and clock, in one question (~2 s). Construction no longer waits for the architect. The dedicated classifier remains an option.
- **Milestone 3, done (see "GitHub port").** Before: "only on my machine" (the bare repo) and an optional origin repo (GitHub, GitLab): a hook copies `main` on every push, never forcing, with a single-repo token; the cards link to its commits. Missing: opening it from the game as the GitHub port, with its checks (empty repo, no secrets, token permissions), and moving the copy into the bridge (today the token is in the agent's container). "Bring in a copy" is out of MVP1.
- **Milestone 6, done.** Pairing by QR (`scripts/pair.ts`, with the public key for encryption), tested with a phone; the access-level warning is in the settings. Tailscale is out of MVP1 (see "Later"); its compose profile stays, untested.
- **Milestone 9, in part.** `LICENSE` (MIT) and `INSTALL.md`. Missing: camera and video.
- **Closable port on the map, done.** "Close the port" on its card (the supervisor stops the server and deletes the version; the world forgets the port). On the map: a watchtower on the coast and its sailing boat; tapping it opens the card.
- **Worlds, done.** Each world with its repo (`/repo/w/<id>`), the agent's clone (`/workspace/<id>`), its history, orders and sessions (`/data/worlds/<id>`) and its map (its own seed). The bridge writes the current world to a volume the agent can only read (`/ctl/world`); the agent's container follows it and restarts OpenCode there; the port serves `/repo/current`. Switching world restarts the bridge and the game reloads (on every device). What existed before is "World 1", with its history and its map. You enter by tapping the project's name, at the top.
- **GitHub port, done and tested with a real repo** (10 December, from the phone). It's opened from "Explore": the game guides you to create an empty repo and a *fine-grained* token. Pasting the token is enough: the repo is the only one it reaches (GitHub adds just the read-only "Metadata" permission, which lets it be listed); if it reaches several, the game offers them in a list with a warning (the token can write to all of them). It checks the token (reaches the repo, isn't classic, can't read secrets or administer) and that the repo is empty or has a history the world already has. It copies each new `main` without forcing, from the bridge; the token is in `/data/worlds/<id>/github.json` (600). Only the bridge reaches GitHub (fixed IP and a squid rule); the agent doesn't. The hook and the `PAC_UPSTREAM_*` variables are gone. Secrets from the phone travel in a *sealed box* with the QR's public key (`seal.ts` in client and bridge); in clear, only from this computer.
- **Settings and English, done.** Shared dictionary in `packages/protocol/src/i18n.ts` (the key was the Spanish text; since December 2026 it is the English one, see below); `t()` in the client, `tr()` in the bridge; the page is translated on load. Tests fail if any text is left without English. In English, every message to the agent gets an instruction to write in English (its instructions stay in Spanish). Gear at the top: language, provider (DeepSeek, Anthropic, OpenAI, OpenRouter), its key (encrypted from the phone; the bridge gives it to OpenCode with `PUT /auth`), model (from OpenCode's catalogue, only those that use tools) and the access warning (milestone 6). If no provider has a key, it opens by itself on entry. Model and language in `/data/settings.json`; `PAC_MODEL` remains as the default.
- **Installation README in English, done:** `INSTALL.md`.
- **`start.sh` and providers, done (subscriptions untested).** `./start.sh` installs, starts and opens the game already paired (QR for the phone with `--phone`). Providers with `./start.sh --provider`: the agent stopped, OpenCode's sign-in in a separate container (`signin`) with direct egress, and then only the domains of the providers with a session in the proxy (`providers.tsv` → `squid/allowlist.active.txt`). Keys no longer go in the compose file or the game; ⚙ picks the model and the language. If the provider's session fails, there's a warning in the game.
- **The town-hall mothership, done.** A mothership landed at the camp (simple shapes); the crew drones leave from it and return.
- **Several agents in parallel, done (untested with real orders).** One clone per drone (`/workspace/<world>--dron-N`, created by the agent's container from `/ctl/drones`); a single OpenCode with one instance per folder (`?directory=`) and all its events through `/global/event`. Orders go to a free drone or wait at the mothership ("SHIP · N QUEUED"); one drone per building. Each agent runs `git pull --rebase` before pushing and resolves conflicts; if it can't, it asks. Limit in ⚙ (1 to 4, 2 by default).
- **Orders split into several projects, done (untested with real orders).** The agent gets the list of buildings and can split its plan into "PARTES:" (parts), each in a new or existing building; the game turns them into projects of their own, already agreed, each with its drone (or in the queue). An agent's subagents show as helper drones on its building. Each clone signs its commits as its drone, and a project is only built with new commits from its drone.
- **World rules, done.** The `AGENTS.md` at the repo root belongs to the player (OpenCode reads it by itself); the game's rules stay separate (`/etc/pac/AGENTS.md`). It's edited by tapping the mothership: "Simple" (architecture, language, linters, tests, libraries, written as a block between markers that stores the choices) or "Text" (the whole file; what's outside the block isn't touched). Each change is a commit by "jugador" (the player) on `main` (the bridge writes to the repo only for this). A new world starts with the default rules: one module per feature, the showcase, reorganise only what you touch and is cheap. The showcase (the entry point: `index.html`, bootstrap, global styles) is in the game's rules.
- **Worlds in parallel, done (untested with real orders).** All worlds run at once: a single bridge with one `runtime` per world (its agent, orders, queue, GitHub port) and a single OpenCode for all of them (one instance per folder; each world only handles events from its folders). Each world's routes go under `/w/<id>/`. A world wakes up when you look at it or if it has unfinished orders, and goes to sleep after 10 minutes with nobody looking and nothing running (OpenCode releases its folders with `/instance/dispose`). Drone limit per world. The game opens on the worlds screen (one card per world with buildings, projects in progress, decisions and last activity, and one to found a new one); the world's name, at the top, goes back to it. A single preview port: it follows the last world viewed (and only counts what it says about that world's commits).
- **Perspective camera, done:** 22° field of view, tilted 40° and rotated 15° (at 45° the buildings hid each other; at 0° it looked flat). `?yaw=` to try other rotations.
- **Terrain, done (stops here).** Smaller map (48×64, a quarter of the previous one). Tile heights become a continuous field (`heightfield.ts`: flat core, straight ramps, rivers as channels) that `delatin` turns into a single mesh of flat-coloured triangles (`landmesh.ts`), with an earth wall at the edge. Trees and rocks from Kenney's Nature Kit (CC0) only on terraces. The river rises at the foot of the mountain range. In `pnpm dev`, a long press reports the triangle to `apps/client/.reports/terrain.jsonl`. Screenshots without a phone: `scripts/shot.sh` (headless Chrome). Minor pending item, outside MVP1: sand on the coast.
- **Extended building catalogue, done.** Ids in English (models choose better in English; the player doesn't see them): 11 building types (new: rocket, hangar, antenna, laboratory and stone watchtower, from the Space Kit and the Pirate Kit) and about 200 emblems from 9 Kenney kits (food, space, nature, vehicles, trains, ships, pirates, castle). Descriptions only for the building types and ambiguous emblems; Spanish and English labels for the keywords. Older worlds are migrated once when the bridge starts (copy in `*.v1`). The optional classifier asks in rounds of 50. Each model is downloaded only when a building uses it.
- **Polish of 10 December, done.**
  - **Labels:** at façade height, on the camera side (`?labels=floor|facade|roof`); if two collide, only the nearest is shown, and the hidden one doesn't take taps.
  - **Where each building goes** (`packages/protocol/src/sites.ts`, chosen by the bridge): free flat land as close to the camp as possible, 3 tiles from the others; first the clearing, then meadows and woods (trees under a building are hidden). `worldgen.ts` moves to the protocol so the bridge sees the same map.
  - **Improvements without extra buildings:** if an improvement's plan invents project ids, its parts go to the building with the same name or to the one being improved, one per building. Tested: an order with two new buildings works.
  - **Drones:** they work around the building's box (plus a margin), on the faces towards the camera, without going through it.
  - **Catalogue:** centred models (the Space Kit pieces come with an offset origin), a truly round laboratory (four quarters), more hangars, the antenna becomes an emblem and its base is a "technical tower". New emblems: the Space Station Kit's monitor as "computer" and 16 pieces of furniture from the Furniture Kit (laptop, bed, sofa, fridge, washing machine, radio…).
  - **The mothership landing** (milestone 7, instead of the founding ship): a `game:world_founded` event when a world is founded; if the world is less than 2 minutes old, the mothership comes down from the sky, raises dust, turns on its lights and lowers the ramp (~5 s); a tap skips it. Tested on the phone.
- **Pending for MVP1:**
  - **To do:** the building ↔ files map (from each drone's commits; the showcase as a building of its own; the list with its files when planning the parts); milestone 4 (CI green, there's now a real GitHub repo to test it); finishing the camera and the video (milestone 9, with the screen in front of me).
  - **Done but not really tested:** several drones and worlds in parallel (one real session with 2 drones in 2 worlds is enough); the subscriptions; installing on a clean machine with `INSTALL.md` and `./start.sh` (only tested on the development Mac).
  - **Before anyone else tries it:** `PAC_BIND` is now `127.0.0.1` by default; only the local `.env` opens it to the Wi-Fi.
  - Lesson: a context-free "carry on" to an agent in a new session sets it doing things on its own (it started polishing the Tetris without anyone asking; it stopped before pushing anything). Retrying now sends the order's original message.

## Open questions (to discuss)

- **The port on the map, unseen:** watchtower on the coast tile and a sailing boat (at the dock with the version ready, out at sea while it builds, listing if it fails). Sizes and positions by eye; if the coast tile is a hill or woodland, the tower can end up sunk or hidden.
- **Port passes:** closing and reopening the port doesn't invalidate the cookies of phones that already got in (they're derived from the pairing token). Fine like that, or should closing kick everyone out?

- **English first (December 2026), after opening the code on GitHub:** English is the default everywhere and Spanish the option. Copy is written in English and the dictionary gives Spanish; the first run takes the computer's language (`start.sh` writes `PAC_LANG`), the demo the browser's. Prompts to the agent are in English and end with the language the player reads; the markers are `PLAN:`, `PARTS:` and `BUILT:` (the Spanish ones still read). Still in Spanish: the building studio (our own tool) and what's already in a world's history (it was written in its language).
- **Untested subscriptions:** ChatGPT, Copilot, OpenCode Go and the GLM, Kimi, Qwen and MiniMax plans go through `./start.sh --provider`, but I haven't been able to sign in with any of them (they're yours). The renewal domains in `providers.tsv` are the ones I know: if one fails to renew, `./scripts/blocked.sh` will say which is missing.
- **The repo's collaborators and secrets:** with a "Contents"-only token they can't be read, so they aren't checked; what's checked is that the token can't do more. Asking for a new repo is enough.

## Goal

That someone who isn't us tries, on their own machine, with their own key, the core experience: **giving orders to an agent from the phone and watching the city grow**, with questions, honest progress and a building you can visit. Anything that doesn't help with that is out of MVP1.

## Decisions

### Security and access
- **A single profile: Sandbox** (the current one). The agent lives in an isolated network; it only gets out through the allowlist proxy. The Fast and Strict profiles, later.
- **The bridge, out of the agent's reach.** Today the agent's container can call `http://pac-bridge:8080` (checked: `GET /buildings.json` answers 200), so it could give itself orders, change the studio setting or read the history. The bridge connects to the harness, but its HTTP only listens on the edge network.
- **Token on every route and a `Host` check** (against *DNS rebinding*). The token never goes in a cookie: it goes in the game's storage and in a header, so the preview (another port) doesn't receive it.
- **Access to the game, from least to most open:**
  1. **This machine** (default).
  2. **My Wi-Fi**, with QR pairing: the normal way to play with the phone at home. Warning: unencrypted HTTP; on a shared Wi-Fi, anyone can read the token and what's being played.
  - Open internet: no. Playing away from home (Tailscale), later.
- **Secrets never travel in clear.** On a Wi-Fi IP no real certificate is possible without a domain (Tailscale, Plex and Synology solve it with one of their own), so they're encrypted in the browser:
  - at install time, the bridge generates an X25519 key pair; the private key never leaves its volume;
  - **the public key goes in the QR** (after `#`, next to the pairing token): it reaches the phone through the screen, not the network, so nobody on the Wi-Fi can swap it;
  - the phone encrypts each secret (provider key, GitHub token) in a *sealed box* before sending it; only the bridge opens it, and the phone keeps nothing that could read what was sent;
  - over HTTP the browser doesn't provide `crypto.subtle`: `@noble/curves` and `@noble/ciphers` (small, audited, no dependencies);
  - it protects against someone listening on the Wi-Fi, not someone tampering with it (they could serve another page that copies the secret before encrypting it; only HTTPS fixes that). (The warning when typing the token on the phone was removed: the token is for a new, empty repo.) On the computer (`localhost`) none of this is needed.
- The preview is **exactly as open as the game**, with the same pairing.

### Harness and models
- **OpenCode** behind a `Harness` interface in the bridge (send an order, receive events, answer questions and approvals, stop). **OpenClaw is retired** once OpenCode works.
- **Providers:** any OpenAI-compatible API, Anthropic, and OpenCode Go/Zen (all with keys). **Copilot and ChatGPT Plus/Pro** (subscriptions with login in OpenCode) as soon as the spike confirms login works from the container. **Never Claude Pro/Max**: Anthropic doesn't allow those subscriptions in third-party tools.
  - Warning in the settings: a subscription's login is stored inside the agent's container, just like the API key; but it's tied to the player's personal account.
- **The architect** uses the same key as the agent, with a JSON answer constrained to the catalogue's ids. If the provider is a subscription, the question goes through OpenCode itself (if it supports structured output) or keywords are used. The **dedicated classifier** (Featherless format, already done) stays as a settings option in case it's slow.
- **The project appears instantly**, as scaffolding; its look arrives when the architect answers.

### Repos
- **Every world is born local**: a bare git repo in a volume, with no account or token. **Forgejo is retired.**
- **The GitHub port** (from "Explore", next to the test port): gives the world a remote. The game guides the player to create an **empty** repo on GitHub and a *fine-grained* token for that repo with only **Contents**; they type them on the phone (encrypted, see "Security and access") or on the computer. From then on, every new commit on `main` is copied there, never forcing. The agent doesn't write workflows.
  - When opening it, the game checks that the repo is empty (or has the same history), with no other collaborators or secrets, and that the token can't do more.
  - **The bridge does the copy**, not the agent's container: the token is never where the agent's code runs.
- **No connecting or bringing in existing projects in MVP1**: so nobody connects an important repo thinking this is production-ready.

### Done and preview
- **Done** = BUILT + new commit on `main` + **CI green, if the repo has CI**. If it comes out red, the log goes back to the drone.
- **The port (local preview).** "Explore" builds it the first time. From then on, **every new commit on `main`** (a building, an "Improve" or a push by the player) rebuilds it:
  - a preview container, on the isolated network and with no secrets, extracts the latest `main` commit from the agent's workspace (mounted read-only), installs, builds and starts it;
  - three cases: `index.html` (static files), `package.json` (`build` if present, then `start` or `dev`, with `PORT`), or a `.pac/preview.json` written by the agent;
  - MVP1 toolchains: Node, Python and static; the rest, "no preview for this kind of project";
  - a single preview, on its own port (`:8081`); each building's "Visit" button opens its route if the agent states it;
  - on the map: crate to the port → ship to the horizon while it actually builds → back with a flag (URL) or with smoke (log to the drone). If several changes arrive, only the last one sails.
  - name: "Explore" or "Open the port", not "Open to the world", until there are public destinations.

### Product
- **Worlds:** the game opens on the worlds screen (one card per world and one to found another). **They all run at once**: each world has its repo, its clones, its event history, its orders and its drone limit; looking at another world doesn't stop the previous one. A single preview, for the world being viewed. Arrival animation: the mothership lands at the camp (done).
- **Languages:** English and Spanish, chosen in the settings.
- **Installation:** `git clone` + `docker compose up` + settings screen. Docker required. Tested on macOS and Linux; Windows only with WSL, without promising it.
- **Camera and look:** perspective and terrain in the style of Kenney's Nature Kit (done).
- **Name:** Prompt & Conquer. **Licence:** MIT (Kenney's models are CC0).

## Milestones, in order

0. **Security fixes now** (they apply to what exists today): bridge out of the agents' network; token and `Host` check; back to `PAC_BIND=127.0.0.1` when not testing with the phone.
1. **OpenCode spike** (decides the rest): questions to the player with options and free text, step-by-step progress (its to-do list), tool activity for the drone's label, answering approvals, Copilot/ChatGPT login from the container, structured output for the architect.
2. **`Harness` interface + OpenCode adapter**; retire OpenClaw.
3. **Repos:** local only (done) and the GitHub port, with its checks and the copy from the bridge; retire Forgejo.
4. **CI green as a condition of done**, with the log back to the drone: only with the GitHub port open; if there's no time, later.
5. **The port:** preview container, supervisor, "Visit", ships.
6. **Access:** QR pairing (Wi-Fi), with its warning; the bridge's public key in the QR.
7. **Settings and worlds:** settings screen (key and provider, access), worlds screen, the ship's arrival, English.
8. **Architect:** same key with constrained JSON, instant scaffolding, optional classifier.
9. **Finishing:** camera, installation README, `LICENSE` (MIT), demo video.

## Hard conditions

- **Before the first destination that needs a secret** (Vercel, Hetzner…), delivery has to be designed (see below). An agent writing workflows in a repo with secrets can steal them.
- **Nothing with data is ever deleted or replaced** without an explicit decision from the player.

## Later (thought through, not for MVP1)

- **Publishing to the world from the port:** one ship per destination, with its flag. Starting with GitHub Pages.
- **Safe delivery:** a meta-workflow of ours (`pac/deliver`, pinned by commit) reads `.pac/delivery.json`. The build runs **without secrets**; the **deliverers** (Pages, Vercel, Releases, images, npm…) only upload artifacts. Each has its fixed secrets in its own *environment* and destinations configured by the player. If a secret is missing, the delivery waits rather than fails.
- **Customs:** a deterministic schema and then a judge with a closed answer, which can only reject or escalate. A separate **delivery agent** never reads untrusted content.
- **Needs instead of infrastructure:** the builder declares `postgres`, `bucket`… Our OpenTofu modules set them up, with the state encrypted outside the repo; the player approves the plan. Before inventing a format, look at **Score** (score.dev); for your own server, **Kamal** or Coolify.
- **Profiles:** Fast (one container, not isolated) and Strict (branches, PRs, protected `main`, approvals).
- **Several environments** (staging and production with "Publish"), binaries, macOS (VM), Terraform with minimal roles.
- **Operations:** health and incidents on the map, support (visitors with requests; the player always approves the answers), sales (Stripe, the agent never touches the money), costs as the city's upkeep.
- **Playing away from home, with Tailscale:** HTTPS with a real certificate (`ts.net`), and with it push notifications ("the agent is asking you something" with the phone locked) and the game installable as an app. To make it easy: the container starts without an *auth key*, the bridge reads the sign-in link through Tailscale's local socket and the game shows it as a "Connect with Tailscale" button. The player is left with three steps: press "Connect" on the computer, install the app on the phone with the same account, and scan the QR. Check first that the link comes out like that from the container.
- **Decisions from other worlds, inside a world:** no pop-ups; a small dot before the world's name (at the top) when another world has pending questions, and tapping it opens the worlds screen.
- **Other harnesses** (Claude Code, Codex), Windows.
- **Terrain:** sand on the coast and more detail; MVP1's work stops at the `delatin` mesh.
