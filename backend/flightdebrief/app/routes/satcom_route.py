"""
The satcom module's platform list.

  GET  /api/flightdebrief/satcom/platforms   ids, display names and data formats
  PUT  /api/flightdebrief/satcom/platforms   owner only — rename / add platforms
  GET  /api/flightdebrief/satcom/mapping?platform=ID   the platform's saved column connection
  PUT  /api/flightdebrief/satcom/mapping?platform=ID   satcom managers only — save it

Lives under /api/flightdebrief/* only because that is the one prefix the
external nginx proxies; the data belongs to satcom.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body, Depends, Query

from app.lib.auth import Identity, require_module, require_owner
from app.lib.http_error import HttpError
from app.lib.satcom_platforms_store import load_platforms, save_platforms, validate_platforms
from app.lib.satcom_mapping_store import load_mapping, save_mapping, valid_platform, validate_mapping

router = APIRouter()


@router.get("/api/flightdebrief/satcom/platforms")
async def get_platforms() -> dict[str, object]:
    return {"platforms": load_platforms()}


@router.put("/api/flightdebrief/satcom/platforms")
async def put_platforms(body: dict[str, Any] = Body(...), _owner: Identity = Depends(require_owner)) -> dict[str, object]:
    cleaned = validate_platforms(body.get("platforms"))
    if isinstance(cleaned, str):
        raise HttpError(400, "INVALID_PLATFORMS", cleaned)
    # Ids are what saved data and grants point at, so an existing platform can
    # be renamed but never removed or re-typed from here.
    current = {p["id"]: p for p in load_platforms()}
    incoming = {p["id"]: p for p in cleaned}
    for pid, p in current.items():
        if pid not in incoming:
            raise HttpError(400, "PLATFORM_REMOVED", f"לא ניתן למחוק את הפלטפורמה {p['name']}.")
        if incoming[pid]["format"] != p["format"]:
            raise HttpError(400, "PLATFORM_FORMAT_CHANGED", f"לא ניתן לשנות את פורמט הנתונים של {p['name']}.")
    return {"platforms": save_platforms(cleaned)}


def _platform_or_400(platform: str) -> str:
    if not valid_platform(platform) or platform not in {p["id"] for p in load_platforms()}:
        raise HttpError(400, "INVALID_PLATFORM", "פלטפורמה לא מוכרת.")
    return platform


@router.get("/api/flightdebrief/satcom/mapping")
async def get_mapping(
    platform: str = Query(...), _who: Identity = Depends(require_module("satcom")),
) -> dict[str, object]:
    return {"mapping": load_mapping(_platform_or_400(platform))}


@router.put("/api/flightdebrief/satcom/mapping")
async def put_mapping(
    platform: str = Query(...), body: dict[str, Any] = Body(...),
    who: Identity = Depends(require_module("satcom")),
) -> dict[str, object]:
    # Only the module's managers (owners included) change the connection that
    # everyone's uploads are read with.
    if not who.access.admin_scopes_of("satcom"):
        raise HttpError(403, "FORBIDDEN", "רק מנהל יכול לערוך את החיבור.")
    cleaned = validate_mapping(body.get("mapping"))
    if isinstance(cleaned, str):
        raise HttpError(400, "INVALID_MAPPING", cleaned)
    return {"mapping": save_mapping(_platform_or_400(platform), cleaned, who.identifier)}
