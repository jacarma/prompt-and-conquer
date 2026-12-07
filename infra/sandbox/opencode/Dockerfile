# OpenCode, the agent harness: its server only, with what a coding agent
# needs (git, Node, Python). Pinned; the bridge speaks its HTTP API.
FROM node:22-bookworm-slim
ARG OPENCODE_VERSION=1.19.6
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates python3 python3-venv curl \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g "opencode-ai@${OPENCODE_VERSION}" \
 && npm cache clean --force
# The repo (bare, what the bridge reads) and the agent's clone of it are
# volumes; created here so they start out owned by the agent's user.
RUN mkdir -p /repo /workspace /ctl && chown node:node /repo /workspace /ctl
COPY --chmod=755 start.sh /usr/local/bin/pac-start
COPY --chmod=755 post-receive /usr/local/share/pac/post-receive
USER node
WORKDIR /workspace
ENTRYPOINT ["pac-start"]
