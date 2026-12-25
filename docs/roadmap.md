# Roadmap

*Draft for review.*

## The idea

**The place you run a software business from, on your phone, five minutes at a time.** Today the map shows the code being built. The big version shows a product's whole life with the same picture: buildings for the code, an airport for the forge, ports for publishing, the mountain pass for defence and the land across the river for the market.

**One principle:** the game hosts what you build while you try it out; what you publish to the world lives on services that already exist. The preview belongs to the game: only for your devices, with test data, and nothing bad happens if it goes down. Full CI (GitHub Actions) and production (Amplify, Hetzner…) are provided by others; the game drives them, reads their state and turns it into the map.

## Glossary

- **World:** a project, with its repo, its map, its agents and its rules.
- **Building:** a module of the code. **Order:** what you ask for; the agent plans it and builds it.
- **Drone:** an agent at work. You can watch it build and repair.
- **Decision:** a question for the player, with a recommended option.
- **The mothership** (SHIP in the game): where the world is configured (language, app type, flow) and where the key vault is.
- **Bridge:** the game's server on your computer (the town hall). It keeps the secrets and talks to the outside.
- **Harness:** the adapter that drives one kind of agent (OpenCode today).
- **Crate:** what was built in one version, whether code or an artifact. **Truck:** carries crates over land. **Ship:** publishes. **Light plane:** the code pushed to the forge. **Crane:** unloads a truck at a port that builds by itself.
- **Arch:** a port's CI, with a traffic light on top. At the airport, the hangar's lights act as the arch.
- **Forge:** where the repo lives (GitHub, GitLab), drawn as an **airport**.
- **Destination:** where things are published (Amplify, Hetzner…), drawn as a **destination port**. The **horizon** means "it reached whoever uses it".
- **Lighthouse:** a destination's monitoring. **Mountain pass:** where threats from outside arrive.
- **Zone:** the town's app type. **Rezoning:** moving from one type to another (from static site to web app).
- **Recipe:** what leaves a world working from its first commit, based on its settings.
- **Ascending:** connecting a test world to a forge and a destination.

## Where we are

**Today: a working prototype, one player, one computer.**
- **The loop works with real agents.** You place an order from your phone, the agent asks, plans, builds and commits, and the building rises on the map.
- **Each project is a world:** several at once, each with its repo, its agents, its history and its rules.
- **Agents in parallel:** up to 4 per world. A big order is split across several buildings.
- **Published locally and to GitHub.** Every version is served to the phone (static pages or a Node app) and can be pushed to a repo of yours.
- **It works at home and away:** Docker on your computer; the phone on the same Wi-Fi (paired by QR) or anywhere through Tailscale, with HTTPS, as an installed app, with notifications. OpenCode with any model provider.
- **Secure by default:** the agent is locked in, with no network beyond its provider and npm; it never sees the tokens, and nothing is published without a decision.
- **A demo anyone can try** in the browser, a video and an English README.

**Installed on a second computer** (Windows, with WSL), phone included. **Not tested yet:** agents and worlds in parallel with real orders, and using model-provider subscriptions with OpenCode where their terms allow it.

**The limits, which are what this roadmap is about:**
- The preview can only serve static pages and Node apps; there is no CI and no real destinations.
- No recipes: each world's architecture is whatever comes out of its first order.
- What is published disappears from view: the game doesn't know what happens to it in production.

## Profiles

A profile is **a kind of user with their settings, recipe, forge and destination,** end to end. One complete profile is better than eleven half-built pieces. **All of them use the Fast flow (trunk-based) with CI/CD,** and you play at home or away through Tailscale.

| Profile | Preview | Local arch | Recipe | Airport (CI) | Destination | Storehouse | Gate and services | Keys |
|---|---|---|---|---|---|---|---|---|
| **1. Someone who wants a website** (the bakery, a portfolio) | Static, already works | Biome, tsc, tests, gitleaks | Static site | GitHub, with the same checks in the hangar | Amplify, Netlify or Cloudflare: they build it themselves | — | — | Read access to the destination |
| **2. Someone building a web app** (TypeScript) | Node, with auxiliary services | = | Web app (Next) | = ; the destination waits for CI | Amplify with SSR | Postgres: a container in the preview, managed in production | Auth0 (or another) | Per environment |
| **3. Someone building a backend** (Go or Python) | Images (Railpack or Dockerfile) | + Ruff or golangci-lint | API | Actions builds the image | Hetzner, with Kamal from CI | Postgres | Depends on the API | = |

*= : same as the row above.*

**What each one adds:**
1. **Someone who wants a website:** Tailscale and notifications, the local arch, the first recipe, the airport with its light plane, its hangar and the truck, and the first destination port with its ship to the horizon. If the destination doesn't wait for CI, you see it: the truck leaves while the lights are still blinking. It's the tutorial's example: the demo and the first MVP tell the same story.
2. **Someone building a web app:** the destination that waits for CI, auxiliary services in the preview, the storehouse, the gate and buildings for external services, and the per-environment key vault. Amplify hosts SSR frameworks, not just any Node server; and no `ampx sandbox`, which would create real AWS resources with credentials close to the agent.
3. **Someone building a backend:** the preview for any stack, a destination that receives the build from CI (a VPS has no deployment API: Kamal provides the status and the rollback) and, with the second destination, the plugin interface.

