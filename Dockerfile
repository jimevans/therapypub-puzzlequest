# The Quest Offscreen server as a container image: the API and the web app,
# built here, run by Node with only the production packages. It keeps no
# data of its own: the database is MongoDB Atlas, and puzzle media is in a
# bucket (see deploy/ and docs/decisions/0028-docker-deployment.md).
#
#   docker build --build-arg COMMIT=$(git rev-parse HEAD) -t questoffscreen .
#
# Its settings are the PQ_ environment variables (apps/api/.env.example).

# The Node version production runs (.nvmrc), exactly, so a rebuild of the
# same commit makes the same image.
ARG NODE_IMAGE=node:26.14.0-trixie-slim

# --- Build: every package the build needs, then the server and the web app.
FROM ${NODE_IMAGE} AS build
WORKDIR /app
# mongodb-memory-server is only for tests; its install script would
# download a database.
ENV MONGOMS_DISABLE_POSTINSTALL=1
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/api-client/package.json packages/api-client/
COPY e2e/package.json e2e/
# The browser tests' workspace (e2e) is left out, with its browser drivers.
RUN npm ci --include-workspace-root \
  --workspace=@questoffscreen/api \
  --workspace=@questoffscreen/web \
  --workspace=@questoffscreen/api-client
COPY tsconfig.base.json tsconfig.json ./
COPY apps/api apps/api
COPY apps/web apps/web
COPY packages/api-client packages/api-client
RUN npm run build --workspace=@questoffscreen/api --workspace=@questoffscreen/web

# --- Run: the production packages of the server alone, and what it serves.
FROM ${NODE_IMAGE}
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/api-client/package.json packages/api-client/
COPY e2e/package.json e2e/
RUN npm ci --omit=dev --workspace=@questoffscreen/api \
  && npm cache clean --force
COPY --from=build /app/apps/api/dist apps/api/dist
# Static files are served from src/public, as when run from a checkout.
COPY --from=build /app/apps/api/src/public apps/api/src/public
COPY --from=build /app/apps/web/dist apps/web/dist

# The commit the image was built from, which the server logs and backups
# record, and whether it's a release (built from a vX.Y.Z tag) or only
# after one, as from main.
ARG COMMIT=unknown
ARG RELEASE=false
RUN echo "$COMMIT" > DEPLOYED_COMMIT \
  && echo "$RELEASE" > DEPLOYED_RELEASE \
  && mkdir -p storage \
  && chown node:node storage
LABEL org.opencontainers.image.source="https://github.com/jimevans/therapypub-puzzlequest" \
  org.opencontainers.image.description="The Quest Offscreen server" \
  org.opencontainers.image.revision="$COMMIT"

USER node
ENV PQ_PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PQ_PORT}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--enable-source-maps", "apps/api/dist/app.js"]
