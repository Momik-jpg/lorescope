# syntax=docker/dockerfile:1

# --- web UI and server -------------------------------------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# --- Lore CLI from Epic's GitHub releases ------------------------------------
FROM debian:bookworm-slim AS lore
ARG LORE_VERSION=""
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl tar && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://raw.githubusercontent.com/EpicGames/lore/main/scripts/install.sh \
      | LORE_INSTALL_DIR=/opt/lore LORE_VERSION="${LORE_VERSION}" bash

# --- runtime -----------------------------------------------------------------
FROM node:22-bookworm-slim
LABEL org.opencontainers.image.source="https://github.com/Momik-jpg/lorescope" \
      org.opencontainers.image.description="Self-hosted web UI for Epic's Lore version control" \
      org.opencontainers.image.licenses="MIT"
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=lore /opt/lore/lore /usr/local/bin/lore
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
ENV HOST=0.0.0.0 PORT=3000 LORESCOPE_DATA=/data NODE_ENV=production
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 3000
USER node
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/server/server/src/index.js"]
