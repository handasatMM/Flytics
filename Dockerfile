# One combined image: the React SPA (nginx), the Flight Debrief backend
# (FastAPI/uvicorn), and the offline map tile server (node) all run in the
# same container, started by deploy/entrypoint.sh.
#
# Build from the repo root:
#   docker build -t flytics-app:latest .

# ---- build the static SPA ----
FROM node:24-alpine AS frontend-build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.node.json vite.config.ts index.html ./
COPY src ./src
COPY public ./public
RUN npm run build

# ---- combined runtime ----
# Based on nginx-unprivileged (Debian/bookworm variant, not alpine) so nginx
# already listens on 8080 as a non-root user out of the box — required under
# OpenShift's restricted SCC, which assigns containers a random UID at
# runtime and forbids binding ports below 1024. Python and Node are layered
# on top of that instead of the other way around, so we inherit its
# already-correct permission setup for nginx's own runtime directories.
FROM nginxinc/nginx-unprivileged:1.27-bookworm
USER root

RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates gnupg python3 python3-venv \
 && curl -fsSL https://deb.nodesource.com/setup_24.x | bash - \
 && apt-get install -y --no-install-recommends nodejs \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# --- Python backend (own venv, not a system-wide pip install) ---
COPY backend/flightdebrief/requirements.txt backend/requirements.txt
RUN python3 -m venv /venv \
 && /venv/bin/pip install --no-cache-dir -r backend/requirements.txt
COPY backend/flightdebrief/app backend/app

# --- Node tile server — tile-server.mjs resolves tiles.mbtiles relative to
# its own location (parent-of-tools/tools/tiles.mbtiles), so this layout has
# to match, same as in the previous standalone tileserver image ---
COPY tools/tile-server.mjs tools/tile-server.mjs
COPY tools/tiles.mbtiles tools/tiles.mbtiles

# --- frontend static build + nginx config (proxies to 127.0.0.1 now that
# everything shares one pod's network namespace) ---
COPY --from=frontend-build /app/dist /usr/share/nginx/html
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf

# --- process supervisor: starts all 3, brings the container down (so
# Kubernetes/OpenShift restarts the whole pod) if any one of them dies ---
COPY deploy/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh \
 && chgrp -R 0 /app /usr/share/nginx/html \
 && chmod -R g=u /app /usr/share/nginx/html

EXPOSE 8080
USER 101
ENTRYPOINT ["/entrypoint.sh"]
