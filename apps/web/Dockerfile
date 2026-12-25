# Hardened multi-stage production Dockerfile for FlowForge Web (React + Vite SPA).
# Build from monorepo root: docker build -f apps/web/Dockerfile -t flowforge-web .
FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.6.1 --activate
WORKDIR /app

FROM base AS build
ARG VITE_API_BASE_URL=/api/v1
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/web ./apps/web
RUN pnpm install --frozen-lockfile --filter @flowforge/web...
RUN pnpm --filter "./packages/*" build && pnpm --filter @flowforge/web build

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
# Rendered to conf.d/default.conf at startup. API_UPSTREAM is the API's internal address.
ENV API_UPSTREAM=http://127.0.0.1:3001 NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1
COPY apps/web/nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build --chown=nginx:nginx /app/apps/web/dist /usr/share/nginx/html
USER 101
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
CMD ["nginx", "-g", "daemon off;"]
