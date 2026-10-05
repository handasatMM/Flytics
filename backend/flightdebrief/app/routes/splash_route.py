"""
Two small operator switches, both read by the app shell rather than by any one
module, and both saved server-side so the choice holds for everyone.

  GET  /api/flightdebrief/splash         whether the startup animation plays
  PUT  /api/flightdebrief/splash         save that choice
  GET  /api/flightdebrief/support-link   where the landing page's support link goes
  PUT  /api/flightdebrief/support-link   save that address
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body, Depends

from app.lib.http_error import HttpError
from app.lib.auth import Identity, require_owner
from app.lib.splash_store import load_splash_enabled, save_splash_enabled
from app.lib.support_link_store import is_allowed, load_support_link, save_support_link

router = APIRouter()


@router.get("/api/flightdebrief/splash")
async def get_splash() -> dict[str, object]:
    return {"enabled": load_splash_enabled()}


@router.put("/api/flightdebrief/splash")
async def put_splash(body: dict[str, Any] = Body(...), _owner: Identity = Depends(require_owner)) -> dict[str, object]:
    enabled = body.get("enabled")
    if not isinstance(enabled, bool):
        raise HttpError(400, "INVALID_BODY", '"enabled" must be true or false.')
    return {"enabled": save_splash_enabled(enabled)}


@router.get("/api/flightdebrief/support-link")
async def get_support_link() -> dict[str, object]:
    return {"url": load_support_link()}


@router.put("/api/flightdebrief/support-link")
async def put_support_link(body: dict[str, Any] = Body(...), _owner: Identity = Depends(require_owner)) -> dict[str, object]:
    url = body.get("url")
    if not isinstance(url, str):
        raise HttpError(400, "INVALID_BODY", '"url" must be a string.')
    text = url.strip()
    # Clearing it is always allowed — that is how an operator removes the link.
    if text and not is_allowed(text):
        raise HttpError(
            400, "INVALID_SUPPORT_LINK",
            "הקישור חייב להתחיל ב-http://‏, https://‏ או mailto:",
        )
    return {"url": save_support_link(text)}
