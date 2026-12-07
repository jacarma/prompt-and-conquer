# pac-bridge: the harness adapter plus the built PWA, from one origin.
# Build from the repo root: docker build -f packages/bridge/Dockerfile .

FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @pac/client build

FROM node:22-alpine
WORKDIR /app
# git: to read the project repo (a building is built when main has a new commit).
RUN corepack enable && apk add --no-cache git
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/protocol ./packages/protocol
COPY packages/bridge ./packages/bridge
RUN pnpm install --prod --frozen-lockfile --filter "@pac/bridge..." && rm -rf /root/.cache /root/.local/share/pnpm
COPY --from=build /app/apps/client/dist ./public

ENV NODE_ENV=production \
    PORT=8080 \
    PAC_DATA_DIR=/data \
    PAC_STATIC_DIR=/app/public
RUN mkdir /data /ctl && chown node:node /data /ctl
VOLUME /data
USER node
EXPOSE 8080
CMD ["node", "--experimental-strip-types", "--no-warnings", "packages/bridge/src/main.ts"]
