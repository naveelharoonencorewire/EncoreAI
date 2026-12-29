# one image carrying the API and the built web bundle, so there is a single thing to deploy behind a single certificate on a single origin
# the runtime runs compiled JavaScript and must never run through tsx or ts-node, since esbuild drops the decorator metadata NestJS depends on and every injected dependency comes up undefined

# ---------- build ----------
FROM node:22-slim AS build
WORKDIR /repo

RUN corepack enable

# manifests first, so a change to source does not re-resolve the dependency tree
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/api/package.json packages/api/
COPY packages/web/package.json packages/web/
RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages ./packages

ARG NUDGE_COMMIT=unknown
ARG NUDGE_BUILT_AT=unknown
RUN pnpm build:shared \
    && pnpm --filter @nudge/api build \
    && pnpm --filter @nudge/web build

# the api plus its workspace dependency, with development packages left behind
# legacy rather than inject-workspace-packages, which would hard-link shared at install time and stop a rebuild of it reaching the api without a reinstall
RUN pnpm deploy --filter @nudge/api --prod --legacy /out

# ---------- runtime ----------
FROM node:22-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production
# read by the web controller, and the bundle sits beside the server rather than on a second host
ENV NUDGE_WEB_DIR=/app/public
ENV API_PORT=4000

# npm and corepack are build tools and nothing here runs them, so they come out rather than sitting in the image carrying their own dependencies
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

COPY --from=build /out ./
COPY --from=build /repo/packages/web/dist ./public

# stamped at build time, since a running container has no repository to ask
ARG NUDGE_COMMIT=unknown
ARG NUDGE_BUILT_AT=unknown
ENV NUDGE_COMMIT=$NUDGE_COMMIT
ENV NUDGE_BUILT_AT=$NUDGE_BUILT_AT

# transcripts, voice diagnostics and the signed out sessions go here, and it belongs to node so a named volume mounted on it starts writable
RUN mkdir -p /app/logs && chown node:node /app/logs

# never root, and the node image already ships this user
USER node

EXPOSE 4000

# readiness rather than liveness, so an orchestrator only sends traffic once the database answers
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||4000)+'/api/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/main.js"]
