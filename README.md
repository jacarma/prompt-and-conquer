# Prompt & Conquer

**Steer AI coding agents like a strategy game, from your phone.**

Each project is a world. You order a building, the agent asks what it needs, and you decide in a couple of taps. Then a building rises on the map as real code gets written, committed and published.

<p align="center">
  <a href="https://prompt-and-conquer.netlify.app"><img src="docs/img/hero.jpg" alt="Four screens from the game: the ship landing on a new world, the agent asking a question with three options, a finished building with its steps and commit, and the ports on the coast" width="100%"></a>
</p>

<p align="center">
  <a href="https://prompt-and-conquer.netlify.app"><b>▶ Play the demo</b></a> (2 minutes, in your browser, nothing to install)
  &nbsp;·&nbsp;
  <a href="INSTALL.md"><b>Install it</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/jacarma/prompt-and-conquer/discussions/1"><b>Give feedback</b></a>
</p>

## Why

Waiting on an agent usually means scrolling through a wall of text. Prompt & Conquer gives you a map instead: what is being built, what is done, and what needs you. A question from the agent is a marker on the map, answered in seconds. It's made for idle moments, like a mobile game, except that what you leave behind is working software.

## How it works

1. **Order something.** "A page for my bakery with the opening hours." A construction site appears on your map and a drone flies out.
2. **Decide.** Before building, the agent asks what it needs: a question with a few options, one of them recommended. Tap, done. Permissions work the same way, so nothing happens without you.
3. **Watch it grow.** The progress is the agent's own list of steps. A building is only finished when there is a new commit.
4. **Ship it.** Open the **preview port** and every new version is served to your phone. Open the **GitHub port** and every version is also pushed to a repo of yours.

Each world is its own project, with its own repo, agent, history and map. You can run several at once and travel between them.

## Quick start

You need **Docker**, **git** and a **model provider**: an API key, or a subscription such as ChatGPT Plus/Pro, GitHub Copilot or OpenCode Go.

```sh
git clone https://github.com/jacarma/prompt-and-conquer.git
cd prompt-and-conquer
./start.sh
```

The first run takes a few minutes. It asks which model provider to use, then opens the game in your browser, already paired. To play from your phone, say yes when it asks: it prints a QR code to scan on the same Wi-Fi.

To play away from home too, run `./start.sh --tailscale` (a free [Tailscale](https://tailscale.com) account, on the computer and the phone). The game gets HTTPS, installs on the phone as an app, and sends a notification when an agent asks you something, even with the phone locked. Steps in [INSTALL.md](INSTALL.md#away-from-home-with-tailscale).

Full guide, options and troubleshooting: **[INSTALL.md](INSTALL.md)**.

> **Early and experimental.** Let it build new things from scratch. Don't point it at a project or repo you care about.

## Safe by design

- **The agent is boxed in.** It runs in a container with no route out, except a proxy that only lets through your model provider and npm. It can't reach your network, your files or GitHub.
- **It never sees your secrets.** The GitHub token stays with the game's server, the only part allowed to push.
- **Nothing goes out without you.** Every action that publishes or sends something goes through a decision on your phone.

Details: [Security in INSTALL.md](INSTALL.md#security).

## Under the hood

A Three.js PWA that speaks [AG-UI](https://docs.ag-ui.com), so any agent backend could drive it. Today it drives [OpenCode](https://opencode.ai), with any model. The map is procedural, rendering stops when nothing moves, and everything on screen comes from an event. See **[docs/architecture.md](docs/architecture.md)** to run it in development or work on it.

## Credits and license

MIT, see [LICENSE](LICENSE). 3D models from [Kenney](https://www.kenney.nl)'s kits, under CC0; their licences are in `apps/client/public/models/`.
