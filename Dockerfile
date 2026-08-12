# Combined image: the React SPA (nginx), the Flight Debrief backend
# (FastAPI/uvicorn), and the ML backend (FastAPI/uvicorn, satcom/supernova
# ML features) all run in the same container, started by
# deploy/entrypoint.sh. The offline map tile server is intentionally NOT in
# this image — it's built separately (tools/Dockerfile.tileserver) and runs
# as its own pod, so a map-tile change or a tileserver restart never touches
# this one, and vice versa. Two images, two pods total.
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
# runtime and forbids binding ports below 1024. Python is layered on top of
# that instead of the other way around, so we inherit its already-correct
# permission setup for nginx's own runtime directories.
FROM nginxinc/nginx-unprivileged:1.27-bookworm
USER root

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# --- Flight Debrief backend (own venv, not a system-wide pip install) ---
COPY backend/flightdebrief/requirements.txt backend/requirements.txt
RUN python3 -m venv /venv \
 && /venv/bin/pip install --no-cache-dir -r backend/requirements.txt
COPY backend/flightdebrief/app backend/app

# --- ML backend (satcom/supernova) — separate venv from flightdebrief's:
# scikit-learn/scipy are heavy and only this service needs them. Kept under
# its own backend/ml/ parent (rather than flattened into backend/app like
# flightdebrief) because both services' code is an "app" package — they'd
# collide if copied to the same backend/app destination ---
COPY backend/ml/requirements.txt backend/ml/requirements.txt
RUN python3 -m venv /ml-venv \
 && /ml-venv/bin/pip install --no-cache-dir -r backend/ml/requirements.txt
COPY backend/ml/app backend/ml/app

# --- frontend static build + nginx config (proxies /api and /mlapi to
# 127.0.0.1 since both backends share this pod's network namespace; /tiles
# proxies to the separate tileserver pod's Service by DNS name instead) ---
COPY --from=frontend-build /app/dist /usr/share/nginx/html
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf

# --- process supervisor: starts all 3, brings the container down (so
# Kubernetes/OpenShift restarts the pod) if any one of them dies ---
# Build stamp, so a running pod can state which image it is. Passed in by the
# packaging script; defaults to "unknown" for a bare `docker build`.
ARG FLYTICS_BUILD=unknown
ENV FLYTICS_BUILD=${FLYTICS_BUILD}

COPY deploy/entrypoint.sh /entrypoint.sh
# The settings directory is CREATED HERE, not left to the app to mkdir at
# runtime. Only `backend/app` is copied in above, so `data/` does not otherwise
# exist in the image, and the first attempt to save any settings had to create
# it inside /app/backend — which the runtime user cannot write to. Every save
# (database connection, column mapping, Matomo) failed with a 500 that read as
# an application fault rather than a permissions one.
#
# Ownership covers BOTH ways this image gets run:
#   - OpenShift assigns an arbitrary UID but always GID 0, so group 0 needs write.
#   - A plain `docker run` uses the image's own USER 101, so 101 needs write.
# Owner 101 + group 0 + rwx for both satisfies each without a writable-by-world
# directory. Mounting a volume over this path replaces it, which is fine: the
# PVC in openshift/app.yaml is the supported way to make settings survive a
# redeploy, and this only has to work when there is no volume.
RUN chmod +x /entrypoint.sh \
 && mkdir -p /app/backend/data \
 && chgrp -R 0 /app /usr/share/nginx/html \
 && chmod -R g=u /app /usr/share/nginx/html \
 && chown 101:0 /app/backend/data \
 && chmod 0775 /app/backend/data

EXPOSE 8080
USER 101
ENTRYPOINT ["/entrypoint.sh"]
