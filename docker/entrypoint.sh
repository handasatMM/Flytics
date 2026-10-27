#!/bin/bash
# Minimal process supervisor for the combined image: starts both backends and
# nginx, then waits for whichever one exits first. If any of the three dies,
# this exits non-zero too — which brings the whole container down so
# Kubernetes/OpenShift restarts the pod, rather than silently running in a
# half-broken state with e.g. a backend dead but nginx still up. The tile
# server is NOT started here — it's a separate image/pod entirely.
set -e

# nginx needs an explicit `resolver` to resolve an upstream given as a variable
# (see the /tiles/ block in nginx.conf), and unlike most clients it does not
# read /etc/resolv.conf itself. Generating the directive here keeps the image
# portable across clusters, whose DNS service IP differs. Falls back to a
# public resolver only so the file is always valid — in a closed network the
# nameserver from resolv.conf is what will actually be used.
NAMESERVERS="$(awk '/^nameserver/ { printf "%s ", $2 }' /etc/resolv.conf 2>/dev/null)"
if [ -z "$NAMESERVERS" ]; then NAMESERVERS="127.0.0.11"; fi

# The tileserver must be named in FULL, because nginx's resolver does not apply
# the `search` list from /etc/resolv.conf the way glibc does. A bare
# `flytics-tileserver` resolves for everything else in this pod and fails
# inside nginx, which then answers 502 on every tile while the tileserver is
# healthy — a failure that looks like a broken tileserver and is not one.
#
# The namespace comes from the pod's own service-account token, so this stays
# correct in any project without being configured. Outside Kubernetes (a plain
# `docker run`) that file is absent and the bare name is kept, which is what a
# container-network alias needs.
TILE_HOST="${TILESERVER_HOST:-flytics-tileserver}"
NS_FILE=/var/run/secrets/kubernetes.io/serviceaccount/namespace
if [ -z "${TILESERVER_HOST:-}" ] && [ -r "$NS_FILE" ]; then
  POD_NS="$(cat "$NS_FILE" 2>/dev/null)"
  if [ -n "$POD_NS" ]; then
    TILE_HOST="flytics-tileserver.${POD_NS}.svc.cluster.local"
  fi
fi

# Still written, even though this image's own nginx.conf no longer includes it.
#
# A cluster may have an older nginx.conf mounted over the image's copy via a
# ConfigMap — that is the supported way to correct the config on site without a
# rebuild, and it is exactly how the tileserver DNS bug was fixed in production
# before this image existed. Such a config includes `resolver.conf` by name, and
# `include` of a missing file is a fatal nginx config error, so dropping this
# would turn "deploy the new image" into a crash-looping pod for anyone who had
# applied that fix. It costs one file to stay compatible with both.
echo "resolver ${NAMESERVERS} valid=10s ipv6=off;" > /etc/nginx/conf.d/resolver.conf

# `.inc`, not `.conf`: nginx.conf includes conf.d/*.conf at HTTP level, and
# `set` is only valid inside a server/location block.
cat > /etc/nginx/conf.d/tileserver-upstream.inc <<EOF
resolver ${NAMESERVERS} valid=10s ipv6=off;
set \$tileserver_host "${TILE_HOST}";
EOF
echo "entrypoint.sh: nginx resolver -> ${NAMESERVERS}, tileserver -> ${TILE_HOST}"

cd /app/backend
/venv/bin/python -m uvicorn app.server:app --host 127.0.0.1 --port 8787 &
BACKEND_PID=$!

cd /app/backend/ml
/ml-venv/bin/python -m uvicorn app.server:app --host 127.0.0.1 --port 8789 &
ML_BACKEND_PID=$!

nginx -g "daemon off;" &
NGINX_PID=$!

trap 'kill $BACKEND_PID $ML_BACKEND_PID $NGINX_PID 2>/dev/null || true' EXIT

wait -n $BACKEND_PID $ML_BACKEND_PID $NGINX_PID
EXIT_CODE=$?
echo "entrypoint.sh: one of backend/ml-backend/nginx exited (code $EXIT_CODE) - shutting down the pod."
exit $EXIT_CODE