**There's an even smaller profile underneath the first one, the explorer:** test worlds only, the preview and the local arch, with no GitHub and no destination. It's almost done.

## What's next

**Profile 1: someone who wants a website**
1. **Tailscale:** playing away from home, with HTTPS, the installable game and notifications. *Done:* away from home with HTTPS (`./start.sh --tailscale`, sign-in and QR from the game's settings), the installable game (PWA) and notifications when an agent asks something (Web Push, encrypted, from the bridge; only the bridge reaches the push services). *Done too:* no pairing over Tailscale: the owner's devices get a session by themselves (Serve says who is connecting), which also covers the app installed on an iPhone, whose storage isn't Safari's.
   *To test on an iPhone or iPad:* add it to the Home Screen, open it, and check that it gets in with no QR; then that notifications turn on and *Test* arrives; and that the preview port opens from it.
2. **The local arch** at the preview port, with the manifest's `check` and `test`. *Done:* `.pac/world.json` (the older `.pac/preview.json` too; without pieces, `package.json`'s `lint`, `typecheck` and `test`), the pieces run one by one before building, a version that fails one isn't shown, the card lists them (✓ ✕ and their time), the arch over the pier with its light, and the fix order names the piece and forbids weakening it. *Missing:* the drone repairing without asking (two attempts, then a decision), and each piece's cost.
3. **The mothership settings and the "Static site + TypeScript" recipe,** curated, with the recipe matrix in our CI.
4. **The GitHub airport:** today's port, with its light plane and its hangar, reading GitHub Actions' verdict.
5. **The first destination port** (Amplify, Netlify or Cloudflare), reading its state with a read-only credential.

**Profile 2: someone building a web app**
6. **The destination that waits for CI.**
7. **The per-environment key vault.**
8. **Auxiliary services in the preview, the storehouse and the gate,** with buildings for external services (Auth0).
9. **The "Web app + TypeScript" recipe.**

**Profile 3: someone building a backend**
10. **Preview for any stack:** the extended manifest and images with Railpack and rootless BuildKit.
11. **A destination that receives the build from CI** (Hetzner with Kamal).
12. **Plugins:** extracted when the second destination arrives.
13. **The "API + Go" and "API + Python" recipes.**

**Later:**
- Branches, PRs and the Strict flow.
- The lighthouse and analytics, with fires and rollback.
- The hosted sandbox: the business.
- Claude Code as a second harness, when it makes sense (see below).
- The living city: visitors and support (requests arrive as travellers at the gate; the agent drafts, you approve), sales (Stripe as the market; the agent never touches the money), growth (each launch is an expedition, with a decision before leaving) and agents with roles (builder, tester, support), each one a unit type with its permissions.
- Previews for things that aren't websites: a terminal in the game for a CLI, a library's tests and docs, Expo Go for a mobile app.

**Big bets:**
- **Multiplayer:** a team shares a world; each person gets the decisions for their part.
- **Open protocol:** AG-UI plus the `game:*` events, so any agent can show its work on the map.
- **World gallery:** shared seeds and recipes, to learn by copying someone else's world.

Before each profile, listen to the players of the previous one.

## The pieces

```
            ┌────────────────────────────────────────────────────┐
            │  THE GAME (phone): map · decisions · notifications  │
            └──────────────────────────┬─────────────────────────┘
                                       │ AG-UI + game:* events
            ┌──────────────────────────▼─────────────────────────┐
            │  THE BRIDGE (the town hall)                         │
            │  worlds · orders · key vault · plugins              │
            └──┬──────────────┬──────────────┬──────────────┬────┘
               │              │              │              │
       ┌───────▼─────┐ ┌──────▼───────┐ ┌────▼──────┐ ┌─────▼────────────┐
       │ AGENTS      │ │ PREVIEW PORT │ │ RECIPES   │ │ AIRPORT AND      │
       │ OpenCode;   │ │ manifest,    │ │ settings →│ │ DESTINATION      │
       │ Claude Code │ │ images,      │ │ starter,  │ │ PORTS            │
       │ later;      │ │ local arch   │ │ manifest, │ │ forge and its CI,│
       │ locked in   │ │              │ │ rules     │ │ destinations     │
       └─────────────┘ └──────────────┘ └───────────┘ └──────────────────┘
```

- **The game.** The map and the decisions; later, notifications and the city's health.
- **The bridge.** The only piece that keeps secrets and talks to the outside, through plugins.
- **Agents.** OpenCode now; Claude Code and Codex later, behind the `Harness` interface. Always locked in.
- **The preview port.** The heart of the local game: it runs any repo and its local arch.
- **Recipes.** What leaves a world working from its first commit, based on the mothership's settings.
- **Airport and destination ports.** The forge with its CI, the destinations and, later, the lighthouse.

**Claude Code, when it comes:** with the Agent SDK (TypeScript, like the bridge); its permissions and questions (`canUseTool`, `AskUserQuestion`) are the game's decisions, and its subagents are helper drones. API key only (or Bedrock, Vertex, Foundry): Anthropic doesn't allow offering claude.ai login or its rate limits in third-party products without prior approval. It runs in the agent's container, and in the product it isn't called "Claude Code" (the brand guidelines allow "Claude Agent" or "Powered by Claude").

## The business: the hosted sandbox

