"""
Ground-tower list endpoints — backs the admin page's towers card and the
groundcom module's map/3D tower rendering.

  GET  /api/flightdebrief/towers   the saved tower list, if any
  PUT  /api/flightdebrief/towers   save the whole list (validated, unique numbers)
"""

from __future__ import annotations

from fastapi import APIRouter, Body, Depends

from app.lib.towers_store import load_towers, parse_towers_payload, save_towers
from app.lib.auth import Identity, require_owner

router = APIRouter()


@router.get("/api/flightdebrief/towers")
async def get_towers() -> dict[str, object]:
    return {"towers": load_towers().to_json()}


@router.put("/api/flightdebrief/towers")
async def put_towers(payload: dict = Body(...), _owner: Identity = Depends(require_owner)) -> dict[str, object]:
    saved = save_towers(parse_towers_payload(payload))
    return {"towers": saved.to_json()}
