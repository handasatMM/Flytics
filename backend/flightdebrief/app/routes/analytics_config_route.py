"""
Matomo usage tracking, configured entirely through the pod's environment —
see deploy/openshift/app.yaml — the same runtime-env-var pattern as the
database connection and the WMS map. No admin-screen equivalent and no
on-disk store: there's no secret in a tracker URL/site ID, so there's
nothing here that needs to survive a restart beyond the env var itself.

  GET /api/flightdebrief/analytics-config   what the browser needs to start tracking, if configured

Open with no auth: every visitor's browser has to read this before it can
load the tracker at all, and it carries nothing private — a Matomo base URL
and site ID appear in the query string of every tracking request the
browser then makes anyway.

Deliberately under /api/flightdebrief/ rather than a bare /api/analytics-config
— see the matching note in map_config_route.py. Some deployments' nginx only
proxies that prefix to the backend; a route outside it silently gets the
SPA's index.html back instead of JSON.
"""

from __future__ import annotations

import os
import re

from fastapi import APIRouter

router = APIRouter()


def _normalize_base_url(raw: str) -> str:
    """Accepts a bare host or a full URL, with or without a trailing slash,
    and always returns one ending in `/` — the tracker appends `matomo.js`
    and `matomo.php` directly, so a missing slash would silently produce
    `...ctsmatomo.js` and a tracker that 404s with no obvious cause."""
    s = raw.strip()
    if not s:
        return ""
    if not re.match(r"^https?://", s, re.IGNORECASE):
        s = "https://" + s.lstrip("/")
    return s if s.endswith("/") else s + "/"


@router.get("/api/flightdebrief/analytics-config")
async def get_analytics_config() -> dict[str, object]:
    url = _normalize_base_url(os.environ.get("FLYTICS_MATOMO_URL", ""))
    site_id = os.environ.get("FLYTICS_MATOMO_SITE_ID", "").strip()
    return {
        "matomoUrl": url or None,
        "siteId": site_id or None,
        "active": bool(url and site_id),
    }
