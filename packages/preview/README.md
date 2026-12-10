# @pac/preview

The port: builds the project's latest `main` and serves it, so you can see and use what the agents have built.

- `src/detect.ts`: how a project runs, from its files (pure, with tests).
- `src/supervisor.ts`: watches `main` in the bare repo (`PREVIEW_REPO`), and for each new commit extracts it (`git archive`: no `.git`, no hooks), installs, builds and starts it. Only then does it switch versions: the previous one keeps serving until the new one works, and if the new one fails, the old one stays. The product on `:3000`; the status (`GET /status`) and opening it (`POST /enable`) on `:9000`.

It runs code written by an agent: only inside its sandbox container (`infra/sandbox`), with no secrets and going out only through the proxy.

```sh
pnpm --filter @pac/preview test
PREVIEW_REPO=/path/to/repo.git PREVIEW_ENABLED=1 pnpm --filter @pac/preview start
```
