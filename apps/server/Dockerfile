# Cloud host plus its web client. Build from the repo root:
#   docker build -f apps/server/Dockerfile -t n8n-loop-server .
#   docker run -p 4317:4317 -e N8N_LOOP_SECRET_KEY=... -v n8n-loop-data:/data n8n-loop-server
# Plain HTTP: put it behind Tailscale, or a proxy/platform that adds TLS.
FROM node:24-slim
RUN corepack enable && apt-get update && apt-get install -y --no-install-recommends git ca-certificates zsh && rm -rf /var/lib/apt/lists/* \
  && git clone --depth=1 https://github.com/ohmyzsh/ohmyzsh.git /root/.oh-my-zsh \
  && printf 'export ZSH="$HOME/.oh-my-zsh"\nZSH_THEME="robbyrussell"\nplugins=(git)\nsource "$ZSH/oh-my-zsh.sh"\n' > /root/.zshrc
ENV SHELL=/bin/zsh
WORKDIR /app
# The web build lives in the desktop app; it doesn't need Electron's binary.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts \
  && pnpm --filter @n8n-loop/desktop build:web \
  && mkdir -p /data && chown -R node:node /data /app

ENV N8N_LOOP_DATA_DIR=/data \
    N8N_LOOP_WEB_DIR=/app/apps/desktop/out/web \
    N8N_LOOP_HOST=0.0.0.0 \
    N8N_LOOP_PORT=4317
VOLUME /data
EXPOSE 4317
USER node
WORKDIR /app/apps/server
CMD ["node", "--import", "tsx", "--import", "@n8n-loop/host/raw-loader", "src/main.ts"]
