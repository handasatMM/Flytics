"""
The Trino data-fetching layer.

Written to be unable to crash the app or overload the database, because it
ships inside an image that cannot be edited on site. Every failure mode is
turned into a message the operator can act on from the settings screen, and
every query is
bounded before it is sent.

What keeps it safe:

  * Identifiers are validated against a strict pattern and quoted; values are
    bound as parameters. The original script interpolated user input straight
    into the SQL, which breaks on a tail number like `4X-891` and turns any
    quote character into syntax.
  * Every statement carries a LIMIT, and the fetch loop stops at the cap
    regardless of what the SQL says — so even a hand-edited query that lost its
    LIMIT cannot stream an unbounded result into memory.
  * Rows are pulled in batches, never with a single fetchall().
  * A request timeout is always set, so a runaway query is abandoned rather
    than held open.
  * Nothing raises a bare exception: driver, network, auth and SQL errors all
    surface as an HTTP error carrying the database's own message.
"""

from __future__ import annotations

import math
import re
import time
from typing import Any

from app.lib.db_config_store import (
    DbConfig, coerce_connect_value, materialize_ca_cert, normalize_verify,
)
from app.lib.http_error import HttpError

# Rows pulled per round trip. Large enough to be efficient, small enough that
# the cap is enforced long before an oversized result is in memory.
FETCH_BATCH = 5_000

# Populated on first connect from the installed driver's own signature.
_CONNECT_PARAMS: set[str] = set()

# What ONE part of a dotted identifier may contain, once its own quoting has
# been removed. Wider than a bare SQL name (spaces and hyphens are common in
# real warehouse tables) but still no quotes, semicolons or comment markers —
# those signal a typo or an injection attempt, not a table.
_IDENT_PART_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_ \-]*$")

# `:name` value placeholders, not preceded by another colon (so a cast like
# `x::int` is left alone).
_VALUE_PLACEHOLDER_RE = re.compile(r"(?<!:):([A-Za-z_][A-Za-z0-9_]*)")

# A parameter safe to inline: digits, dashes, colons, dot, space only. Matches
# the timestamps this module builds; rejects anything that could close a quote.
_SAFE_LITERAL_RE = re.compile(r"^[0-9][0-9:. \-]*$")


def split_identifier(value: str) -> list[str]:
    """Splits a dotted identifier into its parts, honouring existing quoting.

    An operator naturally pastes the name exactly as it works in their SQL
    client, which often means it is already quoted — `"mydb".dw.tablename`.
    Splitting on "." blindly would tear `"my.db"` in half and leave stray
    quote characters on every part, so quoted sections are read as single
    units and a dot inside one is just a character.
    """
    parts: list[str] = []
    current: list[str] = []
    in_quotes = False
    i = 0
    while i < len(value):
        ch = value[i]
        if in_quotes:
            # "" is the SQL escape for a literal quote inside a quoted name.
            if ch == '"' and i + 1 < len(value) and value[i + 1] == '"':
                current.append('"')
                i += 2
                continue
            if ch == '"':
                in_quotes = False
            else:
                current.append(ch)
        elif ch == '"':
            in_quotes = True
        elif ch == ".":
            parts.append("".join(current).strip())
            current = []
        else:
            current.append(ch)
        i += 1
    parts.append("".join(current).strip())
    return parts


