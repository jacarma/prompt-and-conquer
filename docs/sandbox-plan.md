# Plan: a local sandbox for real agents

Status as of 4 December 2026. Steps 1 to 4 done, and step 5 under way: real OpenClaw on the MacBook (with DeepSeek V4 Flash), paired with the bridge; an `ask_user` question and several command approvals answered from the map. Still missing: the agent finishing the toy task (commit and push to Forgejo).

## Goal

Connect the game to real agents (OpenClaw) without giving them access to GitHub or the home network. Everything runs on an old MacBook dedicated to this.

## Decisions taken

- **Everything local on the MacBook**: Forgejo (git), OpenClaw (agents) and `pac-bridge` (adapter + PWA server). The game and the backend come from the same origin, so there are no mixed-content problems.
- **No GitHub credentials anywhere.** The agents work against Forgejo, in test repos. If a project is worth it, Javi pushes it to GitHub by hand.
- **A cheap model for testing** (4 December): Claude's API is expensive for keeping agents running for hours. We start with **DeepSeek V4 Flash via API** (pay as you go, no commitment and no tool restrictions), with a spending limit, to measure how many tokens real use consumes. With that data we'll decide whether a flat-rate *coding plan* is worth it (GLM's is around $18/month, but it can only be used in supported tools). Claude subscriptions can't be used in third-party harnesses either. The code in these test repos goes through the provider's servers: acceptable for toy projects, not for product code.
  - In OpenClaw: provider `deepseek` (plugin `@openclaw/deepseek-provider`, key `DEEPSEEK_API_KEY`, onboarding `--auth-choice deepseek-api-key`), model `deepseek/deepseek-flash`. `api.deepseek.com` is already on the proxy's allowlist and in `check-isolation.sh`.
- **Harness: OpenClaw stays, for now** (4 December). Switching to **OpenCode** was considered: it's client-server out of the box (`opencode serve` exposes an HTTP API with OpenAPI and an SDK, protected with `OPENCODE_SERVER_PASSWORD`) and would fit the bridge just as well. But steps 1 to 4 are already done on OpenClaw and `ask_user` handles decisions natively, so step 5's test comes first. If OpenClaw causes trouble or uses too much context, OpenCode is plan B: the change would stay inside `packages/bridge` (`openclaw.ts`, `gateway.ts`), without touching the protocol or the client.
- **An API key just for this, with a spending limit**, whatever the provider.
- **Netlify** keeps serving the simulator version, as a showcase.

## Network isolation (the two layers)

1. **Docker**: OpenClaw and Forgejo on an `internal: true` network, with no route out. An egress proxy (Squid or similar) is the only container with a foot in each network: it only lets through domains on an allowlist (`api.anthropic.com`, `registry.npmjs.org` to begin with) and rejects private IPs. OpenClaw goes out with `HTTPS_PROXY`. The proxy logs what it blocks, to grow the list over time.
   - Docker doesn't publish ports from an internal network, so the way in is another container with a foot on each side: **Caddy** as a reverse proxy to fixed targets (`pac-bridge` and Forgejo). Forgejo and the bridge have no egress.
2. **Router**: the MacBook on the guest Wi-Fi with client isolation, so it can't see the rest of the house.

Access from the phone: at home over the LAN (`http://macbook.local:8080`). From outside, or with the Mac on the guest network, through **Tailscale**; `tailscale serve` also provides HTTPS, needed to install the PWA and for push notifications.

## On the Mac

- A new, dedicated macOS user: no iCloud, no browser with open sessions, no personal SSH keys.
- No user folders mounted into the containers; only data volumes.
- Docker Desktop if the macOS version is supported (the latest three); if not, **Colima**.
- OpenClaw from its published image, declared in our `compose.yml` (not with its install script, which would set it up with Mac folders and published ports). It uses ~1.3 GB of RAM while running.
- **OpenClaw's sandbox switched off** (that's its default; it's enabled with `OPENCLAW_SANDBOX=1`). To launch containers it needs the Docker socket, and whoever has the socket controls every container, the proxy included.
- `gateway.bind` set to `lan`: the bridge comes in from another container. Only the containers on `pac-agents` can see it.

## To do

1. ~~`infra/sandbox/`~~ (done): docker-compose with the two networks (`agents` internal, `egress` with a way out), the proxy and its allowlist, Forgejo and `pac-bridge`; a step-by-step README (Mac, router, Tailscale, Forgejo user for the agents, spending limit).
2. ~~`packages/bridge`~~ (done; see its README): connects to the OpenClaw Gateway's WebSocket, translates into AG-UI + `game:*` events and serves them to the PWA (WebSocket or SSE). It receives the `ResumeInput`s and sends them back to the Gateway. The translation, with tests.
   - It uses the reference client `@openclaw/gateway-client`. The bridge has its own device identity (Ed25519) and has to be paired once with `openclaw devices approve`.
   - OpenClaw's approvals (`session.approval`) are the interrupts; they're answered with `approval.resolve`. The server uses SSE and an event log on disk.
3. ~~Question convention~~ (done, with a change): instead of agents writing JSON, we use the `ask_user` tool OpenClaw already has (questions with 2–4 options and the recommended one marked). The bridge receives them through `question.requested`, turns them into interrupts and answers with `question.resolve`. The only thing of ours is `infra/sandbox/openclaw/AGENTS.md`: the decision type goes in `header` (Construir / Defensa / Conquista).
4. ~~Client~~ (done, with a change): there's no `?backend=ws://…`, because the bridge only accepts answers from its own origin. The PWA served by a bridge detects it on its own (`/backend.json`) and uses it; on Netlify or in `pnpm dev` the simulator is still used. `?backend=sim|bridge` forces one or the other, and `PAC_BRIDGE=http://127.0.0.1:8080 pnpm dev` proxies to a local bridge.
5. First end-to-end test with a toy repo in Forgejo (under way). What we learned:
   - **Orders have to come from the bridge.** OpenClaw only shows command approvals to the device that started the run (or to its reviewers). With the task launched from `openclaw agent`, it denies them immediately for lack of a route (`no-approval-route`). Until the game gives orders, `packages/bridge/scripts/send.ts`.
   - Command approvals: `allowlist` + `on-miss` was tried, and it isn't playable. OpenClaw never allowlists `git`, `npm` or `python`, so every `git clone`, `commit` or `push` is a decision. Decided (Javi, 4 December): no command approvals (`security: full`); the sandbox is the protection, and the decisions that matter reach the map.
   - **Orders** (done): Build → text → the agent asks with `ask_user` → proposes a `PLAN:` → "Shall we build this?" → project on the map, which grows with the work and only finishes with `CONSTRUIDO:` (built) and a new commit on `main` (the bridge checks it in Forgejo with a read-only token). The building's shape comes from the text, roughly (web, auth, api, data, payments, infra). Tested up to the first round of questions with the real agent.
   - The agent asks well with `ask_user`, but doesn't always follow the convention: some options came out in English.
   - The map showed two units for one session (sometimes the agent id, sometimes the session key). Fixed: one unit per session.
