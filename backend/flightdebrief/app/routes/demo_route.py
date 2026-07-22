"""GET /api/flightdebrief/demo — the deterministically-seeded demo flights the
search screen shows before any CSV has been uploaded. New in the Python
backend: this used to be computed client-side in the browser (demoFlights.ts)."""

from __future__ import annotations

from fastapi import APIRouter

from app.lib.demo_flights import generate_demo_flights

router = APIRouter()


@router.get("/api/flightdebrief/demo")
async def demo_flights() -> dict[str, object]:
    return {"flights": generate_demo_flights()}
