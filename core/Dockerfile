# Product Intelligence core execution boundary — see docker-compose.yml's
# `pi-core` service. Zero npm dependencies (see package.json), so this image
# needs nothing beyond Node itself; no `npm install` step exists because
# there is nothing to install.
#
# NOT YET DEPLOYED LIVE this phase — see
# docs/planning/PRODUCT-INTELLIGENCE-V1-PRODUCTION-INTEGRATION.md.
FROM node:22-alpine

WORKDIR /app
COPY . .

# node:sqlite is stable at this Node version without an experimental flag
# (see core/README.md's Runtime section) — no extra flag needed here.
#
# initDb()'s default path resolves to /data/product-intelligence.db (a
# sibling of /app, matching the "data/ sits next to core/" layout — see
# db.js). Mount a named volume at /data for persistence across container
# recreation; docker-compose.yml defines the pi_core_data named volume, but
# applying that repository-side definition remains a separate deploy step.
ENV PI_CORE_PORT=8890
ENV PI_CORE_DB_PATH=/data/product-intelligence.db
EXPOSE 8890

CMD ["node", "src/server.js"]
