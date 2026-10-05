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

from app.lib.column_mapping_store import ALTITUDE_UNIT_ROLE_IDS, SavedMapping
from app.lib.csv_encoding import decode_csv_to_string, detect_binary_upload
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

METERS_TO_FEET = 3.28084


@dataclass
class ParseFlightsResult:
    flights: list[FlightDebriefDataset]
    encodingUsed: str


@dataclass
class CsvProfileResult:
    """What the mapping screen needs in order to let a human wire columns to
    roles, without paying the cost of parsing the whole file."""

    headers: list[str]
    profiles: list
    proposals: list
    row_count: int
    encodingUsed: str


def _read_table(data: bytes, encoding: str):
    """Decode + delimiter-sniff + column-split, shared by the profile endpoint
    and the full import so both see exactly the same headers."""
    binary_kind = detect_binary_upload(data)
    if binary_kind is not None:
        raise HttpError(
            400,
            "BINARY_FILE",
            f"This looks like {binary_kind}, not a delimited text file. "
            "Export the sheet as CSV and upload that.",
            {"detected": binary_kind},
        )

    text, used_encoding = decode_csv_to_string(data, encoding)
    delim = _pick_delimiter(_first_content_line(text))
    table = parse_dsv_to_columns(text, delim)

    if len(table.columns) == 0:
        raise HttpError(400, "NO_HEADERS", "No headers found — is this a CSV file?")
    if table.row_count == 0:
        raise HttpError(400, "EMPTY_FILE", "No data rows found in the file (file may be header-only).")

    return table, used_encoding


def profile_csv(data: bytes, encoding: str) -> CsvProfileResult:
    """Profiles a CSV's columns and auto-proposes roles — the data behind the
    mapping screen's pre-filled dropdowns."""
    table, used_encoding = _read_table(data, encoding)
    sample_columns = {col: values[:_SAMPLE_ROWS] for col, values in table.data.items()}
    profiles = profile_dataset(sample_columns, table.columns)
    return CsvProfileResult(
        headers=list(table.columns),
        profiles=profiles,
        proposals=propose_mapping(profiles, FLIGHTDEBRIEF_ROLES),
        row_count=table.row_count,
        encodingUsed=used_encoding,
    )


def _resolve_mapping(
    saved: SavedMapping,
    headers: list[str],
    profiles: list,
) -> tuple[dict[str, str], list[ExtraMapping], set[str]]:
    """Applies an explicit saved mapping to this file's actual headers.

    Columns the mapping doesn't mention fall through to extras (so a source
    that gains a column still imports, and the new column still shows up in the
    dashboard); columns it explicitly ignores are dropped entirely.
    """
    header_set = set(headers)
    role_by_column = {col: rid for col, rid in saved.role_by_column.items() if col in header_set}
    ignored = {col for col in saved.ignored_columns if col in header_set}

    profiles_by_name = {p.name: p for p in profiles}
    extras: list[ExtraMapping] = []
    for col in headers:
        if col in role_by_column or col in ignored:
            continue
        profile = profiles_by_name.get(col)
        storage = "Float64" if profile and profile.inferred_type in ("numeric", "angle_deg") else "string"
        extras.append(ExtraMapping(column=col, storage=storage, label=col))

    return role_by_column, extras, ignored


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


# Satellite channel quality (channel3Quality) is a numeric role — averaged,
# thresholded, and colored as a 0-100 percentage everywhere it's used (see
# comms_stats.py, StaticMapCanvas.tsx) — but real-world sources report it in
# one of three different shapes:
#   - a real 0-100 percentage (kept as-is)
#   - a three-level WORD ("High"/"Medium"/"Low")
#   - a three-level SIGNED number (-50/0/50 = low/medium/high, seen on at
#     least one customer's export)
# The signed convention can't be told apart from a bare percentage by looking
# at a single cell in isolation — e.g. a raw "0" means "medium" under the
# signed convention but "low" under the percentage one. It can only be
# resolved by looking at the WHOLE column: a real percentage source is never
# negative, so a single -50 anywhere in the column is an unambiguous signal
# that every value in it uses the signed convention, not just that one row.
# (The one case this can't resolve: a column using the signed convention
# whose value never varies from a flat "medium" — i.e. never actually shows
# a -50 or a 50 — for the ENTIRE flight. Judged rare enough not to chase.)
_QUALITY_LEVEL_TO_PERCENT = {"high": 100.0, "medium": 50.0, "low": 0.0}
_SIGNED_QUALITY_TO_PERCENT = {-50.0: 0.0, 0.0: 50.0, 50.0: 100.0}

