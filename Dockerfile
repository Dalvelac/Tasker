FROM node:22-slim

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

CMD ["sh", "-c", "mkdir -p /data/wrangler /data/xdg && node scripts/db-migrate.mjs --persist-to /data/wrangler && node tasker-web/node_modules/wrangler/bin/wrangler.js pages dev tasker-web/dist --ip 0.0.0.0 --port 8788 --persist-to /data/wrangler"]
