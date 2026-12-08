FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    TV_CDP_HOST=host.docker.internal \
    TV_CDP_PORT=9222
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json package-lock.json LICENSE ./
COPY src/ ./src/
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/tradingview-entrypoint
RUN mkdir -p /app/screenshots /data && chown node:node /app/screenshots /data
USER node
WORKDIR /data
ENTRYPOINT ["/usr/local/bin/tradingview-entrypoint"]
CMD ["tv", "--help"]
