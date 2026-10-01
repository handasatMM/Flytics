"""
Startup-splash switch — backs the admin page's splash card and is read once by
the app shell on boot.

  GET  /api/flightdebrief/splash   whether the startup animation should play
  PUT  /api/flightdebrief/splash   save the operator's choice
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body

from app.lib.http_error import HttpError
from app.lib.splash_store import load_splash_enabled, save_splash_enabled

router = APIRouter()


@router.get("/api/flightdebrief/splash")
async def get_splash() -> dict[str, object]:
    return {"enabled": load_splash_enabled()}


@router.put("/api/flightdebrief/splash")
async def put_splash(body: dict[str, Any] = Body(...)) -> dict[str, object]:
    enabled = body.get("enabled")
    if not isinstance(enabled, bool):
        raise HttpError(400, "INVALID_BODY", '"enabled" must be true or false.')
    return {"enabled": save_splash_enabled(enabled)}
