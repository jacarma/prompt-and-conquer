# Local sandbox for real agents

The setup on the dedicated MacBook: the agent (OpenCode) on a network with no way out, with an allowlist proxy as its only door outwards, and the game (`pac-bridge`) as the only door inwards. The reasons are in [`docs/sandbox-plan.md`](../../docs/sandbox-plan.md) and [`docs/mvp-plan.md`](../../docs/mvp-plan.md).

```
                      Mac (dedicated user)
  phone ──Tailscale──► 127.0.0.1:8080
                           │
                     ┌─────▼─────┐  pac-edge (way in)
                     │   edge    │  Caddy: only forwards to the bridge
                     └─────┬─────┘
  ─────────────────────────┼─────────────────────────── pac-control (internal: Caddy and the bridge)
                           │ API only here
                     ┌─────▼─────┐
                     │ pac-bridge│──── client, no API ──────┐   reads /repo (read-only)
                     └───────────┘                          │
  ──────────────────────────────────────────────────────────┼── pac-agents (internal: no route out)
                                                      ┌─────▼─────┐
                                                      │ OpenCode  │──HTTPS_PROXY──┐
                                                      └───────────┘               │
                                                 /workspace (its clone)      ┌────▼────┐
                                                 /repo (the project)         │  proxy  │  Squid: allowlist,
                                                                             └────┬────┘  HTTPS only, no private IPs
                                                                                  │ pac-egress (way out)
                                                                                  ▼
                                                  api.deepseek.com, models.opencode.ai, registry.npmjs.org…
```

