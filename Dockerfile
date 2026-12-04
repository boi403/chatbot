# syntax=docker/dockerfile:1
# Build multi-estágio do chatbot para VPS.
#   target "runner"   -> app Next.js (standalone), imagem enxuta
#   target "migrator" -> roda as migrações do banco e sai

ARG NODE_VERSION=22-bookworm-slim

FROM node:${NODE_VERSION} AS base
RUN corepack enable
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV BUILD_STANDALONE=true NODE_ENV=production NEXT_PUBLIC_DISABLE_BOTID=true
RUN pnpm exec next build

# Usa o builder (tem tsx/drizzle) só para migrar.
FROM builder AS migrator
CMD ["pnpm", "exec", "tsx", "lib/db/migrate.ts"]

FROM node:${NODE_VERSION} AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
# Usuário sem privilégios que já vem na imagem oficial do Node.
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/ping').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server.js"]
