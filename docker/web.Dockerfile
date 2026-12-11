# syntax=docker/dockerfile:1

FROM node:22.22-bookworm-slim AS toolchain
RUN npm i -g pnpm@11.10.0
WORKDIR /app
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=1

FROM toolchain AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile

FROM deps AS build
COPY packages/contracts packages/contracts
COPY apps/web apps/web
RUN pnpm --filter @horsemoon/web build

FROM toolchain AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --prod

FROM node:22.22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=3000
RUN apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/apps/web/node_modules ./apps/web/node_modules
COPY --from=build /app/packages/contracts ./packages/contracts
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY apps/web/server.mjs apps/web/package.json ./apps/web/
COPY apps/web/src/lib/live/ws-proxy.mjs ./apps/web/src/lib/live/ws-proxy.mjs
COPY db/migrations ./db/migrations
COPY docker/web-entrypoint.sh /usr/local/bin/web-entrypoint.sh
COPY apps/web/scripts/seed-demo.mjs ./apps/web/scripts/seed-demo.mjs
COPY apps/web/scripts/push-worker.mjs ./apps/web/scripts/push-worker.mjs
RUN chmod 0755 /usr/local/bin/web-entrypoint.sh \
 && useradd --system --uid 10001 --create-home --shell /usr/sbin/nologin web \
 && chown -R web:web /app
USER web
WORKDIR /app/apps/web
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=90s --retries=18 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/local/bin/web-entrypoint.sh"]