- **`proxy`** is the only container with a way out. It only accepts `CONNECT` to port 443 of the domains in `squid/allowlist.txt` (npm, OpenCode's catalog) and `squid/allowlist.active.txt` (the signed-in providers, step 3), and rejects any destination that resolves to a private IP. Two exceptions, for the bridge's address only: GitHub (the GitHub port) and the browsers' push services (notifications).
- **`edge`** is the only way in. Docker doesn't publish ports of containers that are only on an internal network, so Caddy publishes one fixed destination and nothing else.
- **`opencode`** is the agent: `opencode serve`, with a password (`OPENCODE_SERVER_PASSWORD`), no Mac folders and no Docker socket. It works in `/workspace`, a clone of the project, and pushes to `/repo`.
- **The project** is a bare git repo in the `repo` volume. The bridge reads it read-only: a building only finishes when there is a new commit on `main`.
- **`pac-bridge`** is on `pac-agents` only as an OpenCode client: its API listens only on its `pac-control` address (`HOST`). The agent can't give itself orders or read the history. `check-isolation.sh` checks this.
- **The game asks to pair each device** (a token, see step 5) and only answers known host names: IP addresses, `localhost` and those in `PAC_HOSTS` (against *DNS rebinding*).
- **`preview`** is the port: it builds the project's latest `main` and serves it on `:8081`, its own origin, so its code can't touch the game's. It runs agent code, so it lives like the agent: on `pac-agents`, with no secrets, going out only through the proxy (for `npm install`). Caddy publishes it behind the same door as the game: only paired devices get in (see step 7).

## Files

| File | What it is |
| --- | --- |
| `compose.yml` | The four networks, the proxy, OpenCode, Caddy and `pac-bridge` (built from `packages/bridge/Dockerfile`). |
| `opencode/` | The agent's image (pinned OpenCode, with git, Node and Python), its configuration (`opencode.json`: permissions) and its instructions (`AGENTS.md`: how to ask and where to push). |
| `providers.tsv` | The model providers `start.sh` offers, and the domains each one needs. |
| `squid/squid.conf`, `squid/allowlist.txt` | The proxy's rules and the domain allowlist. |
| `caddy/Caddyfile` | Way in: `:8080` → the game; `:8081` → the port, behind the bridge's door. |
| `packages/preview/` | The port's supervisor (how each kind of project runs, in `src/detect.ts`). |
| `scripts/check-isolation.sh` | Checks the isolation from inside, as the agent would see it. |
| `scripts/blocked.sh` | What the proxy has blocked, to decide whether to extend the list. |

## Step by step

### 1. The Mac

1. A **new macOS user**, standard: no Apple ID or iCloud, no browser sessions, no personal SSH keys.
2. Docker: **Docker Desktop** (at least 4 GB of RAM in *Settings → Resources*) or, on an old macOS, **Colima** (`brew install colima docker docker-compose && colima start --cpu 2 --memory 4`).
3. Don't mount user folders in any container. Only Docker volumes.

Optional: the Mac on the **guest Wi-Fi** with client isolation, so that even if something escaped Docker, it couldn't see the rest of the house. The phone then gets there through Tailscale (step 4).

### 2. Start

From the repo root: `./start.sh`. The first time it creates `.env` (with the password between the bridge and OpenCode), asks whether you also want to play from your phone, brings the stack up and opens the game already paired; with the phone, it also prints the QR code. On later days, the same. `--phone` and `--local` change the access (step 4).

### 3. The model: a provider, with a key or a subscription

`./start.sh` asks the first time, and `./start.sh --provider` whenever you want to change it or add another:

1. It stops the agent and opens OpenCode's sign-in (`opencode auth login`) in a separate container, `signin`: with only OpenCode's configuration (not the project) and going straight to the internet, so any subscription works. An API key (better one just for this, with a spending limit) or a subscription (ChatGPT Plus/Pro, Copilot, OpenCode Go, the GLM, Kimi, Qwen, MiniMax plans…). If one fails, try another. Never Claude Pro/Max.
2. It reads which providers are signed in and writes their domains (`providers.tsv`: their API and where subscriptions renew their session) to `squid/allowlist.active.txt`; the proxy rereads it without restarting. Only those domains, plus npm and OpenCode's catalog (`squid/allowlist.txt`).
3. It starts the agent. In the game, ⚙ picks the model (from those providers) and the language.

With Copilot, the agent can reach GitHub again (it needs it to renew the session). If a session expires, the game says it has to be signed in again. Subscriptions haven't been tested yet: if one stops working after a while, `./scripts/blocked.sh` shows the missing domain.

To check the isolation: `./scripts/check-isolation.sh`. Every line should come out `ok`. If there's a DNS `AVISO`, your Docker version forwards DNS queries from the internal network: update it, because that is a channel for getting data out. It tests the IP `192.168.1.1` by default; pass it your router's if it's another.

### 4. How to reach the game

From least to most open:

1. **This computer only** (the default, `PAC_BIND=127.0.0.1`): `http://localhost:8080`.
2. **My phone from anywhere, with Tailscale** (recommended for the phone). Once:
   1. A Tailscale account; the app on the phone, with that account.
   2. In its admin panel, **DNS**: MagicDNS on, and **HTTPS Certificates** enabled.
   3. `./start.sh --tailscale` (it puts `COMPOSE_PROFILES=tailscale` in `.env`).
   4. Sign in: the game's ⚙ → «Conectar con Tailscale», or the link `start.sh` prints. Then pair the phone with the QR in the same card.

   The `tailscale` container (*userspace* mode, no auth key) runs `tailscale/start.sh`: `tailscale up` waits for the sign-in as long as it takes, then Serve publishes the game (`:443`) and the port (`:8443`) over HTTPS, inside the tailnet only. Its socket is shared read-only with the bridge (`ts-sock`), which reads the sign-in link, the machine's name (added to the allowed hosts by itself) and whether HTTPS is on. Nothing is opened on the Wi-Fi or the internet. HTTPS is needed to install the PWA and for notifications. Anyone in your tailnet who can reach that machine sees the game's door (and has to pair).

   Tailscale installed on the Mac works too: `tailscale serve --bg 8080` and `tailscale serve --bg --https=8443 8081`, with `PAC_HOSTS`, `PAC_PUBLIC_URL` and `PAC_PREVIEW_PUBLIC_URL` set by hand. Use `serve`, **not `funnel`**: `funnel` would publish it on the internet.
3. **My Wi-Fi**: `PAC_BIND=0.0.0.0` and `docker compose up -d edge`; open `http://<mac-ip>:8080`. **It isn't encrypted**: on a shared network, anyone can read the token. Without HTTPS the PWA can't be installed.

### 5. Pair each device

The bridge creates a token the first time it starts (in `bridge-data/token`; or set it with `PAC_TOKEN`). The pairing link, as a QR code to scan with the phone:

```sh
docker compose exec bridge node --experimental-strip-types packages/bridge/scripts/pair.ts http://<mac-ip>:8080/
```

Without an address it uses `PAC_PUBLIC_URL`. The link carries the token: whoever sees the QR code can use the game, so show it only to your phone. It's also in `docker compose logs bridge | grep pair`, with `localhost` (replace it with the address you reach the Mac by). The game keeps the token and removes it from the address bar; without it, the map asks to pair. To revoke every device: delete `token` from the volume and restart the bridge.

If you come in by a **name** (`macbook.local`, the Tailscale one…), add it to `PAC_HOSTS`; with an IP there's no need.

### 6. Orders

In the game, **Build** → «What shall we build?». The construction site appears and the drone goes to it. The agent asks with its question tool (they show up as decisions, with the option to answer in your own words) until it's clear, and ends with a `PLAN:`; then it starts building, ticking off the steps of its todo list, which is the progress you see. It only finishes when it says `CONSTRUIDO:` **and** there is a new commit on `main`. Each order is a new conversation with the agent.

If a message doesn't reach the agent, or after a restart the agent is no longer on the order, a decision comes up to retry or discard.

What each building looks like is decided by an **architect** that doesn't see code: it picks a base, an emblem and a clock from a closed catalog (`packages/protocol/src/architecture.ts`), and the size comes from the lines changed. By default it's the agent's own model, with the same key: a question with no tools whose answer can only be JSON with catalog ids (~2 s, a fraction of a cent). It also asks for a second emblem, to avoid repeating those already on the map. The construction site doesn't wait for it: it shows as scaffolding and takes its look when the answer comes. If it fails, keywords (or force them with `PAC_ARCHITECT=palabras`). With a dedicated classifier (`PAC_ARCHITECT_URL`, `_MODEL`, `_KEY`, and its domain in the allowlist), that one.

Without the phone, `packages/bridge/scripts/e2e.ts` runs a whole order from the terminal, answering the recommended option.

### 7. The port: see what was built

In the game, **Explore** → «Open the port». From then on, every new commit on `main` (a building, an improvement or a push of yours) is built and published on `:8081`; while it builds, the previous version is still shown, and also if the new one fails. **Visit** takes you inside: the game asks for a one-time pass and the port swaps it for a cookie of its own.

It knows how to run:
- a page (`index.html` at the root), as is;
- a Node project: with a `start` script, as a server (it must listen on `PORT`); with `build`, whatever it leaves in `dist/`, `build/` or `out/`;
- whatever `.pac/world.json` says (`install`, `build`, and `start` or `static`; the older `.pac/preview.json` too), which the agent writes. Its `check` and `test` are the arch: they run after installing and before building, one by one, and a version that fails one isn't shown (without them, `package.json`'s `lint`, `typecheck` and `test` scripts).

