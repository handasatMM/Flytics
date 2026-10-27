"""
The satcom module's platform list.

  GET  /api/flightdebrief/satcom/platforms   ids, display names and data formats
  PUT  /api/flightdebrief/satcom/platforms   owner only — rename / add platforms

Lives under /api/flightdebrief/* only because that is the one prefix the
external nginx proxies; the data belongs to satcom.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body, Depends

from app.lib.auth import Identity, require_owner
from app.lib.http_error import HttpError
from app.lib.satcom_platforms_store import load_platforms, save_platforms, validate_platforms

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
