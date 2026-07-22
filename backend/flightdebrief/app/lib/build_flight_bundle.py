"""
Runs every stat function a flight's tabs need and flattens each typed array
into a plain JSON-safe list, ported from src/flightdebrief/lib/buildFlightBundle.ts.

Used by both the import and demo routes so every flight (real or seeded)
produces an identically-shaped bundle.
"""

from __future__ import annotations

from app.lib.battery_stats import compute_battery_stats
from app.lib.comms_stats import compute_comms_stats
from app.lib.components_status import compute_component_statuses
from app.lib.event_log import compute_event_log
from app.lib.fd_types import FlightDebriefDataset, FlightDebriefDatasetMeta
from app.lib.flight_mode_segments import compute_flight_mode_segments
from app.lib.flight_phases import compute_flight_phase_segments
from app.lib.fuel_engine_stats import compute_fuel_consumption_series, compute_fuel_engine_stats
from app.lib.overview_stats import compute_overview_stats
from app.lib.stats_utils import has_any_finite


def _meta_to_dict(meta: FlightDebriefDatasetMeta) -> dict[str, object]:
    d: dict[str, object] = {
        "fileName": meta.fileName,
        "rowCount": meta.rowCount,
        "durationSec": meta.durationSec,
        "loadedAt": meta.loadedAt,
        "bbox": meta.bbox,
        "tailNumber": meta.tailNumber,
        "sortieId": meta.sortieId,
        "platformType": meta.platformType,
        "date": meta.date,
    }
    # Only present when the flight came from a real CSV import — omitted (not
    # `null`) for demo flights, matching the JS source where `mapping` is
    # simply never set on the meta object literal.
    if meta.mapping is not None:
        d["mapping"] = meta.mapping
    return d


def _role_mapped(meta: FlightDebriefDatasetMeta, role_id: str) -> bool:
    """Whether a given optional role was actually present in the source file.
    Demo flights have no `meta.mapping` at all (they're synthesized in-memory,
    not parsed from a CSV) and always have every field, so they're always
    considered "mapped"."""
    if meta.mapping is None:
        return True
    return role_id in meta.mapping.get("roleByColumn", {}).values()


def _altitude_series(raw) -> list[dict[str, object]]:
    sources: list[dict[str, object]] = []
    if has_any_finite(raw.altitudeGps):
        sources.append({"id": "gps", "label": "גובה GPS", "values": raw.altitudeGps.tolist()})
    if has_any_finite(raw.altitudeReported):
        sources.append({"id": "reported", "label": "גובה מדווח", "values": raw.altitudeReported.tolist()})
    if not sources:
        # Legacy/demo schema: a single generic altitude column. Also the
        # extensibility point for a future barometer source — just append
        # another `has_any_finite(raw.altitudeBaro)` branch above this.
        sources.append({"id": "altitude", "label": "גובה", "values": raw.altitude.tolist()})
    return sources


def build_flight_bundle(flight: FlightDebriefDataset) -> dict[str, object]:
    raw = flight.raw
    meta = flight.meta

    raw_series = {
        "timeSec": raw.timeSec.tolist(),
        "lat": raw.lat.tolist(),
        "lon": raw.lon.tolist(),
        "altitude": raw.altitude.tolist(),
        "altitudeSeries": _altitude_series(raw),
        "speedKmh": raw.speedKmh.tolist(),
        "batteryVoltage": raw.batteryVoltage.tolist(),
        "engineTempC": raw.engineTempC.tolist(),
        "channel1Quality": raw.channel1Quality.tolist(),
        "channel2Quality": raw.channel2Quality.tolist(),
        "channel3Quality": raw.channel3Quality.tolist(),
    }

    battery_available = _role_mapped(meta, "batteryVoltage")
    components_available = any(
        _role_mapped(meta, role) for role in ("component1Fault", "component2Fault", "component3Fault", "component4Fault")
    )

    return {
        "id": flight.id,
        "label": flight.label,
        "meta": _meta_to_dict(meta),
        "raw": raw_series,
        "stats": {
            "overview": compute_overview_stats(flight),
            "flightPhases": compute_flight_phase_segments(raw.altitude, raw.timeSec),
            "flightModeSegments": compute_flight_mode_segments(raw.flightMode, raw.timeSec),
            "eventLog": compute_event_log(flight),
            "comms": compute_comms_stats(flight),
            "components": compute_component_statuses(flight) if components_available else [],
            "battery": compute_battery_stats(flight) if battery_available else None,
            "fuelEngine": compute_fuel_engine_stats(flight),
            "fuelConsumptionSeries": compute_fuel_consumption_series(flight),
        },
    }
