"""
Database-backed flight search and load (Trino).

  GET/PUT /api/flightdebrief/db-config   admin: connection, identifiers, SQL, limits
  POST    /api/flightdebrief/db/test     admin: render + run the search SQL, report shape
  POST    /api/flightdebrief/db/search   query 1 -> candidate flights
  POST    /api/flightdebrief/db/load     query 2 -> one finished flight bundle
"""

from __future__ import annotations

from datetime import date, datetime, timedelta

from fastapi import APIRouter, Body

from app.lib.build_flight_bundle import build_flight_bundle
from app.lib.column_mapping_store import load_mapping
from app.lib.db_config_store import DbConfig, load_config, parse_payload, save_config
from app.lib.db_source import as_number, render_sql, run_query
from app.lib.http_error import HttpError
from app.lib.fd_roles import FLIGHTDEBRIEF_ROLES
from app.lib.parse_flights_from_csv import build_flights_from_columns
from app.lib.schema_automap import propose_mapping
from app.lib.schema_profile import profile_dataset

router = APIRouter()

# One year, so a slip in the date pickers cannot become a full-table scan.
MAX_RANGE_DAYS = 366

# Only this platform has data behind it today. The UI disables the others; this
# rejects them too, so the screen is the convenience and not the only guard.
SUPPORTED_PLATFORMS = {"rotary"}

# Rows read when profiling columns for the mapping screen. Only enough to infer
# each column's type and show a few example values — never the whole flight.
PROFILE_SAMPLE_ROWS = 500


@router.get("/api/flightdebrief/db-config")
async def get_db_config() -> dict[str, object]:
    return {"config": load_config().to_json()}


@router.put("/api/flightdebrief/db-config")
async def put_db_config(payload: dict = Body(...)) -> dict[str, object]:
    return {"config": save_config(parse_payload(payload, load_config())).to_json()}


def _iso_date(value: object, field: str) -> date:
    try:
        return date.fromisoformat(str(value).strip())
    except (TypeError, ValueError):
        raise HttpError(400, "INVALID_FILTER", f"{field} must be a yyyy-mm-dd date.") from None


def _search_values(payload: dict) -> dict[str, object]:
    """All filters are mandatory and the range is capped, checked here as well
    as in the form."""
    from_date = _iso_date(payload.get("fromDate"), "fromDate")
    to_date = _iso_date(payload.get("toDate"), "toDate")
    platform = str(payload.get("platformType") or "").strip()

    if not platform:
        raise HttpError(400, "INVALID_FILTER", "A platform type is required.")
    if platform not in SUPPORTED_PLATFORMS:
        raise HttpError(400, "UNSUPPORTED_PLATFORM", f'Platform "{platform}" is not available yet.')
    if to_date < from_date:
        raise HttpError(400, "INVALID_FILTER", "The end date is before the start date.")
    if (to_date - from_date) > timedelta(days=MAX_RANGE_DAYS):
        raise HttpError(
            400, "RANGE_TOO_WIDE",
            f"The date range must be one year or less (got {(to_date - from_date).days} days).",
        )

    return {
        "tail_number": as_number(payload.get("tailNumber"), "Tail number"),
        # Widened to whole days so a flight late on the end date is included —
        # a bare date would otherwise mean midnight and silently cut the last day.
        "start_date": f"{from_date.isoformat()} 00:00:00",
        "end_date": f"{to_date.isoformat()} 23:59:59.999",
    }


def _run_search(config: DbConfig, values: dict[str, object]):
    sql, params = render_sql(
        config.search_sql,
        config.identifiers,
        values,
        {"search_limit": config.max_search_rows, "row_limit": config.max_flight_rows},
    )
    return sql, run_query(config, sql, params, max_rows=config.max_search_rows)


