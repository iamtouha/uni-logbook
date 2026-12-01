# Self-hosted Uni Logbook: the web UI, its API and the MCP server over HTTP.
# Build from the repository root:
#   docker build -f apps/server/Dockerfile -t uni-logbook .
# Data (tracker.db, stored files, calendar.ics) lives in the /data volume.

# ---- build: web UI (vite) and the bundled server (esbuild) ----
FROM node:24-bookworm-slim AS build
WORKDIR /src
# The desktop workspace's Electron binary is not needed to build the web UI.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1 \
    npm_config_fund=false \
    npm_config_audit=false
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/desktop/package.json apps/desktop/
COPY apps/mcp/package.json apps/mcp/
COPY apps/server/package.json apps/server/
RUN npm ci
COPY . .
RUN npm run build -w @uni/server
# puppeteer-core stays outside the bundle: install the locked version on its own.
RUN version=$(node -p "require('./node_modules/puppeteer-core/package.json').version") \
 && mkdir -p /out \
 && cd /out \
 && echo '{"private":true,"type":"module"}' > package.json \
 && npm install --omit=dev --no-package-lock "puppeteer-core@${version}" \
 && cp -r /src/apps/server/dist/server.js /src/apps/server/dist/web /out/

# ---- runtime ----
FROM node:24-bookworm-slim
# Chromium prints CV PDFs; the fonts stand in for the CV font stacks
# (Times/Arial: Liberation, Palatino/Bookman: URW base35, fallback: DejaVu).
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      chromium fonts-liberation2 fonts-urw-base35 fonts-dejavu-core tini ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /data \
 && chown node:node /data
WORKDIR /app
COPY --from=build --chown=root:root /out/ /app/
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    TRACKER_DB=/data/tracker.db \
    CHROMIUM_PATH=/usr/bin/chromium
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "/app/server.js"]

LABEL org.opencontainers.image.title="Uni Logbook" \
      org.opencontainers.image.description="Self-hosted Uni Logbook: web app and MCP server" \
      org.opencontainers.image.source="https://github.com/iamtouha/uni-logbook" \
      org.opencontainers.image.licenses="PolyForm-Noncommercial-1.0.0"