Installing Docker and starting containers is the biggest barrier to trying it. A hosted environment per player turns "install" into "sign up", and it's something people pay for. It also solves things that have no good answer at home: HTTPS, notifications and production alerts that arrive on their own. It needs stronger isolation than at home (gVisor or microVMs): that's where the big cost is. The home version stays free and open source.

**The hosted preview is still a preview,** so it doesn't get used as free hosting: only paired devices get in (never a public link), it sleeps when nobody is looking, no custom domains, and real publishing goes through the destination ports.

## Everything on the map

**One boundary:** the mothership holds *how* you work; the map shows *what* you build and how it leaves. Everything that is a thing in the city (buildings, data, ports, checks, the lighthouse) is on the map and comes from events, like the rest.

### The mothership: what you configure
- **The language.**
- **The app type,** and with it the zone. Changing it later is rezoning.
- **The flow:** Fast (trunk-based) or Strict (branches). Switching is a change of setting, not of zone.
- **The key vault,** as a room: it belongs to the world, not to a spot on the map.

### Ports, airport and arches
**One rule for all of them:** they receive crates, pass them through their CI if they have one, and send them on, or to the horizon.

- **The preview port** (on the coast, already exists): **it always has an arch,** the local CI, and its ship sails to the horizon, towards your devices.
- **The GitHub airport** (inland; today it's the "GitHub port"): a runway with a hangar and the forge's flag (GitLab would be another airport with another flag).
  - **A light plane takes off towards the horizon with every push:** the code is safe on GitHub, whatever happens with CI.
  - **The truck drives through the hangar,** whose lights are the CI (GitHub Actions), and carries on by road towards the destination ports. No CI, no lights: it drives straight through.
  - **With no destination ports,** only the light plane takes off: the truck stays in the hangar, which keeps the last crate that passed green.
- **The destination ports** (Amplify, Hetzner…), flying the service's flag: **ships only ever mean publishing.** If the destination builds by itself, the crane unloads the truck under its arch (its build and its checks), and on green the ship sails to the horizon. If the ship sinks, the deployment failed and the previous one stays at the dock. **One dock per environment** (staging, production).

| World | Route |
|---|---|
| **Preview only** | building → preview port → [local arch] → ship to the horizon (your devices) |
| **GitHub + Amplify** | building → airport (light plane) → [hangar: Actions] → truck → Amplify port → crane → [arch: Amplify build] → ship to the horizon |
| **GitHub + Hetzner** | building → airport (light plane) → [hangar: Actions builds] → truck with the build → Hetzner port → ship to the horizon |
| **GitHub, no destination** | building → airport → light plane to the horizon; the truck waits in the hangar |

**The traffic light**, on an arch or in the hangar, sums up everything that CI checks in a single light:
- **Blinking:** CI is running. **Green:** the crate moves on. **Amber:** configuration is missing (a key at the destination, for example) and nothing passes until it's there; at a port with no arch, the amber shows on its dock. **Red:** the crate is destroyed.
- **The destroyed crate is the build, not the commit.** In the Fast flow the code is already on `main`, so the building looks damaged, because that's how it is on that branch. A drone repairs it with the log as its order (a service's log arrives scrubbed of secrets by its plugin); you can watch it work, with no notification, and the fix is a new crate at the back of the queue. If it can't after a couple of attempts, or the fix would change something agreed, it becomes your decision.
- **Queue:** one crate under the arch or in the hangar, and the next one waiting at the entrance, loading everything that arrives meanwhile (other commits, the fix). Whatever comes behind something broken carries it too, so there are never more than two in sight, and what you see matches what git does.
- **The other buildings keep working:** red stops shipping, not construction.
- **Not just colour:** the light also carries a symbol (✓ and ✕), so it reads with colour blindness.

**Where the route forks, as it really does:**
- **Preview and GitHub: two crates leave the building.** Both read the local repo separately; that's how the code already works.
- **Does the destination wait for CI?** A destination connected to the repo (Amplify, Netlify) learns about the push from GitHub. If it waits for CI, the truck stays in the hangar while the lights blink and leaves on green: **production only changes on green.** If it doesn't wait, **the truck leaves while the lights are still blinking:** you see the risk without it being explained, and if it reaches production with CI red, there's a gentle warning at the destination port.

**Open question:** does the airport's crate wait for the local arch's green? Without waiting (today), GitHub receives everything and its CI decides: pure trunk-based. Waiting, its CI fails less often, but a slow test delays the push. For the first profile, no waiting.

**The horizon means "it reached whoever uses it":** your phone for the preview, the world for production. A destination port is the visible arrival: you put it on the map to see which version is in production, its lighthouse and its fires.

### The arch and its sockets
The defences that stop crates are **the arch's configuration:** each check is a piece set in a socket, like the gems in a sword (formatting and linter, types, tests, gitleaks, e2e).
- **Each piece states its cost and its benefit** ("e2e: safety +3, arch +2 min"), and the arch shows its total time: more protection makes the queue slower.
- **The recommended pieces come set** by the recipe.
- **Tapping the arch:** the light, the crate it carries (commit and buildings) and, if red, the step that failed, the last lines of the log and the drone fixing it. Below, one line per piece, with its state and last result.
- **Adding a piece is an order** ("add e2e tests"): it almost always means writing code.
- **Removing a piece is your decision, never the agent's.** An agent that switches off the failing test is the classic shortcut.
- **Each arch is configured where it lives:** the local arch's pieces are the manifest's `check` and `test`; a remote arch's are in the workflow or in `amplify.yml`, they look the same and the agent maintains them (see "The agent writes the CI").
- **Heavy things go in a remote arch:** e2e is slow, so it goes in GitHub's CI or in the destination's build, and doesn't hold up the preview.

