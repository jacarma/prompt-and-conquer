# pac-bridge

Connects the game to a real agent. On one side it talks to the agent's *harness* ([OpenCode](https://opencode.ai), with `opencode serve`: its HTTP API and its event stream). On the other it serves the PWA and a stream of AG-UI events from the same origin.

```
OpenCode ──/event──► opencode.ts ──HarnessEvent──► Translator ──AG-UI + game:*──► EventLog ──SSE──► PWA
         ◄──/session, /question, /permission──  ◄──HarnessCall── Orders, resume ◄── POST /resume, /order ◄──
```

The rest of the bridge knows nothing about OpenCode: it only sees the types in `harness.ts`. Another harness would be another adapter.

## How it translates

| OpenCode | Harness | AG-UI / game |
| --- | --- | --- |
| The order's session (a new one per order) | `unit` | Thread (`threadId`) and a drone on the map |
| `session.status` `busy` | `busy` | `RUN_STARTED` (if none was open) |
| `message.part.updated` for a tool | `tool` | `TOOL_CALL_START` / `_END` and the drone's activity («Escribiendo index.html», «Ejecutando: npm test»…) |
| `todo.updated` | `steps` | The construction progress and the current step |
| `session.idle` (and `session.error`) | `turn_end` with its last words | `RUN_FINISHED` / `RUN_ERROR`; orders read `PLAN:` and `CONSTRUIDO:` there |
| `question.asked` | `question` | One decision per question, with its options and «Otra respuesta» for free text; the one ending in `(Recomendado)` shows as recommended, and the `header` gives the kind (Build / Defence / Conquest) |
| `permission.asked` | `approval` | A decision: «Permitir esta vez», «Permitir siempre», «Denegar» |
| `question.replied`/`rejected`, `permission.replied` | `settled` | Disappears from the map |
| `GET /question`, `/permission`, `/session/status` on (re)connecting | `pending` | The map up to date; a turn that ended while the bridge was away ends too |

- Questions from the same message are answered together; if one is skipped, the whole message is rejected. Cancelling a permission, or choosing something that wasn't offered, denies it.
- Approvals and questions from the same drone come out together in a single `RUN_FINISHED`: AG-UI doesn't allow partial answers.
- Sessions the agent opens (subagents) count as their drone's work.

## Orders (`orders.ts`)

The player asks for something; the construction site appears and the drone goes to it. The agent asks until it's clear and ends its turn with `PLAN:`; then it builds, and the order only finishes with `CONSTRUIDO:` **and** a new commit on `main` in the project's repo (`git.ts` reads it, read-only). A plan can be split into `PARTES:`, each on a new or existing building, with its own drone. If a message doesn't arrive, or after a restart the agent is no longer on the order, a decision comes up to retry or discard.

Where each new building goes is decided here, with `nextSite()` from the protocol: free flat land nearest the camp, spaced out.

## State and restarts

`EventLog` stores every published event in `$PAC_DATA_DIR/worlds/<world>/events.jsonl` (each world, its own history: see `worlds.ts`). A client that connects gets the whole log and rebuilds the same world with `reduce()`. If it reconnects, `?since=` sends only what it's missing.

After a restart, the translator starts empty: `closeStaleRuns()` closes the decisions left open in the log, and OpenCode's pending list brings back the ones still open. Which session belongs to which drone, and which turns were expected, is kept in `opencode.json`.

## Configuration

| Variable | Default | |
| --- | --- | --- |
| `OPENCODE_URL` | `http://opencode:4096` | |
| `OPENCODE_SERVER_PASSWORD` | | The one for `opencode serve` (HTTP basic, user `opencode`) |
| `PAC_MODEL` | the server's | `provider/model`, e.g. `deepseek/deepseek-flash` |
| `PAC_UNIT` | `agente` | The drone on the map |
| `PAC_PLAYER` | `el jugador` | What the agent calls the player in its messages |
| `PAC_REPO_DIR` | | The worlds' repos (bare, `w/<world>`), to know something has been built |
| `PAC_REPO_URL` | `PAC_REPO_DIR` | How the agent sees it, for its messages |
| `PAC_DATA_DIR` | `./data` | Worlds (each with its event log, orders and sessions), token, studio tuning |
| `PAC_CTL_DIR` | | Where to leave the current world for the agent's container (`world`) |
| `PAC_STATIC_DIR` | | The built PWA; without it only the API is served |
| `PORT` | `8080` | |
| `HOST` | all | Address the API listens on (in the sandbox, its `pac-control` one) |
| `PAC_TOKEN` | created in `$PAC_DATA_DIR/token` | Pairing token: the API requires `Authorization: Bearer <token>`; the PWA and `backend.json` are public |
| `PAC_HOSTS` | | Host names allowed besides IPs and `localhost` (others get 421, against *DNS rebinding*) |
| `PAC_PUBLIC_URL` | `http://localhost:8080/` | Where the game opens: the pairing link in the log starts with it |
| `PAC_ARCHITECT_URL`, `_MODEL`, `_KEY` | | A classifier for what buildings look like; without it, the agent's model, then keywords |

## API

- `GET /events`: Server-Sent Events, one AG-UI event per message.
- `POST /resume`: a `ResumeInput` as JSON. It only accepts `application/json`, and the bridge doesn't answer CORS: that way the browser won't let another open site approve commands.
- `POST /order`, `GET`/`PUT /buildings.json`: orders and the studio tuning.
- `POST /github/open`, `/github/close`: the GitHub port (the token sealed with the bridge's public key, or in clear from this machine only).
- `GET /backend.json`: `{"backend":"bridge","pairing":true}`. The PWA uses it to know a bridge is serving it.
- Everything else: the PWA.

**Pairing**: every API route requires `Authorization: Bearer <token>` (see `PAC_TOKEN`). The device gets it once with the `#pair=…` link in the log, keeps it in its storage (never in a cookie: the preview, on another port of the same host, would receive it) and reads `/events` with `fetch`, because `EventSource` doesn't send headers. Also, only known host names are served (`PAC_HOSTS`).

## Development

```sh
pnpm --filter @pac/bridge test
```

`test/opencode.test.ts` starts a fake OpenCode (event stream and API) to test the adapter.

`scripts/e2e.ts` runs a whole order against a real bridge, without a phone: it places the order, answers the recommended option and follows it until it's finished.

```sh
PAC_TOKEN=… node --experimental-strip-types packages/bridge/scripts/e2e.ts http://localhost:8080 "Una página con un contador"
```

## To do

- Cost: OpenCode gives each message's cost (`info.cost`); it isn't carried to the map's budget yet.
- Questions with several answers: the game lets you pick only one option.
