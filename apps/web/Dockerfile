# syntax=docker/dockerfile:1.7
FROM node:24-bookworm-slim AS dependencies
WORKDIR /workspace/apps/web
ENV NEXT_TELEMETRY_DISABLED=1
COPY apps/web/package.json apps/web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

FROM node:24-bookworm-slim AS builder
WORKDIR /workspace
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
COPY --from=dependencies /workspace/apps/web/node_modules ./apps/web/node_modules
COPY apps/web ./apps/web
# The web renderer imports core/src/rendering from the repository root. The
# offline demo generator (/demo/rapor) also needs the rest of Core, the demo
# and its synthetic fixtures. It runs with a temp DB and no credentials.
COPY core/package.json ./core/package.json
COPY core/src ./core/src
COPY core/demo ./core/demo
COPY core/test/fixtures/amazon ./core/test/fixtures/amazon
COPY core/test/fixtures/amazon-sp-api ./core/test/fixtures/amazon-sp-api
RUN cd apps/web && npm run demo:build && npm run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

RUN groupadd --system --gid 1001 nodejs \
    && useradd --system --uid 1001 --gid nodejs --create-home nextjs

# outputFileTracingRoot makes the standalone tree retain the monorepo layout.
COPY --from=builder --chown=nextjs:nodejs /workspace/apps/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /workspace/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=nextjs:nodejs /workspace/apps/web/public ./apps/web/public
# Served by /demo/rapor (lib/demo-report.ts); generated above, never from the host.
COPY --from=builder --chown=nextjs:nodejs /workspace/apps/web/demo-assets ./apps/web/demo-assets
# Keep the idempotent bootstrap CLI in the same immutable image. It writes only
# to the mounted /data volume and reads its password from a Compose secret.
COPY --from=builder --chown=nextjs:nodejs /workspace/apps/web/scripts/bootstrap-owner.ts ./apps/web/scripts/bootstrap-owner.ts
COPY --from=builder --chown=nextjs:nodejs /workspace/apps/web/lib/auth ./apps/web/lib/auth

USER 1001:1001
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