**The night patrol isn't an arch:** it doesn't stop crates, it checks what's already in the city (dependencies with vulnerabilities). If it finds something, those are raiders at the pass.

### The storehouse and the gate
**Data is a building:** a silo or a granary, which fills up with what it holds.
- **Roads to the buildings that use it:** you can see what depends on what.
- **It has its code in the repo:** the schema and the migrations. A migration is construction work on the storehouse; if it goes wrong, the arch stops it. Production migrations are always a separate decision.
- **In the preview** it's an auxiliary service of the port (`needs`), seeded with test data. "Empty the storehouse" is a clear action, with a warning. The same engine as in production, so there are no migrations in two dialects.
- **There can be several:** Postgres for what matters, Redis as a transit store.

**The app's sign-in is another building,** the gate: it has code, a users table in the storehouse and roads to what it protects. Not to be confused with **your accounts with services** (the GitHub token, the Auth0 key), which are keys and go in the vault.

**They're requested like any building,** not on an equipment screen: "I want customers to make bookings" leads the agent to propose, as a decision, "this needs a storehouse: Postgres?".

### Buildings that use an external service
Example: **"I want sign-in with Auth0".**
1. **The order:** the usual decisions (how people sign in, which pages are protected).
2. **The agent declares names, never values,** in the manifest: `secrets` (`AUTH0_CLIENT_SECRET`, `AUTH0_SECRET`), `config` (`AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`) and `talks_to` (`*.auth0.com`). It arrives as a decision: you always approve a new domain.
3. **It's built without the keys:** the tests use a fake Auth0, and the local arch passes.
4. **The gate is finished but dark, with a key floating above it.** Tapping it shows the development card: what to create in Auth0 (a test application), the preview's callback address ready to copy, and the fields to paste into. What isn't secret goes into configuration; what the game can make up (the session cookie key), it generates. Once saved, the preview restarts and the gate lights up.
5. **For each destination port, its own card:** another Auth0 application with that environment's address, and the variables to set at that destination, with a link. That port stays amber until they're there. With no destination yet, nothing is asked; opening a new one shows what it's missing from every building with a key.

**Each environment's address:**
- **The app never hardcodes it:** it reads it from `APP_BASE_URL`, and the callback address is derived from it. The game always provides some standard variables (`APP_BASE_URL`, `PORT`), and the recipes use them.
- **In the preview it isn't localhost:** OAuth returns to the browser, and the browser is the phone's. The address is the Tailscale one, with HTTPS, which secure session cookies need.
- **One Auth0 application per environment,** ideally with a test tenant and a production tenant.

**Known services** (Auth0, Stripe, Clerk): a plugin brings the card with its steps, the form and the check (for example, that the domain responds). **Unknown ones:** the agent declares the names and a link, and the game draws a generic card with no check. The game doesn't create the Auth0 application for you: that would need a very powerful token.

### Choosing the model: what's left of equipment games
When placing a port, a storehouse or a gate you choose the model, with the best of RPGs:
- **compared stats** (cost, scale, difficulty) in green and red;
- **large plots** for things that take several roles, like a two-handed sword: Supabase is storehouse and gate; Amplify Gen 2 with its data and auth (DynamoDB and Cognito) is port, storehouse and gate;
- **filtered by the mothership's settings:** the recommended options on top (the recipe's, or whatever fits the map best), then the compatible ones, and at the end, collapsed and greyed out, what doesn't fit, with the reason and the way out if there is one ("Hetzner needs a server: rezone to web app?"). Each plugin declares which types, languages and flows it fits.

**Changing model has a cost:** before the first building it's free; afterwards it's a migration, an order with its estimate.

### The city sheet
A summary of everything the world has, like a character sheet: the type, the buildings, the storehouse and the gate, the ports with their versions, each arch's pieces and the lighthouse. It's for looking; changes happen on the map.

## The preview port

### Worlds start as experiments and ascend
Many players will create test worlds, and only the interesting ones will get connected to GitHub and a destination. That's why **the heart of the game is local:** place an order, watch the building grow and try it on your phone. A world starts isolated; **opening the airport and the ports connects it with what's outside.** Ascending has to be cheap: a couple of guided steps, without redoing anything.

### The port today
A container locked in like the agent (no secrets, no Docker socket, egress only through the proxy) watches `main` of the world you're looking at. For each commit it extracts the code, decides how to run it (`.pac/preview.json`, else `package.json`, else an `index.html`), installs, builds and starts it, and only switches version once the new one works. Its limits: Node and static pages only, no tests, no auxiliary services and a single port for all worlds.

### The manifest
We need to know how each project is installed, built, checked and started, and what it needs. Guessing doesn't scale (GitLab retired its Auto Test because buildpacks can't detect tests), and whoever knows is whoever built the project. So it's written in a manifest, **`.pac/world.json`**: today's `.pac/preview.json`, extended and renamed, because it's no longer only about the preview.

