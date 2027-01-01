# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts=false && npm cache clean --force

FROM ${NODE_IMAGE} AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY vite.config.ts tsconfig.json ./
COPY src/web src/web
RUN npm run build

FROM ${NODE_IMAGE}
ENV NODE_ENV=production PORT=3000 UPLOAD_DIR=/data/proofs
# UID tetap dan bukan 1000 supaya tidak bentrok dengan user di host untuk volume foto.
RUN addgroup -S -g 10001 app && adduser -S -D -H -u 10001 -G app app \
  && mkdir -p /data/proofs && chown -R app:app /data
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json ./
COPY migrations migrations
COPY src/server src/server
COPY --from=web /app/dist/web dist/web
ARG GIT_SHA=dev
ENV GIT_SHA=${GIT_SHA}
USER app
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz >/dev/null || exit 1
CMD ["node", "src/server/main.ts"]
