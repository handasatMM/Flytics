"""Ported from src/flightdebrief/lib/componentsStatus.ts."""

from __future__ import annotations

from app.lib.fd_types import FlightDebriefDataset

_TRUTHY = {"true", "1", "yes"}


def _any_fault(flags: list[str]) -> bool:
    return any((f or "").strip().lower() in _TRUTHY for f in flags)


def compute_component_statuses(flight: FlightDebriefDataset) -> list[dict[str, object]]:
    """A component is reported "not ok" for the whole flight if it faults at
    any point. Order is 3, 2, 1, then 4 — matches the UI's RTL grid layout,
    not numeric component order."""
    raw = flight.raw
    return [
        {"label": "רכיב 3", "ok": not _any_fault(raw.component3Fault)},
        {"label": "רכיב 2", "ok": not _any_fault(raw.component2Fault)},
        {"label": "רכיב 1", "ok": not _any_fault(raw.component1Fault)},
        {"label": "רכיב 4", "ok": not _any_fault(raw.component4Fault)},
    ]