```jsonc
// A static site
{ "build": "npm run build", "static": "dist",
  "check": ["npx biome check .", "npx tsc --noEmit", "npx gitleaks detect --no-git"],
  "test": "npx vitest run" }
// A Python API with a database and an external service
{ "test": "pytest", "start": "uvicorn app:app --port $PORT", "needs": ["postgres"],
  "secrets": ["STRIPE_TEST_KEY"], "config": ["STRIPE_ACCOUNT"], "talks_to": ["api.stripe.com"] }
// A Go service with its Dockerfile
{ "image": "Dockerfile", "test": "go test ./..." }
// A CLI: nothing to serve, its preview is its tests
{ "test": "cargo test", "serve": false }
```

| Key | What for |
|---|---|
| `build`, `start`, `static`, `serve`, `image` | Building and starting |
| `check`, `test` | The local arch's pieces; the other ports' CI runs the same |
| `needs` | Auxiliary services (Postgres, Redis) |
| `secrets`, `config` | Names of what the app needs: secret or not |
| `talks_to` | Domains the app may reach |
| `ci` | What each workflow is (inspection, rehearsal, patrol, delivery) |

- **It's read by** the port, the arch, the key vault and the game (for the map).
- **It's written by** the recipe, in the first order, and by the agent, which keeps it up to date (a line in the game's rules). If it's missing or wrong, the port says what's missing and the agent fixes it from a decision.

### Building anything: images
Today the commands run in the port's container, which only has Node and Python. For any language, **each project brings its tools in a container image:**
1. It's built from the repo's Dockerfile or, if there isn't one, with **Railpack**, which detects the language. An isolated builder (**rootless BuildKit**) does it in its own container: nobody gets the Docker socket. That has a cost: rootless BuildKit inside a container usually needs looser security profiles or its no-process-sandbox mode.
2. The tests run inside that image.
3. The app starts from it, with the port in `PORT`.

**What it implies:**
- **Network only while building,** through the proxy: the allowlist grows with each language's registries (PyPI, crates, the Go proxy, base images). When testing and running, no network, except what's declared in `talks_to`.
- **Auxiliary services** from a short list (`needs`), with test data and passwords generated by the game.
- **Per-world limits** on CPU, memory and disk, and cleanup of old images. Builds take longer: the waiting is part of the design.
- **What isn't a website** (CLIs, libraries, workers) shows its tests instead of a page.
- **Ascending stays cheap:** Railway also builds with Railpack, so what starts in the preview starts the same way when deployed.

### The local arch isn't a full CI
Big workflows (matrices, several operating systems, marketplace actions, macOS) can't and shouldn't be reproduced in the sandbox (`act` would need the Docker socket).

| | Local arch (preview port) | Remote arch (GitHub hangar or destination arch) |
|---|---|---|
| **What for** | The preview: day-to-day work on test worlds | Worlds that ascend: full CI and the production build |
| **What it runs** | The manifest's `check` and `test`, inside the image | The repo's workflows or the destination's build, as they are |
| **Who runs it** | The game | GitHub or the destination |
| **What the game does** | Runs it and sets the light | Reads the verdict and sets the light |

- **When a workflow fails,** the drone gets the log of the failing step, through GitHub's API.
- **New GitHub token permissions:** pushing files to `.github/workflows/` requires **Workflows: Read and write** (with only Contents, GitHub rejects the whole push), and reading the verdict requires **Actions: Read** (runs and their logs). We need to check how *check runs* are read with a fine-grained token.
- **Start with the local one:** it works for every world and needs no permissions.

## The agent writes the CI

There's no workflow of ours wrapping everything: agents write each port's CI configuration (the GitHub workflow, `amplify.yml`, `netlify.toml`…) like any other code, without limiting what can be done. The recipe leaves the first one: a normal, readable workflow. **One line in `AGENTS.md`:**

> Every port with CI runs the same checks as the manifest's `check` and `test`, plus the build. If you change the checks, change them everywhere.

