# Installing Prompt & Conquer

Prompt & Conquer is a mobile-first, RTS-style game for steering an AI coding agent. You order something ("a page to keep the shopping list"), the agent asks you what it needs, plans, builds and pushes, and a building rises on your map. Everything runs on your own computer, in Docker, with your own model key.

> **Not production-ready.** It is meant for experiments: let it build new things from scratch, never point it at a project or a repo you care about.

## What you need

- **Docker**: Docker Desktop on macOS (4 GB of RAM or more in *Settings → Resources*), or Docker Engine with Compose on Linux. Windows: Docker Desktop with WSL (see [Windows](#windows)).
- **git**.
- **A model provider**: an API key (better one just for this, with a **spending limit**) or a subscription such as ChatGPT Plus/Pro, GitHub Copilot or OpenCode Go. Not Claude Pro/Max.
- Optional: a phone, on the same Wi-Fi, or anywhere with a free [Tailscale](https://tailscale.com) account (needed to install the game as an app and get notifications).

Recommended: run it under a fresh macOS/Linux user without your personal logins, SSH keys or cloud sessions. The agent is boxed in (see [Security](#security)), but defence in depth is cheap.

## Install and start

```sh
git clone https://github.com/jacarma/prompt-and-conquer.git
cd prompt-and-conquer
./start.sh
```

The first time it sets things up (the settings file, a password between the game and the agent), asks whether you also want to play from your phone, builds everything (a few minutes) and **opens the game in your browser, already paired**. If you said yes to the phone, it also prints a **QR code**: scan it with the phone, on the same Wi-Fi.

The first time it also asks **which model provider** the agent will work with, and runs OpenCode's own sign-in in the terminal: an API key, or a **subscription** (ChatGPT Plus/Pro, GitHub Copilot, OpenCode Go, GLM, Kimi, Qwen and MiniMax coding plans…), or OpenCode's free models. If one doesn't work, try another. The sign-in runs in a container of its own, with the agent stopped; then **only the providers you signed in to** are let through the agent's proxy. Claude Pro/Max subscriptions can't be used (Anthropic doesn't allow them in third-party tools).

In the game, ⚙ picks the model (among those providers') and the language. To add or change a provider later: `./start.sh --provider`. If a subscription's session expires, the game tells you to sign in again that way.

`./start.sh` is also how you start it again on later days. `./start.sh --phone` opens it to your home Wi-Fi (with a new QR), `./start.sh --local` closes it to this computer only, `./start.sh --tailscale` lets you play away from home too (see below), `./start.sh --provider` signs in to model providers.

To check the isolation (every line should say «ok»): `infra/sandbox/scripts/check-isolation.sh`. If it prints a DNS warning, update Docker. It tests your router at `192.168.1.1` by default; pass your router's address if it is another.

### Windows

It runs inside WSL (a Linux built into Windows), with Docker Desktop:

1. In PowerShell as administrator: `wsl --install`, and restart. Ubuntu opens and asks you for a Linux user and password. If it says Ubuntu already exists, skip this step.
2. Install Docker Desktop for Windows and open it. In *Settings → Resources → WSL integration*, turn on Ubuntu, then *Apply & restart*.
3. Open Ubuntu with `wsl -d Ubuntu` (plain `wsl` may open `docker-desktop`, Docker's own minimal Linux, which has no git). In the Ubuntu terminal: `sudo apt update && sudo apt install -y git`, then the three commands above. Clone it in your Linux home (`cd ~`), not under `C:` (`/mnt/c/...`): it's much slower there, and Windows line endings break the scripts.

`./start.sh` opens the game in your Windows browser. For the phone, the Wi-Fi has to be a *private* network in Windows, and the firewall has to let Docker Desktop through.

If `docker` isn't found in Ubuntu, or Docker Desktop says *WSL distro terminated abruptly* or WSL shows *E_UNEXPECTED*: quit Docker Desktop, run `wsl --update` in PowerShell, restart Windows (Restart, not Shut down), open Ubuntu, then Docker Desktop, and wait for *Engine running*.

## The phone

Two ways: on your home Wi-Fi (`./start.sh --phone`), or anywhere with Tailscale (`./start.sh --tailscale`). Tailscale is the better one: encrypted, with HTTPS, and it doesn't open the game to the Wi-Fi.

### Away from home, with Tailscale

Tailscale makes a private network between your own devices, wherever they are. The game joins it as one more machine, called `pac`, and is published only inside it (Tailscale Serve, never Funnel), with a real certificate. The personal plan is free.

1. Create a Tailscale account, and install the Tailscale app on your phone, signed in with it.
2. In its admin panel, **DNS**: check that MagicDNS is on, and under **HTTPS Certificates**, click **Enable**.
3. `./start.sh --tailscale`. The first time, Tailscale waits for you to sign in: in the game, ⚙ (on the worlds screen or inside a world) → **Connect with Tailscale**, or the link the terminal prints. Use the same account as on the phone.
4. The settings card then shows a QR code (and `./start.sh --tailscale` prints it too). Scan it with the phone, with Tailscale on, to open `https://pac.<your-tailnet>.ts.net/`. No pairing needed: any of your devices signed in to that Tailscale account gets in by itself (also after clearing the browser's data, on a new phone, or in the app installed on an iPhone).

Over Tailscale the game can be **installed as an app** (Chrome's ⋮ menu → *Install app*; on an iPhone, Share → *Add to Home Screen*) and send **notifications** when an agent asks you something, even with the phone locked: ⚙ → *Notifications* → *Turn on notifications*, then *Test*. They travel encrypted through the browser's push service (Google's, on Android), which can't read them.

No auth key, and nothing to set in `.env`: the bridge reads Tailscale's state and accepts its name by itself. Worth knowing: with HTTPS on, machine names appear in public certificate logs (people can see a `pac` exists, not get in). Being in the tailnet isn't enough to play: only devices of the account the `pac` machine is signed in with get in (Tailscale says who is connecting, and the bridge checks it), and each gets a session that lasts a few hours and renews itself. Someone you share the tailnet with still needs the QR from you. To shut a device out, remove it from your tailnet. `./start.sh --no-tailscale` turns it off; signing the machine out is done in Tailscale's admin panel (*Machines*).

### On the Wi-Fi

On the Wi-Fi the game travels **unencrypted** (plain HTTP): anyone on the same network could see what you play and the game's token. Secrets you type on the phone (a provider key, the GitHub token) are encrypted in the browser with the bridge's public key, which came in the QR code, so listening on the Wi-Fi isn't enough to read them; someone actively tampering with the network could still serve a different page. Play this way only at home, and go back with `./start.sh --local` when you're done.

If the phone doesn't load the game: allow Docker through the macOS firewall, and avoid guest networks (they isolate devices from each other).

To revoke every paired device: `docker compose exec bridge rm /data/token && docker compose restart bridge` (in `infra/sandbox`), then `./start.sh` again for a new link.

## In the game

- **Build**: a new order. **Tap a building** to see its steps, what the agent said, its commits, and to **improve** it.
- **Decisions**: questions and permissions from the agent. A marker on the map means it is waiting for you.
- **Explore → Open the port**: every new commit on `main` is built and served on `:8081` (static pages, or a Node app with `start`), only for paired devices. If a version doesn't start, the agent can fix it from a decision on that building. **Close the port** stops it.
- **Explore → Open the GitHub port** (optional): each new `main` is copied to a GitHub repo of yours, never forced. The game walks you through it: a **new, empty** repo and a **fine-grained token for that repo only**, with **Contents: Read and write** and nothing else (GitHub adds **Metadata**, read-only, by itself). You paste only the token: the game finds the repo. The game checks the token can't do more, and keeps it with the bridge; the agent never sees it.
- **Worlds**: tap the project's name at the top. Each world is its own project, with its repo, agent, history and map. Travel between them, or found a new one.

## Security

- The agent (OpenCode) runs in a container on an **internal network with no route out**. Its only way to the internet is a proxy with an **allowlist** (the model providers, npm, OpenCode's model catalog). It can't reach your LAN, your computer, GitHub, or the game's API.
- The **port** runs agent-written code in its own container, boxed in the same way, on its own origin (`:8081`) so it can't touch the game.
- The **bridge** (the game's server) is the only one that talks to the agent, holds the pairing token, the GitHub token and the sealing key, and is the only one allowed to reach GitHub.
- No host folders and no Docker socket are mounted anywhere: only Docker volumes.

More detail: [`infra/sandbox/README.md`](infra/sandbox/README.md) and [`docs/mvp-plan.md`](docs/mvp-plan.md).

## Stopping, updating, starting over

```sh
docker compose down                  # stop (your worlds stay in Docker volumes)
git pull && docker compose up -d --build   # update
docker compose down -v               # delete EVERYTHING: worlds, history, keys, tokens
```

Before `down -v`, back up what you want to keep, e.g. `docker run --rm -v pac-sandbox_repo:/v:ro -v "$PWD":/b alpine tar czf /b/repo.tgz -C /v .` (likewise `workspace` and `bridge-data`).

## Troubleshooting

- **«Unknown host name» / 421**: you opened the game through a host name (like `macbook.local`); add it to `PAC_HOSTS` in `.env` and `docker compose up -d bridge`. IP addresses always work.
- **Tailscale: the card says HTTPS is missing**: in Tailscale's admin panel, **DNS** → **HTTPS Certificates** → Enable. The game picks it up within half a minute.
- **Tailscale: the phone can't open `https://pac.….ts.net`**: the Tailscale app on the phone has to be on and signed in with the same account as the game. `./start.sh --tailscale` says what state Tailscale is in; `docker compose logs tailscale` (in `infra/sandbox`) has the details.
- **Notifications: «Notifications need HTTPS»**: open the game through its Tailscale address, not the Wi-Fi one. If they were blocked in the browser, allow them in the site's settings.
- **The phone shows the map but asks to pair**: the link didn't arrive whole; scan the QR again instead of typing the address.
- **«No connection to OpenCode»** right after starting: wait half a minute; the agent's server is preparing the project.
- **The game opens but asks to pair**: open the link `./start.sh` printed (it carries the pairing), not just `localhost:8080`.
- **The agent can't reach its provider**: sign in again with `./start.sh --provider`; the proxy only lets through the providers signed in there (`infra/sandbox/providers.tsv` lists their domains).

## License

MIT (see [`LICENSE`](LICENSE)). 3D models by Kenney (CC0).