def quote_identifier(raw: str, field_name: str) -> str:
    """Validates a table/column name and quotes it for Trino.

    Accepts the name bare (`mydb.dw.tablename`) or already quoted
    (`"mydb".dw.tablename`) — both are things a person reasonably types, and
    on site the settings form is the only thing they can change, so rejecting
    one of them is a dead end rather than a lesson.

    Each part is re-emitted quoted separately, so `catalog.schema.table`
    becomes `"catalog"."schema"."table"`; quoting the whole string would make
    it one identifier that happens to contain dots. Any quote character inside
    a part is doubled, which is the SQL-standard escape — so whatever the part
    contains, it cannot terminate the identifier and become syntax.
    """
    value = (raw or "").strip()
    if not value:
        raise HttpError(400, "DB_NOT_CONFIGURED", f'"{field_name}" is not set in the data source settings.')

    if value.count('"') % 2 != 0:
        raise HttpError(
            400, "INVALID_IDENTIFIER",
            f'"{field_name}" has an unclosed quote: {value}',
        )

    parts = split_identifier(value)
    for part in parts:
        if not part:
            raise HttpError(
                400, "INVALID_IDENTIFIER",
                f'"{field_name}" has an empty section: {value}. '
                "Expected something like catalog.schema.table.",
            )
        if not _IDENT_PART_RE.match(part):
            raise HttpError(
                400, "INVALID_IDENTIFIER",
                f'"{field_name}" contains an invalid name: {part!r} (from {value}). '
                "Use letters, digits, underscores, spaces or hyphens, with dots between "
                "catalog, schema and table. Quotes are optional.",
            )
    return ".".join('"' + part.replace('"', '""') + '"' for part in parts)


def render_sql(
    template: str,
    identifiers: dict[str, str],
    values: dict[str, object],
    limits: dict[str, int],
) -> tuple[str, list[object]]:
    """Turns an operator-editable template into a statement plus bound params.

    `{name}` identifier slots are substituted (validated + quoted), `{name}`
    limit slots become integers, and `:name` value slots become `?` in the
    order they appear — so the operator can rearrange the SQL without the
    parameters silently going out of order.
    """
    rendered = template

    for key, value in limits.items():
        rendered = rendered.replace("{" + key + "}", str(int(value)))

    for key, raw in identifiers.items():
        token = "{" + key + "}"
        if token in rendered:
            rendered = rendered.replace(token, quote_identifier(raw, key))

    leftover = re.search(r"\{([A-Za-z_][A-Za-z0-9_]*)\}", rendered)
    if leftover:
        raise HttpError(
            400, "UNKNOWN_PLACEHOLDER",
            f'The SQL references {{{leftover.group(1)}}}, which is not a known field. '
            f"Available: {', '.join(sorted(identifiers) + sorted(limits))}.",
        )

    params: list[object] = []

    def bind(match: re.Match[str]) -> str:
        name = match.group(1)
        if name not in values:
            raise HttpError(
                400, "UNKNOWN_PARAMETER",
                f'The SQL references :{name}, which this query does not provide. '
                f"Available: {', '.join(':' + k for k in values)}.",
            )
        params.append(values[name])
        return "?"

    rendered = _VALUE_PLACEHOLDER_RE.sub(bind, rendered)
    return rendered, params


def as_number(raw: object, field_name: str) -> int:
    """Tail numbers and session ids are numeric columns, so they are bound as
    integers — passing a string would make Trino compare a varchar to a bigint
    and fail with a type error that reads like a schema problem."""
    text = str(raw).strip()
    try:
        return int(text)
    except (TypeError, ValueError):
        raise HttpError(
            400, "INVALID_VALUE",
            f'{field_name} must be a number (got {text!r}).',
        ) from None


