"""POST /mlapi/supernova/insights. Same model and body shape as the satcom
route (app/lib/insights_request.py), fed with supernova's terminal-telemetry
columns: altitude, speeds, course, GNSS quality, time of day, and so on."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body

from app.lib.insights_request import handle_insights_body

router = APIRouter()


@router.post("/mlapi/supernova/insights")
async def supernova_insights(body: dict[str, Any] = Body(...)) -> dict[str, object]:
    return handle_insights_body(body)
