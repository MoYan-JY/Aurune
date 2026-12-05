# SPDX-License-Identifier: GPL-3.0-only
# Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan
# Optional Self-Hosted Companion Gateway + Static Web Edition Image

FROM node:22-alpine AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.34.9 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/renderer ./apps/renderer
COPY apps/web-server ./apps/web-server

RUN pnpm install --frozen-lockfile --ignore-scripts
RUN pnpm build:packages && pnpm --filter @meloharbor/renderer build:web && pnpm --filter @meloharbor/web-server build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4290
ENV HOST=0.0.0.0
ENV STATIC_DIR=/app/dist-web

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/apps/web-server ./apps/web-server
COPY --from=builder /app/dist-web ./dist-web

EXPOSE 4290
CMD ["node", "apps/web-server/dist/server.js"]
