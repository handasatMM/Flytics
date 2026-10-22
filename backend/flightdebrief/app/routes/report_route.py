"""POST /api/flightdebrief/report-pdf — builds a printable black-and-white PDF
report for a single flight. The frontend already has the flight's full data
(from an import or demo response) and captures the map/charts as images
client-side (it has the renderer; the backend doesn't) — this route just
receives both and composes the final PDF document."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body, Depends
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool

from app.lib.http_error import HttpError
from app.lib.auth import Identity, require_owner
from app.lib.pdf_map_source_store import load_map_source, save_map_source
from app.lib.pdf_report import build_report_pdf

router = APIRouter()


@router.get("/api/flightdebrief/report-map-source")
async def get_report_map_source() -> dict[str, object]:
    """Which basemap the PDF report should use: "offline", or a configured
    WMS base layer's name (see /api/flightdebrief/map-config)."""
    return {"source": load_map_source()}


@router.put("/api/flightdebrief/report-map-source")
async def put_report_map_source(body: dict[str, Any] = Body(...), _owner: Identity = Depends(require_owner)) -> dict[str, object]:
    source = body.get("source")
    if not isinstance(source, str) or not source.strip():
        raise HttpError(400, "INVALID_BODY", '"source" must be a non-empty string.')
    return {"source": save_map_source(source.strip())}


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

    # Which report sections the operator checked in the chapters dropdown
    # (see pdfExport.ts's ReportChapter). Absent entirely (an older client, or
    # a direct API call) means "everything" — build_report_pdf's own default.
    chapters = body.get("chapters")
    if chapters is not None and not (isinstance(chapters, list) and all(isinstance(c, str) for c in chapters)):
        raise HttpError(400, "INVALID_BODY", '"chapters" must be a list of strings.')

    # Base titles for the altitude/speed/battery charts — a translated column
    # name (see pdfExport.ts's ReportChartTitles) when the admin set one for
    # this flight's own mapping, the fixed Hebrew name otherwise. Absent
    # entirely (an older client, or a direct API call) falls back to
    # build_report_pdf's own fixed captions.
    chart_titles = body.get("chartTitles")
    if chart_titles is not None and not (
        isinstance(chart_titles, dict) and all(isinstance(v, str) for v in chart_titles.values())
    ):
        raise HttpError(400, "INVALID_BODY", '"chartTitles" must be an object of strings.')

    # Fully described chapters (see sahron/lib/report.ts): a platform whose
    # report follows its own tabs sends them laid out as items, and they
    # replace the fixed שובל sections. Absent for every other platform.
    sections = body.get("sections")
    if sections is not None and not (
        isinstance(sections, list) and all(isinstance(sec, dict) and isinstance(sec.get("items"), list) for sec in sections)
    ):
        raise HttpError(400, "INVALID_BODY", '"sections" must be a list of {title, items} objects.')

    # reportlab's page-building is synchronous CPU work — off the event loop
    # for the same reason as the DB/import routes (see db_route.py's module
    # docstring): otherwise it blocks every other request this pod has to
    # answer, health checks included, for as long as it takes to run.
    pdf_bytes = await run_in_threadpool(build_report_pdf, flight, images, dashboard, chapters, chart_titles, sections)

    tail = (flight.get("meta") or {}).get("tailNumber", "flight")
    date = (flight.get("meta") or {}).get("date", "")
    safe_name = "".join(c for c in f"flight-debrief-{tail}-{date}" if c.isalnum() or c in ("-", "_")) or "flight-debrief"

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}.pdf"'},
    )
