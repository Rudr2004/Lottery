# syntax=docker/dockerfile:1
# Demo server images (deploy/compose.yml):
#   target `api`: the Fastify API (runs pending migrations on start; never seeds).
#   target `web`: Caddy with the built web app; serves it, proxies /api, automatic HTTPS.

FROM node:26-bookworm-slim AS build
ENV CI=1
# Node 25+ no longer bundles corepack; install the pinned pnpm directly.
RUN npm install -g pnpm@10.34.10
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/rules-core/package.json packages/rules-core/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @lottery/web build

FROM build AS api
ENV NODE_ENV=production API_HOST=0.0.0.0 API_PORT=3000 MIGRATE_ON_START=1
USER node
EXPOSE 3000
# Node directly (not through pnpm) so it receives SIGTERM from `docker compose stop`.
CMD ["node", "--import", "tsx", "apps/api/src/server.ts"]

FROM caddy:2-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