# All three link-quality roles carry the same measurement in the same unit (%),
# so they get the same normalisation. Only channel 3 did before, which meant a
# source using the signed convention on channels 1 and 2 kept its negative
# readings all the way through to the charts and the averages.
_QUALITY_ROLE_IDS = {"channel1Quality", "channel2Quality", "channel3Quality"}


def _quality_column(values: list[str]) -> list[float]:
    parsed = [_parse_number_safe(v) for v in values]
    # Any negative reading at all means the signed convention, because a
    # percentage cannot be negative. Previously this looked specifically for
    # -50, which missed a signed column whose "low" readings happened to be
    # written any other way, and it is no stricter: on a true 0/50/100 source
    # there is nothing negative to find, so those columns pass through
    # untouched and 50 keeps meaning fifty percent.
    signed_scale = any(p < 0 for p in parsed if math.isfinite(p))

    out: list[float] = []
    for n, v in zip(parsed, values):
        if math.isfinite(n):
            out.append(_SIGNED_QUALITY_TO_PERCENT.get(n, n) if signed_scale else n)
        elif isinstance(v, str):
            out.append(_QUALITY_LEVEL_TO_PERCENT.get(v.strip().lower(), math.nan))
        else:
            out.append(math.nan)
    return out


def parse_flights_from_csv(
    data: bytes,
    file_name: str,
    encoding: str,
    platform_type_override: str | None = None,
    saved_mapping: SavedMapping | None = None,
) -> ParseFlightsResult:
    """Parses a CSV upload into one flight per tail number."""
    table, used_encoding = _read_table(data, encoding)
    flights = build_flights_from_columns(
        headers=table.columns,
        data=table.data,
        row_count=table.row_count,
        file_name=file_name,
        platform_type_override=platform_type_override,
        saved_mapping=saved_mapping,
    )
    return ParseFlightsResult(flights=flights, encodingUsed=used_encoding)


