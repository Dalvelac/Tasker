FROM node:22-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
COPY scripts ./scripts
COPY tasker-web/package.json tasker-web/package-lock.json ./tasker-web/

RUN npm --prefix tasker-web ci

COPY tasker-web ./tasker-web

RUN npm run build

ENV TASKER_PERSIST_DIR=/data/wrangler \
    XDG_CONFIG_HOME=/data/xdg \
    WRANGLER_SEND_METRICS=false

VOLUME ["/data"]
EXPOSE 8788

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8788/api/sections').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["sh", "-c", "mkdir -p /data/wrangler /data/xdg && node scripts/db-migrate.mjs --persist-to /data/wrangler && if [ \"$TASKER_SEED_DEMO\" = \"1\" ]; then node scripts/db-seed.mjs --persist-to /data/wrangler --quiet --only-empty; fi && cd tasker-web && exec node node_modules/wrangler/bin/wrangler.js pages dev dist --ip 0.0.0.0 --port 8788 --persist-to /data/wrangler"]