def _cell_to_str(value: Any) -> str:
    """Every column reaches the parser as strings, matching what the CSV path
    produces, so the database's native types never reach code that has not seen
    them before."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float) and not math.isfinite(value):
        return ""
    if isinstance(value, str):
        return value
    if isinstance(value, (bytes, bytearray)):
        return value.decode("utf-8", errors="replace")
    return str(value)


def _connect(config: DbConfig):
    """Opens a Trino connection, converting every setup failure into a message
    naming the field that needs fixing."""
    global _CONNECT_PARAMS
    try:
        import inspect

        import trino
        from trino.auth import BasicAuthentication

        # Read off the installed client rather than hard-coded, so this stays
        # correct if the driver version in the image ever changes.
        if not _CONNECT_PARAMS:
            _CONNECT_PARAMS = {
                name for name in inspect.signature(trino.dbapi.Connection.__init__).parameters
                if name != "self"
            }
    except ImportError as exc:
        raise HttpError(
            500, "TRINO_MISSING",
            f"The 'trino' package is not installed in the backend image ({exc}). "
            "It must be added to requirements.txt before building.",
        ) from exc

    if not config.host.strip():
        raise HttpError(400, "DB_NOT_CONFIGURED", "No database host is configured.")

    try:
        port = int(str(config.port).strip() or "443")
    except ValueError:
        raise HttpError(400, "DB_NOT_CONFIGURED", f"Port must be a number (got {config.port!r}).") from None

    kwargs: dict[str, Any] = {
        "host": config.host.strip(),
        "port": port,
        "user": config.user.strip(),
        "http_scheme": (config.http_scheme or "https").strip(),
        # A pasted certificate wins over a typed path: if the operator supplied
        # the certificate itself, that is unambiguously what they want trusted.
        "verify": materialize_ca_cert(config.ca_cert_pem) or normalize_verify(config.verify),
        # PER-REQUEST, not for the whole query. Trino's protocol is poll-based:
        # the client follows `nextUri` in a loop, and each poll is its own HTTP
        # request. A generous value here does NOT bound the operation — the
        # wall-clock deadline in run_query() is what does that. Kept short so a
        # single hung request cannot sit for minutes.
        "request_timeout": min(30.0, float(config.query_timeout_sec)),
        # One attempt. The driver's default of 3 silently triples the request
        # volume against a server that is already failing, which is the last
        # thing wanted when something is misconfigured. Override via the extra
        # connection arguments if a flaky network really needs retries.
        "max_attempts": 1,
    }
    # Basic auth is only valid over https; sending it over http makes the
    # client raise, so it is simply omitted there.
    if config.password and kwargs["http_scheme"] == "https":
        kwargs["auth"] = BasicAuthentication(config.user.strip(), config.password)

    # Operator-supplied arguments, merged LAST so they can add anything this
    # form never anticipated (catalog, schema, timezone, max_attempts,
    # legacy_prepared_statements...) and override any default above. Unknown
    # names are reported by name rather than as a bare TypeError, since the
    # settings screen is the only thing that can be corrected on site.
    for key, raw in (config.extra_connect or {}).items():
        kwargs[key.strip()] = coerce_connect_value(raw)

    unknown = [k for k in kwargs if k not in _CONNECT_PARAMS]
    if unknown:
        raise HttpError(
            400, "UNKNOWN_CONNECT_ARG",
            f"trino.dbapi.connect does not accept: {', '.join(sorted(unknown))}. "
            f"Accepted: {', '.join(sorted(_CONNECT_PARAMS))}.",
            {"unknown": sorted(unknown)},
        )

    try:
        return trino.dbapi.connect(**kwargs)
    except Exception as exc:
        raise HttpError(502, "DB_CONNECT_FAILED", f"{type(exc).__name__}: {exc}") from exc


def _sql_literal(value: object) -> str:
    """Renders one already-validated parameter as a SQL literal.

    Only ever called on values this module produced itself: integers from
    `as_number`, and timestamp strings assembled from a parsed `datetime.date`.
    Neither can carry a quote, so this cannot become an injection — the
    assertion below makes that a checked invariant rather than a comment, so a
    future caller passing free text fails loudly instead of silently.
    """
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, int):
        return str(value)
    text = str(value)
    if not _SAFE_LITERAL_RE.match(text):
        raise HttpError(
            500, "UNSAFE_LITERAL",
            "Refusing to inline a parameter that is not a plain number or timestamp.",
        )
    return f"'{text}'"


def _execute(cursor: Any, sql: str, params: list[object]) -> None:
    """Runs the statement, falling back to inlined literals if the server
    rejects bound parameters.

    Parameter binding is the right default and is tried first. But it relies on
    the server supporting prepared statements, and some Trino deployments —
    older versions, or a gateway in front — do not. On site there is no way to
    debug that, so rather than fail with a confusing syntax error, the same
    statement is retried once with the parameters inlined. That is safe here
    and only here, because every value was type-validated before it arrived
    (see `_sql_literal`); it is never a path for user text to reach the SQL.
    """
    if not params:
        cursor.execute(sql)
        return
    try:
        cursor.execute(sql, params)
        return
    except HttpError:
        raise
    except Exception as bind_error:
        inlined = sql
        for value in params:
            inlined = inlined.replace("?", _sql_literal(value), 1)
        try:
            cursor.execute(inlined)
        except Exception:
            # The retry failed too, so binding was not the problem — report the
            # original error, which is the one that describes the real fault.
            raise bind_error from None


def run_query(
    config: DbConfig,
    sql: str,
    params: list[object],
    max_rows: int,
    # Called with the running row count after each batch. Used by the flight
    # load to show real progress during its longest stage; a counter that stays
    # at zero until the end simply means the warehouse had not sent anything
    # yet, which is itself true and worth seeing.
    on_rows=None,
) -> tuple[list[str], dict[str, list[str]], int]:
    """Executes one bounded statement and returns its columns.

    Rows are pulled in batches and the loop stops the moment `max_rows` is
    exceeded, so the cap holds even if the SQL lost its LIMIT.
    """
    connection = None
    cursor = None
    try:
        connection = _connect(config)
        cursor = connection.cursor()
        _execute(cursor, sql, params)

        description = cursor.description or []
        headers: list[str] = []
        seen: dict[str, int] = {}
        for column in description:
            name = str(column[0])
            # A `SELECT *` across a join can repeat a name; de-duplicating
            # keeps a later column from overwriting an earlier one's data.
            if name in seen:
                seen[name] += 1
                name = f"{name}_{seen[name]}"
            else:
                seen[name] = 0
            headers.append(name)

        if not headers:
            raise HttpError(502, "BAD_QUERY_RESULT", "The query returned no columns.")

        data: dict[str, list[str]] = {h: [] for h in headers}
        row_count = 0
        overflowed = False
        timed_out = False
        # Absolute wall-clock stop for the whole fetch, however many polls it
        # takes. Without this the loop is bounded only by the server choosing to
        # finish: a query that keeps returning `nextUri` makes the client poll
        # indefinitely, which presents as a pod issuing HTTP requests forever.
        deadline = time.monotonic() + float(config.query_timeout_sec)
        # Second, independent stop, in case a poll returns instantly and empty:
        # a time-based guard alone can still spin hot without progressing.
        max_iterations = max(64, (max_rows // FETCH_BATCH) * 4 + 64)

        for _ in range(max_iterations):
            if time.monotonic() > deadline:
                timed_out = True
                break
            batch = cursor.fetchmany(FETCH_BATCH)
            if not batch:
                break
            for row in batch:
                for i, header in enumerate(headers):
                    data[header].append(_cell_to_str(row[i]) if i < len(row) else "")
                row_count += 1
            if on_rows is not None:
                try:
                    on_rows(row_count)
                except Exception:
                    # Progress reporting must never cost a successful query.
                    pass
            if row_count > max_rows:
                overflowed = True
                break
        else:
            timed_out = True

        if timed_out:
            # Tell the server to stop too — abandoning the cursor leaves the
            # query running and consuming cluster resources.
            try:
                cursor.cancel()
            except Exception:
                pass
            raise HttpError(
                504, "DB_QUERY_TIMEOUT",
                f"The query was still returning data after {config.query_timeout_sec}s and was "
                "cancelled. Narrow the filter, or raise the query timeout in the settings.",
                {"renderedSql": sql, "rowsFetched": row_count},
            )

        if overflowed:
            raise HttpError(
                400, "TOO_MANY_ROWS",
                f"The query returned more than {max_rows:,} rows and was stopped. "
                "Narrow the filter, or raise the configured row limit.",
                {"limit": max_rows},
            )

        return headers, data, row_count

    except HttpError:
        raise
    except Exception as exc:
        # The database's own message is the actionable part — surfaced rather
        # than swallowed, since the operator is the one who has to fix the SQL.
        # The rendered statement rides along too: on site the settings screen
        # is the only place to fix anything, and you cannot fix a query you
        # cannot see.
        raise HttpError(
            502, "DB_QUERY_FAILED", f"{type(exc).__name__}: {exc}",
            {"renderedSql": sql, "params": [str(p) for p in params]},
        ) from exc
    finally:
        # Closing must never mask the real error, so both are best-effort.
        for closeable in (cursor, connection):
            if closeable is not None:
                try:
                    closeable.close()
                except Exception:
                    pass
