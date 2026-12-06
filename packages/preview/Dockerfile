# The port: builds and serves the project's latest main. It runs code the
# agent wrote, so it lives in the sandbox like the agent: no secrets, out
# only through the proxy. Build from the repo root:
#   docker build -f packages/preview/Dockerfile .
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates python3 python3-venv python3-pip \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY packages/preview/package.json ./
COPY packages/preview/src ./src
# Checkouts and the npm cache start out owned by the user that builds.
RUN mkdir -p /srv /cache && chown node:node /srv /cache
USER node
EXPOSE 3000 9000
CMD ["node", "--experimental-strip-types", "--no-warnings", "src/supervisor.ts"]
