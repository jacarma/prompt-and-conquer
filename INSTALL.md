# Installing Prompt & Conquer

Prompt & Conquer is a mobile-first, RTS-style game for steering an AI coding agent. You order something ("a page to keep the shopping list"), the agent asks you what it needs, plans, builds and pushes, and a building rises on your map. Everything runs on your own computer, in Docker, with your own model key.

> **Not production-ready.** It is meant for experiments: let it build new things from scratch, never point it at a project or a repo you care about.

## What you need

- **Docker**: Docker Desktop on macOS (4 GB of RAM or more in *Settings → Resources*), or Docker Engine with Compose on Linux. Windows: only through WSL, untested.
- **git**.
- **An API key** from DeepSeek, Anthropic, OpenAI or OpenRouter. Make one just for this, with a **spending limit**. Subscriptions (Claude Pro/Max, ChatGPT, Copilot) are not supported.
- Optional: a phone on the same Wi-Fi.

Recommended: run it under a fresh macOS/Linux user without your personal logins, SSH keys or cloud sessions. The agent is boxed in (see [Security](#security)), but defence in depth is cheap.

## Install and start

```sh
git clone https://github.com/<owner>/prompt-and-conquer.git
cd prompt-and-conquer
./start.sh
```

The first time it sets things up (the settings file, a password between the game and the agent), asks whether you also want to play from your phone, builds everything (a few minutes) and **opens the game in your browser, already paired**. If you said yes to the phone, it also prints a **QR code**: scan it with the phone, on the same Wi-Fi.

In the game, **before you start**, connect the agent to a model: pick the provider, paste its API key and pick the model. The key goes to the agent's server and nowhere else; it is never written in a file of the project. You can change it later with ⚙.

`./start.sh` is also how you start it again on later days. `./start.sh --phone` opens it to your home Wi-Fi (with a new QR), `./start.sh --local` closes it to this computer only.

To check the isolation (every line should say «ok»): `infra/sandbox/scripts/check-isolation.sh`. If it prints a DNS warning, update Docker. It tests your router at `192.168.1.1` by default; pass your router's address if it is another.

## The phone

On the Wi-Fi the game travels **unencrypted** (plain HTTP): anyone on the same network could see what you play and the game's token. Secrets you type on the phone (provider keys, the GitHub token) are encrypted in the browser with the bridge's public key, which came in the QR code, so listening on the Wi-Fi isn't enough to read them; someone actively tampering with the network could still serve a different page. Play this way only at home, and go back with `./start.sh --local` when you're done.

If the phone doesn't load the game: allow Docker through the macOS firewall, and avoid guest networks (they isolate devices from each other).

To revoke every paired device: `docker compose exec bridge rm /data/token && docker compose restart bridge` (in `infra/sandbox`), then `./start.sh` again for a new link.

## In the game

- **Build**: a new order. **Tap a building** to see its steps, what the agent said, its commits, and to **improve** it.
- **Decisions**: questions and permissions from the agent. A marker on the map means it is waiting for you.
- **Explore → Open the port**: every new commit on `main` is built and served on `:8081` (static pages, or a Node app with `start`), only for paired devices. If a version doesn't start, the agent can fix it from a decision on that building. **Close the port** stops it.
- **Explore → Open the GitHub port** (optional): each new `main` is copied to a GitHub repo of yours, never forced. The game walks you through it: a **new, empty** repo and a **fine-grained token for that repo only**, with **Contents: Read and write** and nothing else. The game checks the token can't do more, and keeps it with the bridge; the agent never sees it.
- **Worlds**: tap the project's name at the top. Each world is its own project, with its repo, agent, history and map. Travel between them, or found a new one.

## Security

- The agent (OpenCode) runs in a container on an **internal network with no route out**. Its only way to the internet is a proxy with an **allowlist** (the model providers, npm, OpenCode's model catalog). It can't reach your LAN, your computer, GitHub, or the game's API.
- The **port** runs agent-written code in its own container, boxed in the same way, on its own origin (`:8081`) so it can't touch the game.
- The **bridge** (the game's server) is the only one that talks to the agent, holds the pairing token, the GitHub token and the sealing key, and is the only one allowed to reach GitHub.
- No host folders and no Docker socket are mounted anywhere: only Docker volumes.

More detail, in Spanish: [`infra/sandbox/README.md`](infra/sandbox/README.md) and [`docs/mvp-plan.md`](docs/mvp-plan.md).

## Stopping, updating, starting over

```sh
docker compose down                  # stop (your worlds stay in Docker volumes)
git pull && docker compose up -d --build   # update
docker compose down -v               # delete EVERYTHING: worlds, history, keys, tokens
```

Before `down -v`, back up what you want to keep, e.g. `docker run --rm -v pac-sandbox_repo:/v:ro -v "$PWD":/b alpine tar czf /b/repo.tgz -C /v .` (likewise `workspace` and `bridge-data`).

## Troubleshooting

- **«Nombre desconocido» / 421**: you opened the game through a host name (like `macbook.local`); add it to `PAC_HOSTS` in `.env` and `docker compose up -d bridge`. IP addresses always work.
- **The phone shows the map but asks to pair**: the link didn't arrive whole; scan the QR again instead of typing the address.
- **«No connection to OpenCode»** right after starting: wait half a minute; the agent's server is preparing the project.
- **The game opens but asks to pair**: open the link `./start.sh` printed (it carries the pairing), not just `localhost:8080`.
- **The agent can't reach its provider**: the provider's API domain must be in `squid/allowlist.txt` (then `docker compose restart proxy`).

## License

MIT (see [`LICENSE`](LICENSE)). 3D models by Kenney (CC0).
