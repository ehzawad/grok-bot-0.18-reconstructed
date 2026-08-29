FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates chromium \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /app /data \
    && chown -R node:node /app /data

WORKDIR /app
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node public ./public
COPY --chown=node:node scripts ./scripts

ENV HOME=/home/node \
    GROKBOT_HOST=0.0.0.0 \
    GROKBOT_PORT=3210 \
    GROKBOT_DATA_DIR=/data \
    GROKBOT_BROWSER_PATH=/usr/bin/chromium \
    GROKBOT_BROWSER_HEADLESS=true

USER node
VOLUME ["/data"]
EXPOSE 3210
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:3210/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "src/server.mjs"]