def _format_takeoff(raw: str) -> str:
    """`hh:mm yyyy-mm-dd` for the results table.

    The value arrives as whatever Trino's timestamp stringifies to. The previous
    hand-written format list had no entry carrying a UTC offset, so a real
    `2026-09-01 03:31:11.021000+00:00` matched nothing and was passed through
    raw — seconds, microseconds, offset and all. `fromisoformat` is tried first
    because it accepts every shape that list did plus offsets, a `Z` suffix and
    either separator; the explicit formats stay behind it for anything it
    refuses. Anything genuinely unrecognised is still passed through rather than
    blanked, so a surprising value is visible instead of hidden.

    Time first, then date, because that is the order the results table asks for.
    The cell renders `dir="ltr"` so this survives the right-to-left layout: with
    the cell inheriting RTL, the space between the two number runs is a neutral
    and the bidi algorithm swaps them, which is what put the date at the end of
    the raw value in the first place.
    """
    text = (raw or "").strip()
    if not text:
        return text

    try:
        return datetime.fromisoformat(text).strftime("%H:%M %Y-%m-%d")
    except ValueError:
        pass
    for fmt in ("%Y-%m-%d %H:%M:%S.%f", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S.%f", "%Y-%m-%dT%H:%M:%S"):
        try:
            return datetime.strptime(text, fmt).strftime("%H:%M %Y-%m-%d")
        except ValueError:
            continue
    return text


@router.post("/api/flightdebrief/db/search")
async def search_flights(payload: dict = Body(...)) -> dict[str, object]:
    """Query 1: which flights match the filter."""
    config = load_config()
    if not config.configured:
        raise HttpError(
            400, "DB_NOT_CONFIGURED",
            "The database is not configured yet. Missing: "
            + ", ".join(config.missing),
            {"missing": config.missing},
        )

    _sql, (headers, data, row_count) = _run_search(config, _search_values(payload))

    # Resolved by alias first, then by the configured column name, then by
    # position. The fallbacks matter: a hand-written query commonly selects
    # `session_id_col,` with no alias at all, so the result column carries the
    # database's own name — insisting on the alias would reject a query that
    # is otherwise perfectly correct, on a screen that is the only thing the
    # operator can change on site.
    def column(index: int, *candidates: str) -> list[str]:
        for name in candidates:
            if name and name in data:
                return data[name]
        if len(headers) > index:
            return data[headers[index]]
        raise HttpError(
            400, "RESULT_COLUMN_MISSING",
            f"The search query returned {len(headers)} column(s): " + ", ".join(headers)
            + ". It must return tail number, session id and takeoff time — either aliased as "
            "tail_number, session_id and takeoff_time, or simply selected in that order.",
            {"returnedColumns": headers},
        )

    tails = column(0, "tail_number", config.tail_col)
    sessions = column(1, "session_id", "sessionid", config.session_col)
    takeoffs = column(2, "takeoff_time", "takeofftime")

    rows = [
        {
            "tailNumber": tails[i],
            "sessionNumber": sessions[i],
            "takeoffTime": _format_takeoff(takeoffs[i]),
        }
        for i in range(row_count)
    ]
    return {"rows": rows, "rowCount": row_count}


@router.post("/api/flightdebrief/db/load")
async def load_flight(payload: dict = Body(...)) -> dict[str, object]:
    """Query 2: one flight's telemetry, as a ready-to-render bundle.

    From `build_flights_from_columns` onward this is the identical path a CSV
    upload takes, so the debrief view cannot tell where a flight came from.
    """
    config = load_config()
    if not config.configured:
        raise HttpError(400, "DB_NOT_CONFIGURED", "The database is not configured yet.")

    # The platform the operator picked in the search filters, carried through so
    # the debrief header can name the aircraft. A database flight has no
    # platform column of its own, so without this the header read blank even
    # though the selection that found the flight is mandatory and already known.
    #
    # Validated but not required: the search that produced this row already
    # enforces the selection, and refusing to open a flight over a display label
    # would turn a cosmetic gap into a broken load. An unrecognised value IS
    # rejected, since showing nothing is precisely the bug being fixed here.
    platform = str(payload.get("platformType") or "").strip()
    if platform and platform not in SUPPORTED_PLATFORMS:
        raise HttpError(400, "UNSUPPORTED_PLATFORM", f'Platform "{platform}" is not available yet.')

    values = {
        "tail_number": as_number(payload.get("tailNumber"), "Tail number"),
        "session_id": as_number(payload.get("sessionNumber"), "Session number"),
    }
    sql, params = render_sql(
        config.load_sql,
        config.identifiers,
        values,
        {"row_limit": config.max_flight_rows, "search_limit": config.max_search_rows},
    )
    headers, data, row_count = run_query(config, sql, params, max_rows=config.max_flight_rows)
    if row_count == 0:
        raise HttpError(404, "FLIGHT_EMPTY", "The query returned no rows for that flight.")

    flights = build_flights_from_columns(
        headers=headers,
        data=data,
        row_count=row_count,
        file_name=f"{payload.get('tailNumber')} · {payload.get('sessionNumber')}",
        platform_type_override=platform or None,
        saved_mapping=load_mapping(),
    )
    if not flights:
        raise HttpError(404, "FLIGHT_EMPTY", "No flight could be built from that result.")
    return {"flights": [build_flight_bundle(f) for f in flights]}


@router.post("/api/flightdebrief/db/profile")
async def profile_from_db(payload: dict = Body(...)) -> dict[str, object]:
    """Reads a few rows of one real flight and profiles its columns.

    This is what lets the SAME one-to-one column mapping cover the database
    path as well as an uploaded file. Both sources end up in
    `build_flights_from_columns` with the identical saved mapping, but the
    mapping screen could previously only be filled from a CSV — so wiring the
    database meant finding a file whose headers happened to match. Now the
    columns can be read from the database itself.

    Deliberately capped small: this only needs enough rows to infer each
    column's type and show example values, never the whole flight.
    """
    config = load_config()
    if not config.configured:
        raise HttpError(
            400, "DB_NOT_CONFIGURED",
            "The database is not configured yet. Missing: " + ", ".join(config.missing),
            {"missing": config.missing},
        )

    values = {
        "tail_number": as_number(payload.get("tailNumber"), "Tail number"),
        "session_id": as_number(payload.get("sessionNumber"), "Session number"),
    }
    sample_rows = PROFILE_SAMPLE_ROWS
    sql, params = render_sql(
        config.load_sql, config.identifiers, values,
        {"row_limit": sample_rows, "search_limit": sample_rows},
    )
    headers, data, row_count = run_query(config, sql, params, max_rows=sample_rows)
    if row_count == 0:
        raise HttpError(404, "FLIGHT_EMPTY", "That flight returned no rows, so there are no columns to map.")

    profiles = profile_dataset(data, headers)
    proposals = propose_mapping(profiles, FLIGHTDEBRIEF_ROLES)
    proposal_by_column = {p.column: p for p in proposals}
    saved = load_mapping()

    return {
        "fileName": f"{payload.get('tailNumber')} · {payload.get('sessionNumber')} (מסד נתונים)",
        "encodingUsed": "utf-8",
        "rowCount": row_count,
        "headers": headers,
        "columns": [
            {
                "name": p.name,
                "inferredType": p.inferred_type,
                "examples": p.examples,
                "nonNullCount": p.non_null_count,
                "uniqueValues": p.unique_values,
                "numericRange": p.numeric_range,
                "proposedRoleId": proposal_by_column[p.name].role_id if p.name in proposal_by_column else None,
                "confidence": proposal_by_column[p.name].confidence if p.name in proposal_by_column else 0.0,
            }
            for p in profiles
        ],
        "roles": [
            {
                "id": r.id, "label": r.label, "dataType": r.data_type, "required": r.required,
                "unit": r.unit, "description": r.description, "synonyms": r.synonyms,
            }
            for r in FLIGHTDEBRIEF_ROLES
        ],
        "savedMapping": saved.to_json() if saved else None,
    }


@router.post("/api/flightdebrief/db/test")
async def test_connection(payload: dict = Body(...)) -> dict[str, object]:
    """Runs EITHER configured query for real and reports exactly what happened.

    Both are testable, because either can be the one that is wrong on site and
    the settings screen is the only place to fix it. The rendered statement is
    returned on success as well as on failure, so a wrong column or table name
    is visible immediately rather than inferred from a driver error.

    `query`: "search" (default) or "load".
    """
    config = load_config()
    if not config.configured:
        raise HttpError(
            400, "DB_NOT_CONFIGURED",
            "Missing: " + ", ".join(config.missing), {"missing": config.missing},
        )

    which = str(payload.get("query") or "search").strip().lower()
    sample_rows = PROFILE_SAMPLE_ROWS

    if which == "load":
        values = {
            "tail_number": as_number(payload.get("tailNumber"), "Tail number"),
            "session_id": as_number(payload.get("sessionNumber"), "Session number"),
        }
        sql, params = render_sql(
            config.load_sql, config.identifiers, values,
            {"row_limit": sample_rows, "search_limit": sample_rows},
        )
        headers, data, row_count = run_query(config, sql, params, max_rows=sample_rows)
    else:
        values = _search_values(payload)
        sql, params = render_sql(
            config.search_sql, config.identifiers, values,
            {"search_limit": config.max_search_rows, "row_limit": config.max_flight_rows},
        )
        headers, data, row_count = run_query(config, sql, params, max_rows=config.max_search_rows)

    # A couple of real rows: the fastest way to confirm the query returned what
    # was expected rather than merely returning something.
    preview = [
        {h: data[h][i] for h in headers[:12]}
        for i in range(min(3, row_count))
    ]
    return {
        "ok": True,
        "query": which,
        "rowCount": row_count,
        "columns": headers,
        "renderedSql": sql,
        "params": [str(p) for p in params],
        "preview": preview,
    }
