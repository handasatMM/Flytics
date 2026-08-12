"""POST /api/flightdebrief/report-pdf — builds a printable black-and-white PDF
report for a single flight. The frontend already has the flight's full data
(from an import or demo response) and captures the map/charts as images
client-side (it has the renderer; the backend doesn't) — this route just
receives both and composes the final PDF document."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body
from fastapi.responses import Response

from app.lib.http_error import HttpError
from app.lib.pdf_report import build_report_pdf

router = APIRouter()


@router.post("/api/flightdebrief/report-pdf")
async def report_pdf(body: dict[str, Any] = Body(...)) -> Response:
    flight = body.get("flight")
    if not isinstance(flight, dict):
        raise HttpError(400, "INVALID_BODY", 'Expected a "flight" object in the request body.')
    images = body.get("images") or {}
    if not isinstance(images, dict):
        raise HttpError(400, "INVALID_BODY", '"images" must be an object of base64 data-URI strings.')

    # Rebuilt dashboard cards (KPIs and tables as values, graphs as images).
    # Optional: a report for a flight whose dashboard is empty simply omits
    # the section rather than failing.
    dashboard = body.get("dashboard") or []
    if not isinstance(dashboard, list):
        raise HttpError(400, "INVALID_BODY", '"dashboard" must be a list of card objects.')

    pdf_bytes = build_report_pdf(flight, images, dashboard)

    tail = (flight.get("meta") or {}).get("tailNumber", "flight")
    date = (flight.get("meta") or {}).get("date", "")
    safe_name = "".join(c for c in f"flight-debrief-{tail}-{date}" if c.isalnum() or c in ("-", "_")) or "flight-debrief"

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}.pdf"'},
    )
