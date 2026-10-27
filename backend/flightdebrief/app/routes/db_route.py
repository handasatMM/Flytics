"""
Database-backed flight search and load (Trino).

  GET/PUT /api/flightdebrief/db-config          admin: connection, identifiers, SQL, limits
  POST    /api/flightdebrief/db/test            admin: render + run the search SQL, report shape
  POST    /api/flightdebrief/db/search          query 1 -> candidate flights
  POST    /api/flightdebrief/db/load            query 2 -> one finished flight bundle
  POST    /api/flightdebrief/db/profile         admin: read+save one flight's column sample
  GET     /api/flightdebrief/db/profile-sample  admin: the saved sample, no DB round trip

The actual work below — the Trino round trip, parsing, stats — is synchronous
Python, not `await`-able. Run directly inside an `async def` handler, it
blocks the ONE event loop this whole pod has for its entire duration: every
other request stops being answered too, including OpenShift's own readiness
probe hitting an unrelated endpoint — a large flight doesn't just load
slowly, it makes the pod look dead to the platform for however long that
takes. `run_in_threadpool` moves each blocking call onto a worker thread so
the event loop stays free to keep answering everything else while it runs.
"""

from __future__ import annotations

import time
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Body, Depends, Query
from starlette.concurrency import run_in_threadpool

from app.lib.applog import log
from app.lib.auth import Identity, require_module, require_owner, require_platform_access
from app.lib.build_flight_bundle import build_flight_bundle
from app.lib.column_mapping_store import load_mapping
from app.lib.column_sample_store import SavedColumnSample, load_column_sample, save_column_sample
from app.lib.db_config_store import (
    DbConfig, DEFAULT_COUNT_SQL, apply_env_overrides, load_config, parse_payload, save_config,
)
from app.lib.db_source import as_number, render_sql, run_query
from app.lib import load_progress
from app.lib.http_error import HttpError
from app.lib.fd_roles import FLIGHTDEBRIEF_ROLES
from app.lib.parse_flights_from_csv import build_flights_from_columns
from app.lib.platform_ids import DEFAULT_PLATFORM, normalize_platform_id
from app.lib.schema_automap import propose_mapping
from app.lib.schema_profile import profile_dataset

router = APIRouter()

# One year, so a slip in the date pickers cannot become a full-table scan.
MAX_RANGE_DAYS = 366

# Only this platform has data behind it today. The UI disables the others; this
# rejects them too, so the screen is the convenience and not the only guard.
SUPPORTED_PLATFORMS = {"shoval"}

# Separate from SUPPORTED_PLATFORMS above: this one gates "has a DB connection
# whose columns can be profiled," not "has real search/load data" — deliberately
# excludes saharon (סהרון), which has no DB connection at all (its column sample comes
# from an uploaded CSV instead, via POST /api/flightdebrief/profile).
DB_PROFILE_PLATFORMS = {"kokhav", "shoval", "zeek"}

# Rows read when profiling columns for the mapping screen. Only enough to infer
# each column's type and show a few example values — never the whole flight.
PROFILE_SAMPLE_ROWS = 500


@router.get("/api/flightdebrief/db-config")
async def get_db_config(_owner: Identity = Depends(require_owner)) -> dict[str, object]:
    return {"config": load_config().to_json()}


