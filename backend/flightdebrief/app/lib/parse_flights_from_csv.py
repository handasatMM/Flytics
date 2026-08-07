"""
One-pass CSV buffer -> FlightDebriefDataset[], ported from
backend/flightdebrief/src/lib/parseFlightsFromCsv.ts (the original TS backend).
Mirrors the browser CSV worker + importer.ts pipeline, minus the interactive
mapping-confirmation step: required-role proposals are accepted automatically,
and the request fails outright if any required role can't be confidently matched.
"""

from __future__ import annotations

import math
import re
import time
import uuid
from dataclasses import dataclass

import numpy as np

from app.lib.csv_encoding import decode_csv_to_string
from app.lib.csv_parse_dsv import parse_dsv_to_columns
from app.lib.csv_parse_number import parse_numeric_cell
from app.lib.fd_roles import FLIGHTDEBRIEF_ROLES
from app.lib.fd_types import FlightDebriefDataset, FlightDebriefDatasetMeta
from app.lib.fuel_engine_stats import fuel_tank_capacity_l
from app.lib.geo_distance import compute_bbox
from app.lib.geo_time import parse_ts_to_seconds, sanitize_monotonic_time_sec
from app.lib.http_error import HttpError
from app.lib.raw_columns_assembly import (
    CORE_ROLE_STORAGE,
    assemble_raw_columns,
    epoch_sec_to_iso_date,
    most_common,
    normalize_platform_type,
    split_by_tail_number,
)
from app.lib.schema_automap import missing_required, propose_mapping
from app.lib.schema_mapping import ConfirmedMapping, ExtraMapping, validate_mapping
from app.lib.schema_profile import profile_dataset
from app.lib.stats_utils import has_any_finite

_SAMPLE_ROWS = 500
_LINE_SPLIT_RE = re.compile(r"\r\n|\r|\n")
_EXT_RE = re.compile(r"\.[^.]+$")


@dataclass
class ParseFlightsResult:
    flights: list[FlightDebriefDataset]
    encodingUsed: str


def _first_content_line(s: str) -> str:
    for line in _LINE_SPLIT_RE.split(s):
        if line.strip() != "":
            return line
    return ""


def _pick_delimiter(line: str) -> str:
    """Pick field delimiter from the first non-empty line (comma, semicolon, or
    tab) — same heuristic as the browser CSV worker."""
    comma = line.count(",")
    semi = line.count(";")
    tab = line.count("\t")
    if tab >= comma and tab >= semi and tab > 0:
        return "\t"
    if semi > comma:
        return ";"
    return ","


def _parse_number_safe(v: object) -> float:
    if isinstance(v, (int, float)):
        return float(v) if math.isfinite(v) else math.nan
    if not isinstance(v, str):
        return math.nan
    return parse_numeric_cell(v)


