# Hardened multi-stage production Dockerfile for FlowForge Worker (BullMQ).
# Build from monorepo root: docker build -f apps/worker/Dockerfile -t flowforge-worker .
FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.6.1 --activate
WORKDIR /app

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/api/package.json ./apps/api/
COPY apps/api/prisma ./apps/api/prisma
COPY apps/worker ./apps/worker
# The Prisma CLI is a dependency of the API package; both packages share one generated client.
RUN pnpm install --frozen-lockfile --filter @flowforge/worker... --filter @flowforge/api
RUN pnpm --filter @flowforge/api exec prisma generate
RUN pnpm --filter "./packages/*" build && pnpm --filter @flowforge/worker build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -S flowforge && adduser -S flowforge -G flowforge
COPY --from=build --chown=flowforge:flowforge /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=build --chown=flowforge:flowforge /app/node_modules ./node_modules
COPY --from=build --chown=flowforge:flowforge /app/packages ./packages
COPY --from=build --chown=flowforge:flowforge /app/apps/worker/package.json ./apps/worker/
COPY --from=build --chown=flowforge:flowforge /app/apps/worker/dist ./apps/worker/dist
COPY --from=build --chown=flowforge:flowforge /app/apps/worker/node_modules ./apps/worker/node_modules

USER flowforge
EXPOSE 3002
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3002/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/worker/dist/index.js"]
