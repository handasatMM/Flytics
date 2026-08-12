"""
Matomo analytics settings.

  GET /api/flightdebrief/analytics-config   what the browser needs to start tracking
  PUT /api/flightdebrief/analytics-config   admin: save the settings

The GET is deliberately open. Every visitor's browser must read it before it can
load the tracker at all, and it carries nothing private — a Matomo base URL and
site id appear in the query string of every tracking request the browser then
makes. The PUT has no auth either, which is the same position every other panel
on that screen is in; see the note in AdminPage.
"""

from __future__ import annotations

from fastapi import APIRouter, Body

from app.lib.analytics_config_store import load_config, parse_payload, save_config

router = APIRouter()


@router.get("/api/flightdebrief/analytics-config")
async def get_analytics_config() -> dict[str, object]:
    return {"config": load_config().to_json()}


@router.put("/api/flightdebrief/analytics-config")
async def put_analytics_config(payload: dict = Body(...)) -> dict[str, object]:
    saved = save_config(parse_payload(payload, load_config()))
    return {"config": saved.to_json()}