@router.put("/api/flightdebrief/db-config")
async def put_db_config(payload: dict = Body(...), _owner: Identity = Depends(require_owner)) -> dict[str, object]:
    # Env-managed fields (see db_config_store.ENV_VARS) are re-applied here
    # too, not just on load — otherwise a save while the environment has, say,
    # FLYTICS_DB_HOST set would write a different host into the file, which
    # would only start mattering the day someone removes the env var, by
    # which point nobody remembers a stale value is sitting there.
    config = apply_env_overrides(parse_payload(payload, load_config()))
    return {"config": save_config(config).to_json()}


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
    # Normalized so a stale cached page sending a pre-rename id still works.
    platform = str(normalize_platform_id(str(payload.get("platformType") or "")))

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
async def search_flights(
    payload: dict = Body(...), identity: Identity = Depends(require_module("flightdebrief")),
) -> dict[str, object]:
    """Query 1: which flights match the filter."""
    require_platform_access(identity, str(normalize_platform_id(str(payload.get("platformType") or ""))))
    config = load_config()
    if not config.configured:
        raise HttpError(
            400, "DB_NOT_CONFIGURED",
            "The database is not configured yet. Missing: "
            + ", ".join(config.missing),
            {"missing": config.missing},
        )

    values = _search_values(payload)
    log("db.search", f"tail={values.get('tail_number')} {values.get('start_date')}..{values.get('end_date')}")
    t0 = time.perf_counter()
    _sql, (headers, data, row_count) = await run_in_threadpool(_run_search, config, values)
    log("db.search", f"query: {time.perf_counter() - t0:.2f}s ({row_count} rows)")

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
    # The search SQL carries `LIMIT {search_limit}`, so the database itself
    # stops at max_search_rows and run_query's own overflow guard (which fires
    # on row_count > max_rows) can never trigger for this query. That made the
    # cap completely silent: ask for a wide date range, get exactly 2,000
    # flights back, and nothing anywhere says the list was cut — it just looks
    # like that is all there is, which is indistinguishable from the bug above.
    # Landing exactly on the limit is the only signal available, and a false
    # positive (a search that genuinely has exactly max_search_rows results)
    # costs nothing but an accurate sentence.
    truncated = row_count >= config.max_search_rows
    if truncated:
        log("db.search", f"hit the {config.max_search_rows}-row cap — results truncated")
    return {
        "rows": rows,
        "rowCount": row_count,
        "truncated": truncated,
        "rowLimit": config.max_search_rows,
    }