def parse_flights_from_csv(
    data: bytes,
    file_name: str,
    encoding: str,
    platform_type_override: str | None = None,
) -> ParseFlightsResult:
    text, used_encoding = decode_csv_to_string(data, encoding)

    delim = _pick_delimiter(_first_content_line(text))
    table = parse_dsv_to_columns(text, delim)
    headers = table.columns

    if len(headers) == 0:
        raise HttpError(400, "NO_HEADERS", "No headers found — is this a CSV file?")
    if table.row_count == 0:
        raise HttpError(400, "EMPTY_FILE", "No data rows found in the file (file may be header-only).")

    sample_columns = {col: values[:_SAMPLE_ROWS] for col, values in table.data.items()}
    profiles = profile_dataset(sample_columns, headers)
    proposals = propose_mapping(profiles, FLIGHTDEBRIEF_ROLES)

    missing = missing_required(proposals, FLIGHTDEBRIEF_ROLES)
    if missing:
        raise HttpError(
            400,
            "MISSING_REQUIRED_ROLES",
            f"Could not confidently match required columns: {', '.join(r.label for r in missing)}",
            {"missingRoles": [{"id": r.id, "label": r.label} for r in missing]},
        )

    # `date`+`time` and `timestamp` are each individually optional (so either
    # schema works), but at least one complete temporal source is required.
    mapped_role_ids = {p.role_id for p in proposals if p.role_id}
    has_timestamp = "timestamp" in mapped_role_ids
    has_date_and_time = "date" in mapped_role_ids and "time" in mapped_role_ids
    if not has_timestamp and not has_date_and_time:
        raise HttpError(
            400,
            "MISSING_REQUIRED_ROLES",
            "Could not confidently match a Timestamp column, or both Date and Time columns.",
            {"missingRoles": [{"id": "timestamp", "label": "Timestamp (or Date + Time)"}]},
        )

    # Auto-accept the proposal as-is (no human confirmation step server-side):
    # mapped columns become roles, everything else falls through to extras.
    role_by_column: dict[str, str] = {}
    extras_mapping: list[ExtraMapping] = []
    profiles_by_name = {p.name: p for p in profiles}
    for p in proposals:
        if p.role_id:
            role_by_column[p.column] = p.role_id
            continue
        profile = profiles_by_name.get(p.column)
        storage = "Float64" if profile and profile.inferred_type in ("numeric", "angle_deg") else "string"
        extras_mapping.append(ExtraMapping(column=p.column, storage=storage, label=p.column))

    mapping = ConfirmedMapping(role_by_column=role_by_column, extras=extras_mapping)
    validation = validate_mapping(mapping, FLIGHTDEBRIEF_ROLES)
    if not validation.ok:
        raise HttpError(400, "INVALID_MAPPING", " ".join(validation.errors))

    core_by_role: dict[str, str | None] = {role_id: None for role_id in CORE_ROLE_STORAGE}
    for col, rid in role_by_column.items():
        if rid in core_by_role:
            core_by_role[rid] = col

    # Unmapped ("extra") columns feed `raw.extras`, which build_flight_bundle.py
    # re-exposes to the frontend keyed by original column name (personal
    # dashboard cards bind to raw CSV columns directly, not app roles) — so
    # each one's values are captured here, using the storage type already
    # decided above in extras_mapping, before the source string column is
    # freed (still freed immediately after capture, same as before).
    extras_by_column = {e.column: e for e in extras_mapping}
    extras_data: dict[str, dict[str, object]] = {}
    mapped_columns = set(role_by_column)
    for col in list(table.data):
        if col in mapped_columns:
            continue
        values = table.data[col]
        ex = extras_by_column[col]
        if ex.storage == "Float64":
            extras_data[col] = {
                "kind": "numeric",
                "label": ex.label or col,
                "values": np.array([_parse_number_safe(v) for v in values], dtype=np.float64),
            }
        else:
            extras_data[col] = {
                "kind": "string",
                "label": ex.label or col,
                "values": list(values),
            }
        del table.data[col]

    # Built column-by-column straight from table.data rather than iterating
    # row-by-row — the old approach required a Python dict per CSV row for
    # the whole file, which for a wide, many-row upload multiplied memory far
    # past the raw file size and was OOM-killing the backend on real-world
    # files well before naive file-size-based memory budgeting predicted.
    core_grow: dict[str, list] = {}
    for role_id, storage in CORE_ROLE_STORAGE.items():
        col = core_by_role[role_id]
        if col is None:
            if storage == "TimeSec":
                core_grow[role_id] = [parse_ts_to_seconds("")] * table.row_count
            elif storage == "string":
                core_grow[role_id] = [""] * table.row_count
            else:
                core_grow[role_id] = [math.nan] * table.row_count
            continue
        values = table.data.get(col, [])
        if storage == "TimeSec":
            core_grow[role_id] = [parse_ts_to_seconds(v) for v in values]
        elif storage == "string":
            core_grow[role_id] = list(values)
        else:
            core_grow[role_id] = [_parse_number_safe(v) for v in values]

    core_columns: dict[str, object] = {}
    for role_id, storage in CORE_ROLE_STORAGE.items():
        g = core_grow[role_id]
        if storage == "string":
            core_columns[role_id] = g
        elif storage == "Float32":
            core_columns[role_id] = np.array(g, dtype=np.float32)
        else:
            core_columns[role_id] = np.array(g, dtype=np.float64)

    raw = assemble_raw_columns(core_columns, extras_data)
    if len(raw.timeSec) == 0:
        raise HttpError(400, "INVALID_TIME", "No rows parsed.")
    sanitize_monotonic_time_sec(raw.timeSec)
    if not math.isfinite(raw.timeSec[0]):
        raise HttpError(
            400,
            "INVALID_TIME",
            "Invalid Date/Time — check those column mappings and the dd/mm/yyyy + hh:mm:ss format.",
        )

    parts = split_by_tail_number(raw)
    base_label = _EXT_RE.sub("", file_name)
    flights: list[FlightDebriefDataset] = []
    for part in parts:
        part_raw = part["raw"]

        # Real-world schema: no direct fuel-percentage column, only an
        # absolute liters reading. Convert using this flight's own starting
        # capacity — "percent of the fuel tank at the beginning of the flight".
        if not has_any_finite(part_raw.fuelPercent) and has_any_finite(part_raw.fuelLevelAbs):
            capacity_l = fuel_tank_capacity_l(part_raw)
            part_raw.fuelPercent = (part_raw.fuelLevelAbs.astype(np.float64) / capacity_l * 100).astype(np.float32)

        bbox = compute_bbox(part_raw.lat, part_raw.lon)
        duration_sec = float(part_raw.timeSec[-1] - part_raw.timeSec[0])
        tail_number = part["tail"] or most_common(part_raw.tailNumber) or "—"
        sortie_id = most_common(part_raw.sortieId) or "—"
        platform_type = platform_type_override or normalize_platform_type(most_common(part_raw.platformType))
        date = epoch_sec_to_iso_date(float(part_raw.timeSec[0]))
        label = f"{base_label} — {tail_number}" if tail_number != "—" else base_label

        flights.append(
            FlightDebriefDataset(
                id=str(uuid.uuid4()),
                label=label,
                raw=part_raw,
                meta=FlightDebriefDatasetMeta(
                    fileName=file_name,
                    rowCount=len(part_raw.timeSec),
                    durationSec=duration_sec,
                    loadedAt=_now_ms(),
                    bbox=bbox,
                    tailNumber=tail_number,
                    sortieId=sortie_id,
                    platformType=platform_type,
                    date=date,
                    mapping={
                        "roleByColumn": role_by_column,
                        "extraColumns": [e.column for e in extras_mapping],
                    },
                ),
            )
        )

    return ParseFlightsResult(flights=flights, encodingUsed=used_encoding)


def _now_ms() -> int:
    return round(time.time() * 1000)
