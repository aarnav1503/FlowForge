# Hardened multi-stage production Dockerfile for FlowForge API (NestJS).
# Build from monorepo root: docker build -f apps/api/Dockerfile -t flowforge-api .
FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.6.1 --activate
WORKDIR /app

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api
RUN pnpm install --frozen-lockfile --filter @flowforge/api...
RUN pnpm --filter @flowforge/api exec prisma generate
RUN pnpm --filter "./packages/*" build && pnpm --filter @flowforge/api build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -S flowforge && adduser -S flowforge -G flowforge
COPY --from=build --chown=flowforge:flowforge /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=build --chown=flowforge:flowforge /app/node_modules ./node_modules
COPY --from=build --chown=flowforge:flowforge /app/packages ./packages
COPY --from=build --chown=flowforge:flowforge /app/apps/api/package.json ./apps/api/
COPY --from=build --chown=flowforge:flowforge /app/apps/api/prisma ./apps/api/prisma
COPY --from=build --chown=flowforge:flowforge /app/apps/api/dist ./apps/api/dist
COPY --from=build --chown=flowforge:flowforge /app/apps/api/node_modules ./apps/api/node_modules

USER flowforge
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/v1/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/api/dist/main.js"]