@router.post("/api/flightdebrief/db/load")
async def load_flight(
    payload: dict = Body(...), identity: Identity = Depends(require_module("flightdebrief")),
) -> dict[str, object]:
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
    platform = str(normalize_platform_id(str(payload.get("platformType") or "")))
    # Checked against the platform the flight actually comes from: every
    # database flight is a DEFAULT_PLATFORM one, so omitting the field is not
    # a way around the check.
    require_platform_access(identity, platform or DEFAULT_PLATFORM)
    if platform and platform not in SUPPORTED_PLATFORMS:
        raise HttpError(400, "UNSUPPORTED_PLATFORM", f'Platform "{platform}" is not available yet.')

    values = {
        "tail_number": as_number(payload.get("tailNumber"), "Tail number"),
        "session_id": as_number(payload.get("sessionNumber"), "Session number"),
    }
    # The browser generates this and polls /db/load-progress with it, so the
    # loading screen can state which stage is actually running instead of
    # guessing on a timer. Optional: a caller that omits it just gets no
    # progress, and everything else works exactly the same.
    load_id = str(payload.get("loadId") or "").strip() or None
    log("db.load", f"tail={values['tail_number']} session={values['session_id']} platform={platform or '—'}")
    load_progress.set_stage(load_id, load_progress.QUERY)
    sql, params = render_sql(
        config.load_sql,
        config.identifiers,
        values,
        {"row_limit": config.max_flight_rows, "search_limit": config.max_search_rows},
    )
    # Stage timing: the documented ~7.5s/100k-row benchmark (db_config_store.py)
    # didn't match what was seen in the field — a 47k-row flight taking 44s+
    # server-side. Logged rather than silently eaten so a real load's
    # breakdown (query / count / parse / stats) shows up directly in the pod
    # logs, instead of guessing which stage is slow.
    t_start = time.perf_counter()
    headers, data, row_count = await run_in_threadpool(
        run_query, config, sql, params, max_rows=config.max_flight_rows,
        on_rows=lambda n: load_progress.set_stage(load_id, load_progress.QUERY, rowsFetched=n),
    )
    t_query = time.perf_counter()
    log("db.load", f"main query: {t_query - t_start:.2f}s ({row_count} rows x {len(headers)} cols)")
    if row_count == 0:
        raise HttpError(404, "FLIGHT_EMPTY", "The query returned no rows for that flight.")

    # The flight's true row count used to come from a SECOND full query
    # (COUNT(*) over the same rows), run purely so the header could say
    # "read X of Y". On a large flight that doubles the warehouse work for a
    # label, and it was a measurable slice of a load that already takes too
    # long.
    #
    # The signal it existed to protect is still here, for free: DEFAULT_LOAD_SQL
    # carries LIMIT {row_limit}, so landing exactly on the limit means the
    # database had more to give. That says "this flight is cut" without asking
    # anything extra. It cannot say how much was cut, which is why the total is
    # no longer reported at all rather than being guessed at - a wrong Y is
    # worse than no Y.
    truncated = row_count >= config.max_flight_rows
    if truncated:
        log("db.load", f"hit the {config.max_flight_rows}-row cap - flight is truncated")

    # Parsing/typing the fetched columns and computing every stats bundle are
    # both real CPU work that scales with row count — bundled into one
    # threadpool call rather than two, so the (much smaller) flights list
    # doesn't bounce back to the event loop and off to a worker thread again
    # in between.
    def _build_bundles() -> list[dict[str, object]]:
        tp_start = time.perf_counter()
        load_progress.set_stage(load_id, load_progress.PARSE)
        flights = build_flights_from_columns(
            headers=headers,
            data=data,
            row_count=row_count,
            file_name=f"{payload.get('tailNumber')} · {payload.get('sessionNumber')}",
            platform_type_override=platform or None,
            saved_mapping=load_mapping(platform or DEFAULT_PLATFORM),
            truncated=truncated,
        )
        tp_parse = time.perf_counter()
        log("db.load", f"parse (build_flights_from_columns): {tp_parse - tp_start:.2f}s")
        if not flights:
            raise HttpError(404, "FLIGHT_EMPTY", "No flight could be built from that result.")
        load_progress.set_stage(load_id, load_progress.STATS)
        bundles = [build_flight_bundle(f) for f in flights]
        tp_stats = time.perf_counter()
        log("db.load", f"stats (build_flight_bundle): {tp_stats - tp_parse:.2f}s")
        return bundles

    result = await run_in_threadpool(_build_bundles)
    t_build = time.perf_counter()
    log("db.load", f"TOTAL before JSON serialization: {t_build - t_start:.2f}s")
    # Everything from here is serialisation, compression and transfer - real
    # time the client is still waiting through, so it gets its own stage. The
    # entry is swept by TTL rather than cleared here, because the client is
    # still polling while the response is on the wire.
    load_progress.set_stage(load_id, load_progress.SENDING)
    return {"flights": result}


def _roles_and_saved_mapping_tail(platform: str) -> dict[str, object]:
    """The two parts of a profile response that must always be freshly
    computed, never cached alongside the column sample — a remembered sample
    would otherwise show a stale role list after fd_roles.py changes, or a
    stale wiring status after the mapping is edited from the other tab."""
    saved = load_mapping(platform)
    return {
        "roles": [
            {
                "id": r.id, "label": r.label, "dataType": r.data_type, "required": r.required,
                "unit": r.unit, "description": r.description, "synonyms": r.synonyms,
            }
            for r in FLIGHTDEBRIEF_ROLES
        ],
        "savedMapping": saved.to_json() if saved else None,
    }


