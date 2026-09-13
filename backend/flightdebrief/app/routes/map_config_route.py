"""
Extra background maps, sourced from a WMS server (e.g. a MapProxy instance)
and configured entirely through the pod's environment — see
deploy/openshift/app.yaml. There is deliberately no admin-screen equivalent
and no on-disk store: unlike the database connection, this has no secret in
it, so there is nothing that needs to survive a restart beyond the env var
itself, and the pod re-reads it on every request anyway.

  GET /api/flightdebrief/map-config   what the browser needs to add the configured layers, if any

Open with no auth, same reasoning as every other config-ish GET in this app:
every visitor's browser has to read it before it can add a layer, and it
carries nothing private — a WMS URL is visible in every tile request the
browser then makes anyway.

Deliberately under /api/flightdebrief/ rather than a bare /api/map-config:
some deployments override this image's own nginx.conf with an external
ConfigMap that only proxies the /api/flightdebrief/ prefix to the backend
(the other routes this app has always had). A route outside that prefix
falls through to the SPA's own catch-all and gets index.html back instead
of JSON — silently, since that's a 200 response, not an error — which is
exactly what happened before this route was moved here.
"""

from __future__ import annotations

import json
import os

from fastapi import APIRouter

router = APIRouter()

MAP_LAYERS_ENV = "FLYTICS_WMS_LAYERS_JSON"

_VALID_ROLES = {"base", "overlay"}


def _parse_layers(raw: str) -> list[dict[str, str]]:
    """Turns the env var's JSON text into a validated layer list.

    Never raises: a typo in the env var must not be able to take the whole
    app down, so malformed JSON, a non-list, or a malformed entry just drops
    that entry (or the whole thing) rather than 500ing every page load.
    """
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
    except ValueError:
        return []
    if not isinstance(parsed, list):
        return []

    layers: list[dict[str, str]] = []
    for entry in parsed:
        if not isinstance(entry, dict):
            continue
        name = str(entry.get("name") or "").strip()
        url = str(entry.get("url") or "").strip()
        if not name or not url:
            continue
        role = str(entry.get("role") or "base").strip().lower()
        if role not in _VALID_ROLES:
            role = "base"
        layers.append({"name": name, "url": url, "role": role})
    return layers


@router.get("/api/flightdebrief/map-config")
async def get_map_config() -> dict[str, object]:
    return {"layers": _parse_layers(os.environ.get(MAP_LAYERS_ENV, "").strip())}
