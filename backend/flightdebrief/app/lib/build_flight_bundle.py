"""
Runs every stat function a flight's tabs need and flattens each typed array
into a plain JSON-safe list, ported from src/flightdebrief/lib/buildFlightBundle.ts.

Used by both the import and demo routes so every flight (real or seeded)
produces an identically-shaped bundle.
"""

from __future__ import annotations

import dataclasses

import numpy as np

from app.lib.battery_stats import compute_battery_stats
from app.lib.comms_stats import compute_comms_stats
from app.lib.components_status import compute_component_statuses
from app.lib.event_log import compute_event_log
from app.lib.fd_types import FlightDebriefDataset, FlightDebriefDatasetMeta, FlightDebriefRawColumns
from app.lib.flight_mode_segments import compute_flight_mode_segments
from app.lib.flight_phases import compute_flight_phase_segments
from app.lib.fuel_engine_stats import compute_fuel_consumption_series, compute_fuel_engine_stats, fuel_liters
from app.lib.overview_stats import compute_overview_stats
from app.lib.raw_columns_assembly import primary_altitude
from app.lib.stats_utils import has_any_finite

# Every FlightDebriefRawColumns field except `extras` itself — used to re-key
# already-parsed role values back onto their original CSV column name (or, for
# demo flights with no mapping, to expose them keyed by role name directly).
_RAW_FIELD_NAMES = {f.name for f in dataclasses.fields(FlightDebriefRawColumns) if f.name != "extras"}

# Roles that are consumed into `timeSec` rather than kept as a field of their own.
_TEMPORAL_ROLE_IDS = {"date", "time", "timestamp"}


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


def _column_entry(label: str, value: object) -> dict[str, object]:
    if isinstance(value, np.ndarray):
        return {"kind": "numeric", "label": label, "values": value.tolist()}
    return {"kind": "string", "label": label, "values": list(value)}


def _columns_by_name(flight: FlightDebriefDataset) -> dict[str, dict[str, object]]:
    """Every raw CSV column, keyed by its literal original header — the data
    source for the personal-dashboard tab, which binds cards directly to raw
    columns rather than the app's internal roles."""
    raw = flight.raw
    meta = flight.meta
    role_by_column: dict[str, str] = meta.mapping.get("roleByColumn", {}) if meta.mapping else {}

    out: dict[str, dict[str, object]] = {}
    if role_by_column:
        # Real CSV import: re-key each already-parsed role field back to its
        # ORIGINAL CSV column name.
        for original_col, role_id in role_by_column.items():
            if role_id in _TEMPORAL_ROLE_IDS:
                # `date`/`time`/`timestamp` have no field of their own on
                # FlightDebriefRawColumns — they were consumed to build
                # `timeSec`. They used to be skipped entirely, which left the
                # dashboard unable to plot against the file's own time column;
                # exposing timeSec under the original header closes that hole
                # so the tab really does see every raw column.
                out[original_col] = _column_entry(role_id, raw.timeSec)
                continue
            if role_id not in _RAW_FIELD_NAMES:
                continue
            out[original_col] = _column_entry(role_id, getattr(raw, role_id))
    else:
        # Demo flights: no CSV, no mapping — still expose every raw field so
        # the dashboard works against demo data too, keyed by field name.
        for role_id in _RAW_FIELD_NAMES:
            out[role_id] = _column_entry(role_id, getattr(raw, role_id))

    for original_col, extra in raw.extras.items():
        values = extra.values.tolist() if isinstance(extra.values, np.ndarray) else list(extra.values)
        out[original_col] = {"kind": extra.kind, "label": extra.label, "values": values}

    return out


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
        # Fuel remaining in liters, normalized from whichever form the source
        # file used — the series behind the Flight Info fuel tiles' graph.
        "fuelLiters": fuel_liters(raw).tolist(),
        "batteryVoltage": raw.batteryVoltage.tolist(),
        "engineTempC": raw.engineTempC.tolist(),
        "channel1Quality": raw.channel1Quality.tolist(),
        "channel2Quality": raw.channel2Quality.tolist(),
        "channel3Quality": raw.channel3Quality.tolist(),
        "columnsByName": _columns_by_name(flight),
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
            "flightPhases": compute_flight_phase_segments(primary_altitude(raw), raw.timeSec),
            "flightModeSegments": compute_flight_mode_segments(raw.flightMode, raw.timeSec),
            "eventLog": compute_event_log(flight),
            "comms": compute_comms_stats(flight),
            "components": compute_component_statuses(flight) if components_available else [],
            "battery": compute_battery_stats(flight) if battery_available else None,
            "fuelEngine": compute_fuel_engine_stats(flight),
            "fuelConsumptionSeries": compute_fuel_consumption_series(flight),
        },
    }
