# Two images for production. `app` runs the API and the workers, `web` serves the web app and is the only one that faces the internet.
FROM node:22-bookworm-slim AS app-build
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY backend/tsconfig.json backend/tsconfig.build.json ./
COPY backend/src src
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim AS app
ENV NODE_ENV=production
WORKDIR /app
# Workers start every scanner in a container of its own, so they need the docker command. The API is not given access to Docker.
COPY --from=docker:28-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=app-build /app/package.json ./
COPY --from=app-build /app/node_modules node_modules
COPY --from=app-build /app/dist dist
USER node
EXPOSE 4000
CMD ["node", "dist/server.js"]

FROM node:22-bookworm-slim AS web-build
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.ts tsconfig*.json tailwind.config.js postcss.config.js ./
COPY public public
COPY src src
RUN npm run build

FROM caddy:2-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=web-build /web/dist /srv