@router.post("/api/flightdebrief/db/profile")
async def profile_from_db(payload: dict = Body(...), _owner: Identity = Depends(require_owner)) -> dict[str, object]:
    """Reads a few rows of one real flight and profiles its columns.

    This is what lets the SAME one-to-one column mapping cover the database
    path as well as an uploaded file. Both sources end up in
    `build_flights_from_columns` with the identical saved mapping, but the
    mapping screen could previously only be filled from a CSV — so wiring the
    database meant finding a file whose headers happened to match. Now the
    columns can be read from the database itself.

    Deliberately capped small: this only needs enough rows to infer each
    column's type and show example values, never the whole flight.

    The result (everything except roles/savedMapping) is saved as the new
    "known columns" sample — reading columns is meant to be a one-time
    action; both the "שמות בעברית" and "מיפוי עמודות" admin tabs read this
    same saved sample afterward via GET .../db/profile-sample, instead of
    each needing its own fresh database round trip.
    """
    platform = str(normalize_platform_id(str(payload.get("platformType") or DEFAULT_PLATFORM)))
    if platform not in DB_PROFILE_PLATFORMS:
        raise HttpError(400, "UNSUPPORTED_PLATFORM", f'Platform "{platform}" has no database connection to profile.')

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
    headers, data, row_count = await run_in_threadpool(run_query, config, sql, params, max_rows=sample_rows)
    if row_count == 0:
        raise HttpError(404, "FLIGHT_EMPTY", "That flight returned no rows, so there are no columns to map.")

    profiles = profile_dataset(data, headers)
    proposals = propose_mapping(profiles, FLIGHTDEBRIEF_ROLES)
    proposal_by_column = {p.column: p for p in proposals}

    file_name = f"{payload.get('tailNumber')} · {payload.get('sessionNumber')} (מסד נתונים)"
    columns = [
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
    ]

    save_column_sample(platform, SavedColumnSample(
        file_name=file_name, encoding_used="utf-8", row_count=row_count, headers=headers, columns=columns,
    ))

    return {
        "fileName": file_name,
        "encodingUsed": "utf-8",
        "rowCount": row_count,
        "headers": headers,
        "columns": columns,
        **_roles_and_saved_mapping_tail(platform),
    }


@router.get("/api/flightdebrief/db/profile-sample")
async def profile_sample(platform: str = Query(DEFAULT_PLATFORM)) -> dict[str, object]:
    """The last-saved column sample (see db/profile above), or `null` if
    columns have never been read yet — lets both admin tabs start from the
    same one-time read without hitting the database again."""
    platform = str(normalize_platform_id(platform or DEFAULT_PLATFORM))
    sample = load_column_sample(platform)
    if sample is None:
        return {"profile": None}
    return {
        "profile": {
            "fileName": sample.file_name,
            "encodingUsed": sample.encoding_used,
            "rowCount": sample.row_count,
            "headers": sample.headers,
            "columns": sample.columns,
            **_roles_and_saved_mapping_tail(platform),
        },
    }


@router.post("/api/flightdebrief/db/test")
async def test_connection(payload: dict = Body(...), _owner: Identity = Depends(require_owner)) -> dict[str, object]:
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
        headers, data, row_count = await run_in_threadpool(run_query, config, sql, params, max_rows=sample_rows)
    else:
        values = _search_values(payload)
        sql, params = render_sql(
            config.search_sql, config.identifiers, values,
            {"search_limit": config.max_search_rows, "row_limit": config.max_flight_rows},
        )
        headers, data, row_count = await run_in_threadpool(
            run_query, config, sql, params, max_rows=config.max_search_rows,
        )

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


@router.get("/api/flightdebrief/db/load-progress")
async def load_progress_endpoint(id: str = Query("")) -> dict[str, object]:
    """Which stage the load with this id is in, if this pod is running it.

    Deliberately answers 200 with `stage: null` rather than 404 when nothing is
    known: an unknown load is a perfectly ordinary situation (the poll arrived
    before the first stage was recorded, or landed on another replica), and it
    is not an error the client should surface. The client shows no stage at all
    in that case - never a guessed one.
    """
    return {"progress": load_progress.get(id)}