def build_flights_from_columns(
    headers: list[str],
    data: dict[str, list[str]],
    row_count: int,
    file_name: str,
    platform_type_override: str | None = None,
    saved_mapping: SavedMapping | None = None,
    # How many rows the SOURCE actually has, when that can differ from
    # row_count/len(data) — only ever set by the database path, where
    # row_count is capped by the configured row limit and the caller
    # separately learned the true total (see db_route.py). None for a CSV
    # upload, where the whole file was read and there is no cap to speak of.
    source_total_row_count: int | None = None,
    # True when the source had more rows than were fetched - i.e. the load hit
    # its configured cap. Deliberately a flag and not a number: knowing the
    # true total would cost a second full query over the flight, and "this is
    # cut" is the part an operator has to act on.
    truncated: bool = False,
) -> list[FlightDebriefDataset]:
    """Turns a table of raw string columns into finished flight datasets.

    The whole pipeline downstream of "where did these columns come from" —
    profiling, role mapping, typed-array assembly, tail splitting — lives here,
    so a CSV upload and a database query are the same thing from this point on.
    A DataFrame is just a dict of columns (see db_source.columns_from_frame),
    which is why adding the database source needed no new parsing code.

    `saved_mapping`, when given, is authoritative: columns are wired to roles
    exactly as it says and auto-matching is not consulted at all. Once an
    operator has wired a source, a later load must never quietly re-guess and
    land a different column in a role.

    NOTE: consumes `data` — mapped columns are freed as they are absorbed, so
    callers must not reuse the dict afterwards.
    """
    sample_columns = {col: values[:_SAMPLE_ROWS] for col, values in data.items()}
    profiles = profile_dataset(sample_columns, headers)

    ignored_columns: set[str] = set()
    if saved_mapping is not None:
        role_by_column, extras_mapping, ignored_columns = _resolve_mapping(saved_mapping, headers, profiles)
        mapped_role_ids = set(role_by_column.values())
        missing = [r for r in FLIGHTDEBRIEF_ROLES if r.required and r.id not in mapped_role_ids]
        if missing:
            raise HttpError(
                400,
                "MISSING_REQUIRED_ROLES",
                "The saved column mapping doesn't cover these required columns for this file: "
                f"{', '.join(r.label for r in missing)}. Re-open the mapping screen to wire them.",
                {"missingRoles": [{"id": r.id, "label": r.label} for r in missing]},
            )
    else:
        proposals = propose_mapping(profiles, FLIGHTDEBRIEF_ROLES)
        missing = missing_required(proposals, FLIGHTDEBRIEF_ROLES)
        if missing:
            raise HttpError(
                400,
                "MISSING_REQUIRED_ROLES",
                f"Could not confidently match required columns: {', '.join(r.label for r in missing)}",
                {"missingRoles": [{"id": r.id, "label": r.label} for r in missing]},
            )
        # Auto-accept the proposal as-is: mapped columns become roles,
        # everything else falls through to extras.
        role_by_column = {}
        extras_mapping = []
        profiles_by_name = {p.name: p for p in profiles}
        for p in proposals:
            if p.role_id:
                role_by_column[p.column] = p.role_id
                continue
            profile = profiles_by_name.get(p.column)
            storage = "Float64" if profile and profile.inferred_type in ("numeric", "angle_deg") else "string"
            extras_mapping.append(ExtraMapping(column=p.column, storage=storage, label=p.column))
        mapped_role_ids = set(role_by_column.values())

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
    for col in list(data):
        if col in mapped_columns:
            continue
        # Explicitly ignored in the saved mapping: freed without being captured,
        # so it never reaches the bundle or the dashboard's column picker.
        if col in ignored_columns:
            del data[col]
            continue
        values = data[col]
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
        del data[col]

    # Built column-by-column straight from data rather than iterating
    # row-by-row — the old approach required a Python dict per CSV row for
    # the whole file, which for a wide, many-row upload multiplied memory far
    # past the raw file size and was OOM-killing the backend on real-world
    # files well before naive file-size-based memory budgeting predicted.
    core_grow: dict[str, list] = {}
    for role_id, storage in CORE_ROLE_STORAGE.items():
        col = core_by_role[role_id]
        if col is None:
            if storage == "TimeSec":
                core_grow[role_id] = [parse_ts_to_seconds("")] * row_count
            elif storage == "string":
                core_grow[role_id] = [""] * row_count
            else:
                core_grow[role_id] = [math.nan] * row_count
            continue
        values = data.get(col, [])
        if storage == "TimeSec":
            core_grow[role_id] = [parse_ts_to_seconds(v) for v in values]
        elif storage == "string":
            core_grow[role_id] = list(values)
        elif role_id in _QUALITY_ROLE_IDS:
            core_grow[role_id] = _quality_column(values)
        elif (
            role_id in ALTITUDE_UNIT_ROLE_IDS
            and saved_mapping is not None
            and saved_mapping.altitude_unit_by_role.get(role_id) == "m"
        ):
            # Source reports this altitude in meters — converted to feet here,
            # once, so every consumer downstream (stats, charts, the map,
            # exceedance thresholds) can keep assuming feet unconditionally,
            # exactly like every other altitude source already does.
            core_grow[role_id] = [
                n * METERS_TO_FEET if math.isfinite(n := _parse_number_safe(v)) else math.nan
                for v in values
            ]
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

    # Checked BEFORE sanitizing, because sanitizing is what hides the problem:
    # it forward-fills NaN from a seed of 0.0, so a file whose timestamps all
    # failed to parse came out as a valid-looking flight sitting at epoch 0
    # with a duration of zero. The old guard ran after the fill and tested
    # timeSec[0], which by then was always the finite 0.0 — it could never fire.
    finite_count = int(np.count_nonzero(np.isfinite(raw.timeSec)))
    if finite_count == 0:
        time_column = next(
            (col for col, rid in role_by_column.items() if rid in ("timestamp", "time")), None
        )
        example = ""
        if time_column:
            example = next((str(v) for v in data.get(time_column, [])[:20] if str(v).strip()), "")
        raise HttpError(
            400,
            "INVALID_TIME",
            "No timestamp in the file could be parsed"
            + (f' from column "{time_column}"' if time_column else "")
            + (f' (e.g. "{example}")' if example else "")
            + ". Expected a full date+time such as 'yyyy-mm-dd hh:mm:ss', or a Date column as "
            "dd/mm/yyyy with a separate hh:mm:ss Time column.",
            {"timeColumn": time_column, "exampleValue": example},
        )

    sanitize_monotonic_time_sec(raw.timeSec)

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
                    sourceTotalRowCount=source_total_row_count,
                    truncated=truncated,
                    mapping={
                        "roleByColumn": role_by_column,
                        "extraColumns": [e.column for e in extras_mapping],
                        "ignoredColumns": sorted(ignored_columns),
                        # Whether these wirings came from the operator's saved
                        # mapping or from auto-matching — surfaced in the UI so
                        # a report is never ambiguous about where its data came from.
                        "source": "saved" if saved_mapping is not None else "auto",
                    },
                ),
            )
        )

    return flights


def _now_ms() -> int:
    return round(time.time() * 1000)