Node and Python come in the image; other languages, not yet. Through the `tailscale` container the port is at `:8443` by itself; with Tailscale on the Mac, publish it too (`tailscale serve --bg --https=8443 8081`) and put its address in `PAC_PREVIEW_PUBLIC_URL`.

### 8. The GitHub port, optional

So a world's code also lives on your GitHub. It opens from the game: **Explore → Open the GitHub port**, and the game guides you:

1. Create a **new, empty** repo just for this (not an important one: this isn't ready for that yet, see `docs/mvp-plan.md`).
2. Create a **fine-grained token for that repo only**, with the **Contents: read and write** permission and nothing else (GitHub adds **Metadata**, read-only, by itself; no *Workflows*: that way nothing can touch `.github/workflows/`), and a short expiration.
3. Paste the token into the game. The game finds the repo: it's the only one the token reaches. If the token reaches several, the game lists them with a warning (the token can write to all of them) and you pick one.

The game checks that the token reaches the repo, that it isn't a classic token and that it can't do more (no secrets, no administration), and that the repo is empty or has a history the world already contains. From then on, every new `main` of the world is copied there, **never forced**: if something changed on GitHub, a warning comes up and the game's copy stays ahead. Building cards link to their commits.

- **The bridge does the copying**: the token is kept in its data (`/data/worlds/<world>/github.json`, mode 600) and never reaches the agent's container. Only the bridge can go out to GitHub (see `squid/squid.conf`).
- **From the phone**, the token travels encrypted with the bridge's public key, which the phone got in the QR code. It protects against whoever listens on the Wi-Fi, not against whoever tampers with it: on a Wi-Fi that isn't yours, type it on the computer (`http://localhost:8080`).
- **Closing the GitHub port** forgets the token and stops copying; the GitHub repo stays as it is.
- On GitHub, if your plan allows it, a rule on `main`: no *force push* or deletion.

### See the code that was built

The project lives in the `repo` volume. To copy it out (it's code written by an agent: read it before running it):

```sh
docker run --rm -v pac-sandbox_repo:/repo:ro -v "$PWD/project:/out" alpine/git clone -q /repo /out
```

## Maintenance

- **Extend the allowlist**: `./scripts/blocked.sh` shows what was blocked. Add only what's needed to `squid/allowlist.txt` (`.domain.com` includes subdomains) and `docker compose restart proxy`.
- **Logs**: `docker compose logs -f bridge opencode`; the proxy's, `docker compose exec proxy tail -f /var/log/squid/access.log`.
- **Start from scratch**: `docker compose down -v` also deletes the project, the map (event log), the agent's sessions and the pairing.
- **Versions**: OpenCode is pinned in `opencode/Dockerfile` (`OPENCODE_VERSION`); `ubuntu/squid:latest` and `caddy:2-alpine` follow the latest.
