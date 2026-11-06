# Cloud host plus its web client. Build from the repo root:
#   docker build -f apps/server/Dockerfile -t rokura-server .
#   docker run -p 4317:4317 -e ROKURA_SECRET_KEY=... -v rokura-data:/data rokura-server
# Plain HTTP: put it behind Tailscale, or a proxy/platform that adds TLS.
FROM node:24-slim
RUN corepack enable && apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# The web build lives in the desktop app; it doesn't need Electron's binary.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts \
  && pnpm --filter @rokura/desktop build:web

ENV ROKURA_DATA_DIR=/data \
    ROKURA_WEB_DIR=/app/apps/desktop/out/web \
    ROKURA_HOST=0.0.0.0 \
    ROKURA_PORT=4317
VOLUME /data
EXPOSE 4317
WORKDIR /app/apps/server
CMD ["node", "--import", "tsx", "src/main.ts"]