**What does go through you is secrets.** The bridge reads every change to a CI configuration before pushing it to the forge:
- **No secrets: approved automatically.**
- **It flags it** if the changed job reads secrets (`${{ secrets.X }}`, `secrets: inherit`, the destination's secret variables, which it knows from the key vault) or can request credentials through OIDC (`id-token: write`, "can deploy"). If the job already read them, **any change to it counts**, even if it doesn't touch that line: a new step can read them.
- **Always red:** `pull_request_target`, which gives secrets to outside code.

> **The agent changed the GitHub airport's CI.** The "deploy" job can read `HETZNER_SSH_KEY` and `DATABASE_URL`.
> - **Accept**
> - **Reject** (recommended if you didn't expect it)
> - **Read the change**

- **The recommended option depends on the order:** if you asked to "deploy to Hetzner", accepting is expected; if it was "change the button colour", reject.
- **Reject:** the bridge doesn't push the commit to the forge and reverts it locally, and the drone redoes the order without that change.

**The strong protection is at the destination:**
- **Build and deploy in separate jobs:** the project's code never runs where there are credentials.
- **OIDC wherever possible** (AWS, GCP, Azure; npm and PyPI *trusted publishing*): GitHub signs a short-lived token stating which repo, branch and job is asking, and the destination only trusts the deploy job. There's no stored key left to steal.
- **Where there's no OIDC** (an SSH key for a VPS), the secret goes in a GitHub *environment* with required approval, and every deployment asks for your approval on GitHub.

## Recipes

Hardly anyone stops to design how things are built, published and tested before their first building. **The player only picks settings** (app type, language, flow), each with a recommended value; **underneath, every combination we support well has its recipe,** which leaves the world working from its first commit: what a good team would agree on before writing code.

**The first question of the first order is the app type.** Founding is still a single tap:

> "A page for my bakery" → *"What kind of town is this?"*
> - **Static site:** pages only, free to host (recommended)
> - **Web app:** with accounts and a database
> - **Online shop:** with payments

The language and the flow come with their recommended values, and there's no need to touch them.

**The app types:** static site, web app, online shop, API, bot and CLI. The mobile app (with Expo) will come with its preview.

### Composed in layers
Most of a recipe doesn't depend on the combination:

| Layer | What it brings | Examples |
|---|---|---|
| **Language** | Formatting, linter, types, test runner, how it's built | TypeScript: Biome, tsc, Vitest. Go: gofmt, golangci-lint, `go test`. Python: Ruff, Pyright, pytest |
| **App type** | The rules: structure, what "done" means, the preview, what it grows into | Static site: "no server; looks good on a phone". API: "every endpoint has its test" |
| **Flow** | When CI runs | Fast: on every push to `main` |
| **The type + language pair** | Only the official starter, with a pinned version | Static site + TS: `npm create vite`. Static site + Go: Hugo. API + Python: FastAPI. API + Go: `go mod init` and Chi |

What's common to all of them (gitleaks, the standard variables `APP_BASE_URL` and `PORT`) goes into each one. There isn't a recipe per combination to maintain: there's one layer per language, one per type, one per flow and **a table of starters**, one row per pair that makes sense. Pairs that make no sense ("mobile app + Go") aren't there, and in the game they show greyed out with the reason.

### What it leaves in the repo
Example, static site + TypeScript:
- **The starter:** `npm create vite@<pinned version> . -- --template vanilla-ts`, Biome and Vitest.
- **The manifest:** the first example in "The manifest".
- **The rules block in `AGENTS.md`,** marked with the recipe and its version: one page per section; no server (if an order needs one, rezoning is proposed); every agreed item has its test; **"done" means everything green and it looks good on a phone.**
- **The CI workflow** with the same commands, so the local arch and the hangar give the same verdict.
- **What's recommended for the filters:** the arch pieces and destinations shown on top, and the types it grows into.

The drone's first step in the first order is to apply it: a normal commit, shown as the foundations.

### Generated, tested and curated
- **An agent can fill in the starters table:** they're each ecosystem's official commands, not scaffolding of ours.
- **Our CI tests every pair:** create a world, build it, pass its tests and start the preview. A matrix of about 20 jobs in parallel. **Renovate** updates the versions, and the matrix says whether they still work.
- **Two levels:** *tested* (passes the matrix; generic rules) and *curated* (someone has tuned its rules and pieces by hand). The profiles' recipes are curated from the start.
- **Without a recipe** (for example, "web app + Rust"), the agent sets it up on its own with its ecosystem's basics, and the mothership warns: "no tested recipe". New recipes come from the most requested combinations.

### Rezoning
When an order doesn't fit the type (a static site that suddenly needs users), the agent says so: "This needs a server. Shall we turn the town into a web app?". The change is a building project of its own, with the new type's layer.

**Care points:**
- The recipe is a starting point: afterwards the town is yours and everything stays editable.
- Recipes have versions, and an older town can be offered the new one.

## Flows: Fast and Strict

- **Fast (trunk-based),** today's flow and every profile's: drones push straight to `main`, and only what passes CI is published.
- **Strict (later):** protected `main` and one branch per order. **Review and merging happen outside, on GitHub,** at least for now.

### Branches in the game
- **A branch dropdown** at the top, next to the world's name. **Each branch is a parallel universe:** the map is what's in it (its buildings, its construction and its CI), and switching branch is switching universe. What the branch adds compared with `main` can be highlighted in a colour.
- **When ordering from `main` or from an already merged branch,** in strict mode, the game proposes creating a branch, named after the order (`bakery-opening-hours`). From an unmerged branch, the order stays on that branch without asking.
- **An "Open PR on GitHub" link** goes to the compare page, with everything ready. It needs no more permissions than today.
- **The preview and the hangar follow the selected branch;** destroyed crates and repairing drones work the same.
- **Ships only sail from branches with a destination:** `main` towards production and, optionally, another one towards staging. On a working branch CI gives its verdict, but nothing is published.

### What it implies
- **The map becomes "the world on a branch".** Every construction event carries its branch, and the map is projected by filtering on the selected one. It's the biggest change.
- **Syncing with GitHub goes both ways.** If the merge happens on GitHub, the bridge pulls the new `main`, and so it knows the branch was merged and its buildings move to `main`. That's why **strict mode requires the airport to be open.**
- **Protecting `main` is done by the player on GitHub:** it needs admin permissions the bridge doesn't have. The game proposes it and links to the page.
- **Conflicts:** two branches building on the same ground. The drone rebases and only asks if it can't resolve it.

**Later:** reviewing PRs from the game (the review as a decision, comments as orders, the merge), and with it other people's PRs: a foreign builder with their plans (a person) or a merchant with supplies (Dependabot, Renovate).

## Signals

Each kind of problem has its metaphor, so you can tell at a glance **where it is, how urgent it is and whose it is**. If a failing test looked like an invasion, invasions would stop meaning anything.

| What happens | Metaphor | Where | Urgency |
|---|---|---|---|
| **CI fails** (our own thing is broken) | Red traffic light: the crate is destroyed and a drone repairs the building | The arch or the hangar, and the building | Low: it doesn't affect anyone outside |
| **A deployment fails** | The ship sinks; the previous one stays at the dock | The destination port | Medium: usually the destination fails, so it's a decision |
| **Production breaks** | **Fire** | The building and its destination's lighthouse | High |
| **Outside threat** (CVE, attack traffic, leaked secret) | **Raiders at the pass** | The mountain pass | High, and it comes from outside |
| **Wear and tear** (slowness, rising costs, old dependencies) | Weather and upkeep: fog, cracks in the road, the coin counter | The whole city | Low, but it adds up |
| **Opportunity** (feedback, a customer) | Travellers on the road | The road across the river | None, but it's worth it |

### Several workflows, by what they do
| Family | Examples | Metaphor | If it fails |
|---|---|---|---|
| **Inspection** | lint, unit tests, typecheck, build | A piece of the arch | The crate is destroyed and a drone repairs the building |
| **Rehearsal** | e2e, integration, load | Also a piece of the arch | Same, but the failure is usually **between** modules: the drone may have to repair several buildings |
| **Patrol** | scheduled jobs: dependencies, CodeQL, broken links | The guard's night rounds | Vulnerability: raiders at the pass. Something of ours: a crack |
| **Delivery** | release, deploy, publishing a package | Ships | The ship sinks |

- **A versioned release is a galleon:** it sails when you decide, flying its version flag, with the changelog as cargo, drafted by the agent for you to approve.
- **Required checks turn the light red; optional ones** only leave a note in the arch's detail.
- **The game knows what each workflow is** from the manifest's `ci` key, which the recipe fills in. If a new one is added, the agent classifies it there. If unknown, it counts in the arch like any other.

### Against too many notifications
- Fires and raiders are rare on purpose.
- Cracks and their repairs are visible but don't notify.
- Only decisions notify, plus fires and raiders that don't resolve themselves.

## Defences

The ones that stop crates are pieces of the arch (see "The arch and its sockets"). The rest are things on the map, at the mountain pass or next to the ports:

| Defence | What it really is | On the map |
|---|---|---|
| **Dependency watch** | vulnerability scanning, Dependabot | A tower at the pass; its rounds are the night patrol |
| **Portcullis** (Strict flow) | protected `main` | A portcullis with its key |
| **Your signature** (Strict flow) | required PR review (reviewed on GitHub) | The mayor's seal |
| **Rehearsal before publishing** | staging environment | A test dock |
| **Rollback** | one-tap rollback | A rescue ship |
| **Lighthouse** | monitoring (see below) | One lighthouse per destination |

- **States:** up, standing with cracks, not built (with what you're risking) and recommended.
- **Raising a defence is an order:** a drone writes the tests or the workflow. Whatever needs admin permissions (the portcullis) is set by the player on GitHub.
- **Propose, don't impose:**
  - the recipe brings the starting defences;
  - the game proposes at the right moment (after the first fire, rehearsal before publishing; when switching to the Strict flow, the portcullis; when adding payments, your signature);
  - each proposal is a decision with its recommended option, and if you decline it isn't repeated.
- **No "defence level" bar.** It would give a false sense of security. Each defence says what it covers and what it doesn't.

## Production and alerts

**Monitoring is a defence: each destination's lighthouse.**
- **Liveness check:** a ping every minute.
- **Errors:** users' exceptions, with their stack trace.
- **Performance:** response times and usage.

It's raised like the others, with an order. Its credentials, read-only, go in the key vault.

**On the map, without notifying:**

| What it measures | How it looks |
|---|---|
| Usage | Lights in the windows and people in the streets |
| Occasional errors | A thread of smoke |
| Slowness | Fog around the building |
| Down or mass errors | **Fire** |
| The whole destination down | The lighthouse goes dark |

**Only fire notifies, and it's a decision:**

> **Fire at "Bakery website":** 30% of visits have failed since the last version.
> - **Roll back to the previous version** (recommended): the rescue ship, in seconds
> - **Send a drone to investigate,** without touching production
> - **Ignore for now**

- The fix follows the normal route: construction, arch, ship.
- When it's out, a short report (what happened, what was done) and **a proposed defence** so it doesn't happen again. Fires teach which defences are missing.

**Care points:**
- **Production logs are untrusted content:** they carry what users type. The investigating agent reads them with minimal permissions and can't publish anything.
- **At home, alerts don't arrive on their own:** services send alerts to a public URL, and the home bridge doesn't have one, so it would have to poll every few minutes. With the hosted sandbox they arrive on their own.
- **Against fatigue:** thresholds come with the recipe, there are quiet hours, and a fire that comes back is grouped with the same one.

## The key vault

The only place where the bridge keeps each world's secrets, and the reference for everything to do with secrets.

| Key | What for | What it can do |
|---|---|---|
| **App keys** (test ones) | For the preview to start | Only handed to the app at start |
| **Forge token** (GitHub today) | Pushing every version and reading CI | Write to that repo, nothing else |
| **Destination credentials** | Reading state, health and errors | Read only |
| **Analytics credentials** | Reading visits and usage | Read only |

**The rules:**
1. **The agent never sees a secret.** The manifest declares names, never values (`secrets`); when the agent asks for a new key, it arrives as a decision.
2. **Encrypted on the phone** with the QR's key, and kept only in the bridge.
3. **Each one with the least privilege,** checked when it's saved, as is already done with the GitHub token.
4. **App keys are injected only at start,** into the app's container: never at build time (they would stay in the image), and in tests, preferably fake values.
5. **The app can only reach the `talks_to` domains,** and adding one is your decision. It doesn't prevent sending the key to an allowed domain, but it closes the big door.
6. **Logs are scrubbed** before reaching the drone.

**In the game, a room on the mothership:** all the world's keys, which are missing and what each one is for; they can be changed or deleted. **Not included:** what belongs to the whole game: pairing, the encryption key and the model provider's session (which lives in the agent's container).

### Per environment
One column per environment; **values only for the preview:**

| Key | Preview | Production |
|---|---|---|
| `AUTH0_DOMAIN` | `dev-xxxx.eu.auth0.com` | `login.bakery.example` · in Amplify ✓ |
| `AUTH0_CLIENT_SECRET` | 🔒 stored | in Amplify ✓ |
| `AUTH0_SECRET` | 🔒 generated by the game | in Amplify ⚠ missing |
| `APP_BASE_URL` | the Tailscale one, automatic | `https://bakery.example` · in Amplify ✓ |

- **Preview:** the value lives here, because that's where the app runs.
- **Each destination:** the game only knows what's needed and whether it's there, reading it from the destination with the read-only credential. Anything missing turns that port amber.
- **Why not keep production values:** the bridge runs on your laptop, next to an agent. A leaked test key gets deleted and replaced; a production one is a real problem. Without them, there's nothing from production to steal in the game.
- **Non-secret production values** (a domain, a client ID) can be noted down so the game remembers them.
- **Later, "pass through without storing":** you paste the value on your phone, the bridge sends it to the destination and forgets it. It needs a token that writes to the destination, so only as an explicit option.

### Where each app key lives
- **Preview:** in the key vault.
- **The forge's CI,** if it needs one: in its secrets (GitHub Secrets, ideally in an *environment*), set by the player on the forge's website. The game doesn't write secrets to GitHub (that would need a token with that permission), but it shows what's missing, taken from the manifest, with a link to the repo's secrets page. Better still if the tests need no keys (test doubles).
- **Production:** at the destination, or none with OIDC (see "The agent writes the CI").

## Tailscale: away from home without opening anything

- **A private network just between your devices:** Tailscale on the computer and on the phone, with the same account, and an encrypted tunnel (WireGuard) wherever they are. No router ports are opened; the personal plan is free.
- **Tailscale Serve** publishes a local port only inside that network, with HTTPS and a valid certificate: that's what we'd use. **Funnel**, which opens it to the internet, we wouldn't.
- **It works with OAuth:** Auth0 doesn't connect to the callback address, it redirects the phone's browser, which is inside the network.
- **Worth knowing:** the machine's name appears in the public certificate logs (people can see it exists, not get in), so better a name that says nothing about you. Tailscale coordinates the network, though it doesn't see the traffic; Headscale is the self-hosted alternative.
- **Who gets in:** through Tailscale, devices of the account the `pac` machine runs under get a session on their own, a few hours long (Serve says who is connecting; Caddy trusts that only on Serve's own door, and the bridge hands out a session only to the game's own page, never to the preview or other sites). Anyone else in the network still needs the QR's token.

## Plugins

Everything that talks to outside services, as the `Harness` interface already does with agents:

| Type | What it has to do | Examples |
|---|---|---|
| **Forge** | Sync the repo, read CI state and a failure's log, give the link to open a PR | GitHub, GitLab, Gitea |
| **Destination** | Read a deployment's state, the missing variables and a build's log, and roll back | Amplify, Netlify, Railway, Hetzner with Kamal |
| **Lighthouse** | Health, errors and alerts | Sentry, Better Stack, the destination's metrics |
| **Analytics** | Visits and usage | Plausible, Umami |
| **External service** | The card with its steps, the form and the check of its keys | Auth0, Stripe, Clerk |
| **Harness** (already exists) | Drive an agent | OpenCode, Claude Code |

**Each plugin declares:** which keys it needs and how to check their permissions, which domains it talks to (the proxy only lets those through), which types, languages and flows it fits, its configuration form as data (the game draws the card) and how it looks on the map (the port's flag, the lighthouse's icon).

**It returns events, never state of its own:** it translates what happens outside into `game:*` events (CI passed, the deployment finished, there are errors, there were visits), and the map remains a projection of events.

**Security:** plugins run next to the keys, so:
- at first, only our own plugins, in the repo and reviewed;
- for third-party plugins, each in its own process or container, with only its keys and its domains, and a narrow protocol with the bridge;
- they never talk to the agent.

**When:** the API isn't designed before there are two cases of a type. First GitHub and profile 1's destination, with a clean internal interface; with the second of a type (Hetzner, GitLab), extract what they really share; third-party plugins once the interfaces have held up.
