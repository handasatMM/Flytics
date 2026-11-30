"""POST /mlapi/satcom/insights. The frontend already owns CSV parsing and
schema-mapping (src/lib/schema). It sends the already-resolved candidate
predictor columns, the selected signal column and, optionally, a flight id
per row, feature groups and circular features. This route returns a ranked,
model-backed explanation of what drives that signal. Body parsing is shared
with the supernova route (app/lib/insights_request.py)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body

from app.lib.insights_request import handle_insights_body

router = APIRouter()


@router.post("/mlapi/satcom/insights")
async def satcom_insights(body: dict[str, Any] = Body(...)) -> dict[str, object]:
    return handle_insights_body(body)
