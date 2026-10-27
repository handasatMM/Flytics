"""
Runs every stat function a flight's tabs need and flattens each typed array
into a plain JSON-safe list, ported from src/flightdebrief/lib/buildFlightBundle.ts.

Used by both the import and demo routes so every flight (real or seeded)
produces an identically-shaped bundle.
"""

from __future__ import annotations

import dataclasses
import math

import numpy as np

from app.lib.battery_stats import compute_battery_stats
from app.lib.column_thresholds_store import load_thresholds
from app.lib.comms_stats import compute_comms_stats
from app.lib.event_log import compute_event_log
from app.lib.fd_types import FlightDebriefDataset, FlightDebriefDatasetMeta, FlightDebriefRawColumns
from app.lib.flight_mode_segments import compute_flight_mode_segments
from app.lib.flight_phases import compute_flight_phase_segments
from app.lib.fuel_engine_stats import compute_fuel_consumption_series, compute_fuel_engine_stats, fuel_liters
from app.lib.overview_stats import compute_overview_stats
from app.lib.platform_ids import DEFAULT_PLATFORM
from app.lib.range_exceedance import compute_range_exceedance_events
from app.lib.raw_columns_assembly import primary_altitude
from app.lib.stats_utils import has_any_finite, is_truthy_flag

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
        "sourceTotalRowCount": meta.sourceTotalRowCount,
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
    """Every altitude source with real data, GPS first — GPS is the app-wide
    authoritative height indicator (see primary_altitude in
    raw_columns_assembly.py), so it's always offered first/as the chart's
    default when present. Barometric is offered independently alongside it
    (not only as a fallback when GPS is missing), since both can be genuinely
    useful to compare on the chart."""
    sources: list[dict[str, object]] = []
    if has_any_finite(raw.altitudeGps):
        sources.append({"id": "gps", "label": "גובה GPS", "values": raw.altitudeGps.tolist()})
    if has_any_finite(raw.altitude):
        sources.append({"id": "altitude", "label": "גובה ברומטרי", "values": raw.altitude.tolist()})
    return sources


# Every boolean-dataType role (link-loss flags, WOW, gps-ready, etc.) is
# declared with storage:"string" in fd_roles.py — so it ALWAYS arrives here as
# a plain string list, never an ndarray, regardless of whether its actual
# values are boolean-like tokens ("0"/"1"/"true"/...). _column_entry used to
# key numeric-vs-string purely off the Python container type, which meant
# every such column showed up in the personal dashboard's column picker as
# "not numeric" and couldn't be charted — even though a user very reasonably
# wants to plot a comm-loss flag as a 0/1 step line over time. Only converts
# when EVERY non-blank value is recognizably boolean-like; a genuinely
# free-text column (tail number, software version, warnings) is left alone.
_BOOLEAN_LIKE_TOKENS = {"true", "false", "1", "1.0", "0", "0.0", "yes", "no", "y", "n", "t", "f", "on", "off"}


def _column_entry(label: str, value: object) -> dict[str, object]:
    if isinstance(value, np.ndarray):
        return {"kind": "numeric", "label": label, "values": value.tolist()}
    values = list(value)
    non_blank = [v for v in values if isinstance(v, str) and v.strip() != ""]
    if non_blank and all(v.strip().lower() in _BOOLEAN_LIKE_TOKENS for v in non_blank):
        numeric = [math.nan if not isinstance(v, str) or v.strip() == "" else (1.0 if is_truthy_flag(v) else 0.0) for v in values]
        return {"kind": "numeric", "label": label, "values": numeric}
    return {"kind": "string", "label": label, "values": values}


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

    # Admin-configured min/max limits (see the "מיפוי עמודות" tab) - computed
    # once here and exposed three ways: merged into the event log (so an
    # exceedance is a clickable, map-locatable event like any other), as
    # exceedanceCount (a plain number, for anything that just needs a
    # count), and as its own "exceedances" list — the חריגות בגיחה card
    # renders THIS one verbatim as its whole content, since eventLog also
    # carries other event types it can't be reliably filtered back out of.
    exceedance_events = compute_range_exceedance_events(
        flight, load_thresholds(meta.platformType or DEFAULT_PLATFORM).thresholds_by_role,
    )
    event_log = compute_event_log(flight) + exceedance_events
    event_log.sort(key=lambda r: r["timeSec"])

    overview = compute_overview_stats(flight)
    overview["exceedanceCount"] = len(exceedance_events)

    return {
        "id": flight.id,
        "label": flight.label,
        "meta": _meta_to_dict(meta),
        "raw": raw_series,
        "stats": {
            "overview": overview,
            "flightPhases": compute_flight_phase_segments(primary_altitude(raw), raw.timeSec),
            "flightModeSegments": compute_flight_mode_segments(raw.flightMode, raw.timeSec),
            "eventLog": event_log,
            "exceedances": exceedance_events,
            "comms": compute_comms_stats(flight),
            "battery": compute_battery_stats(flight) if battery_available else None,
            "fuelEngine": compute_fuel_engine_stats(flight),
            "fuelConsumptionSeries": compute_fuel_consumption_series(flight),
        },
    }
