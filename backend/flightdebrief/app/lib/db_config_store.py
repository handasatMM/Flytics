"""
Trino connection settings, edited from the administration screen or from the
pod's environment (see ENV_VARS below) — everything except the two SQL
statements, which are hardcoded (DEFAULT_SEARCH_SQL / DEFAULT_LOAD_SQL,
below) at explicit operator request: they are correct for this deployment
and are not meant to change from the browser or a redeploy.

Everything else here is runtime configuration on purpose: the app ships to
the closed environment as an image that cannot be edited, so anything that
might need to change — a hostname, a column name, the row cap — has to be a
form field or an env var rather than a line of code.

Stored next to the column mapping under data/. Holds the password in plaintext
by explicit request; the file is written at runtime, never committed, and
chmod 600 where the filesystem supports it. That screen has no auth, so rely on
whatever network control the environment already provides.
"""

from __future__ import annotations

import json
import os
import re
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path

from app.lib.http_error import HttpError

STORE_VERSION = 2

_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "db_config.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_DB_CONFIG_PATH", _DEFAULT_PATH))

# Hard ceilings the operator's own limits are clamped to. Even a hand-edited
# config cannot ask this app to pull an unbounded result.
ABSOLUTE_MAX_FLIGHT_ROWS = 2_000_000
ABSOLUTE_MAX_SEARCH_ROWS = 50_000

# Measured on a 170-column flight: 100,000 rows costs about 7.5s server-side
# (4.9s parse, 1.9s stats, 0.7s JSON) and produces ~135 MB of JSON, which gzip
# takes to roughly 34 MB on the wire.
#
# An earlier note here claimed ~40s for the stats at 60k. That figure was wrong
# — it was measured with tracemalloc active, which inflates allocation-heavy
# code several-fold. Server-side compute was never the bottleneck; the payload
# was.
DEFAULT_MAX_FLIGHT_ROWS = 100_000
DEFAULT_MAX_SEARCH_ROWS = 2_000
DEFAULT_QUERY_TIMEOUT_SEC = 120

# `{...}` are IDENTIFIERS (table/column names): validated and quoted, never
# bound, because SQL cannot parameterize an identifier.
# `:name` are VALUES: converted to `?` and bound by the driver, in the order
# they appear — so editing the SQL and moving them around stays correct.
#
# The weight-on-wheels clause reads `IS DISTINCT FROM TRUE`, not `= FALSE`.
# This is not style: in SQL, `NULL = FALSE` evaluates to NULL, not to true, and
# WHERE keeps only rows that are true. So `{wow_col} = FALSE` silently dropped
# every row where weight-on-wheels is null — and because the filter runs before
# the GROUP BY, a flight whose WOW column is null for the whole session
# produced no rows at all and vanished from the results entirely. That is the
# "some flights are missing after filtering by date" report: the flights were
# never excluded by the date range, they were excluded by a null.
# `IS DISTINCT FROM TRUE` is the null-safe form — it keeps FALSE and NULL and
# rejects only TRUE, which is what "not on the ground" has to mean when the
# sensor did not say.
DEFAULT_SEARCH_SQL = """SELECT
    {tail_col}      AS tail_number,
    {session_col}   AS session_id,
    min({ts_col})   AS takeoff_time
FROM {table}
WHERE {tail_col} = :tail_number
  AND {ts_col} BETWEEN CAST(:start_date AS TIMESTAMP) AND CAST(:end_date AS TIMESTAMP)
  AND {wow_col} IS DISTINCT FROM TRUE
GROUP BY {tail_col}, {session_col}
ORDER BY {session_col}
LIMIT {search_limit}"""

DEFAULT_LOAD_SQL = """SELECT *
FROM {table}
WHERE {tail_col} = :tail_number
  AND {session_col} = :session_id
ORDER BY {ts_col}
LIMIT {row_limit}"""

# A third hardcoded statement, same reasoning as the two above: DEFAULT_LOAD_SQL
# carries its own LIMIT (row_limit, i.e. max_flight_rows), so the row count it
# returns is capped by design and can't say how many rows the flight actually
# has. This one has no LIMIT and no {row_limit}/{search_limit} placeholder, so
# it always answers with the true total — used only to show "X of Y rows read"
# in the debrief header, never to size a fetch.
DEFAULT_COUNT_SQL = """SELECT COUNT(*) AS total_rows
FROM {table}
WHERE {tail_col} = :tail_number
  AND {session_col} = :session_id"""

# Identifier names the templates may reference.
IDENTIFIER_FIELDS = ("table", "tail_col", "session_col", "wow_col", "ts_col")

_SECRET_RE = re.compile(r"pass|secret|pwd", re.IGNORECASE)
_REDACTED = "********"

# Every DbConfig field EXCEPT the column mapping (a wholly separate feature —
# see column_mapping_store.py / the "חיבור נתונים" admin card — which stays
# admin-screen-only) and the two SQL statements (see DEFAULT_SEARCH_SQL /
# DEFAULT_LOAD_SQL above — hardcoded, by explicit operator request: they are
# correct for this deployment and are not meant to be editable, from the
# environment or from the admin screen, at all) now has an env var. What used
# to be the deliberate split — credentials and identifiers from the
# environment, SQL/limits only from the browser, because the image can't be
# rebuilt on site — has been deliberately widened: the operator would rather
# every remaining field survive a restart than keep the "fix it without a
# redeploy" property. If that trade-off is ever wrong for a given field, the
# fix is to stop setting its env var, not to change the code — every field
# here still falls back to whatever is saved from the admin screen (or
# blank) when its env var is unset.
ENV_VARS: dict[str, str] = {
    "host": "FLYTICS_DB_HOST",
    "port": "FLYTICS_DB_PORT",
    "user": "FLYTICS_DB_USER",
    "password": "FLYTICS_DB_PASSWORD",
    "http_scheme": "FLYTICS_DB_HTTP_SCHEME",
    "verify": "FLYTICS_DB_VERIFY",
    "ca_cert_pem": "FLYTICS_DB_CA_CERT_PEM",
    "table": "FLYTICS_DB_TABLE",
    "tail_col": "FLYTICS_DB_TAIL_COLUMN",
    "session_col": "FLYTICS_DB_SESSION_COLUMN",
    "wow_col": "FLYTICS_DB_WOW_COLUMN",
    "ts_col": "FLYTICS_DB_TIMESTAMP_COLUMN",
}
# The three limits are ints, not strings — each needs the same parse-and-clamp
# treatment parse_payload() already applies to an admin-screen submission
# (_clamp_int below), not a plain strip(). (env var, default, low, high).
NUMERIC_ENV_VARS: dict[str, tuple[str, int, int, int]] = {
    "max_flight_rows": ("FLYTICS_DB_MAX_FLIGHT_ROWS", DEFAULT_MAX_FLIGHT_ROWS, 1, ABSOLUTE_MAX_FLIGHT_ROWS),
    "max_search_rows": ("FLYTICS_DB_MAX_SEARCH_ROWS", DEFAULT_MAX_SEARCH_ROWS, 1, ABSOLUTE_MAX_SEARCH_ROWS),
    "query_timeout_sec": ("FLYTICS_DB_QUERY_TIMEOUT_SEC", DEFAULT_QUERY_TIMEOUT_SEC, 5, 3600),
}
# extra_connect is a dict, not a scalar, so it gets its own env var holding a
# JSON object rather than a slot in ENV_VARS — e.g.
# FLYTICS_DB_EXTRA_CONNECT_JSON='{"catalog":"hive","schema":"default"}'.
# Malformed JSON is ignored (see apply_env_overrides), same as everywhere
# else here: a typo in an env var must not be able to crash the app.
EXTRA_CONNECT_ENV = "FLYTICS_DB_EXTRA_CONNECT_JSON"

# A mounted file (Secret volume) beats a pasted-into-an-env-var certificate:
# no size-limited env var, no putting PEM text through shell quoting, and it
# is the standard OpenShift way to hand a pod a CA bundle. Takes precedence
# over FLYTICS_DB_CA_CERT_PEM if both happen to be set. Only trusted if the
# file actually exists — the volume mount can legitimately be `optional`
# (see app.yaml) for a deployment that has not created the cert Secret, and
# a nonexistent path must not silently disable certificate verification for
# everyone else.
CA_CERT_PATH_ENV = "FLYTICS_DB_CA_CERT_PATH"

FIELD_TO_JSON_KEY: dict[str, str] = {
    "host": "host",
    "port": "port",
    "user": "user",
    "password": "password",
    "http_scheme": "httpScheme",
    "verify": "verify",
    "ca_cert_pem": "caCertPem",
    "table": "table",
    "tail_col": "tailColumn",
    "session_col": "sessionColumn",
    "wow_col": "wowColumn",
    "ts_col": "timestampColumn",
    "max_flight_rows": "maxFlightRows",
    "max_search_rows": "maxSearchRows",
    "query_timeout_sec": "queryTimeoutSec",
    "extra_connect": "extraConnect",
}


def _env_cert_path() -> str | None:
    path = os.environ.get(CA_CERT_PATH_ENV, "").strip()
    if path and Path(path).is_file():
        return path
    return None


def env_managed_fields() -> list[str]:
    """Which DbConfig fields the pod's environment is currently pinning,
    reported to the admin screen so it can grey those inputs out instead of
    letting an edit look like it took effect when the next load will
    overwrite it anyway."""
    fields = {name for name, var in ENV_VARS.items() if os.environ.get(var, "").strip()}
    fields |= {name for name, (var, *_rest) in NUMERIC_ENV_VARS.items() if os.environ.get(var, "").strip()}
    if os.environ.get(EXTRA_CONNECT_ENV, "").strip():
        fields.add("extra_connect")
    if _env_cert_path():
        fields.discard("ca_cert_pem")
        fields.add("verify")
    return sorted(fields)


def apply_env_overrides(config: DbConfig) -> DbConfig:
    """Overlays connection credentials from the environment onto a loaded or
    freshly-submitted config. Always the last step before a DbConfig is
    handed back to a caller (see load_config and db_route's PUT handler), so
    the environment wins regardless of what is on disk or what an admin-page
    edit tried to set."""
    for field, var in ENV_VARS.items():
        value = os.environ.get(var)
        if value is not None and value.strip():
            setattr(config, field, value if field == "password" else value.strip())

    for field, (var, default, low, high) in NUMERIC_ENV_VARS.items():
        raw = os.environ.get(var)
        if raw is not None and raw.strip():
            setattr(config, field, _clamp_int(raw, default, low, high))

    extra_raw = os.environ.get(EXTRA_CONNECT_ENV, "").strip()
    if extra_raw:
        try:
            parsed = json.loads(extra_raw)
        except ValueError:
            parsed = None
        if isinstance(parsed, dict):
            config.extra_connect = {str(k): str(v) for k, v in parsed.items()}

    cert_path = _env_cert_path()
    if cert_path:
        # `verify` already accepts a bare path (see normalize_verify below),
        # so the env-supplied CA cert reuses the exact same code path a
        # hand-typed UNC path does in db_source.py — no changes needed there.
        config.verify = cert_path
        config.ca_cert_pem = ""

    return config


@dataclass
class DbConfig:
    host: str = ""
    port: str = "443"
    user: str = ""
    password: str = ""
    http_scheme: str = "https"
    verify: str = ""
    # The CA certificate itself, pasted or dropped in through the settings
    # screen. Materialized to a file at connect time and used as `verify`,
    # which removes the need for cluster access to mount a ConfigMap just to
    # trust an internal CA — the one thing that previously could not be fixed
    # from the browser. Certificates are public documents, so storing and
    # echoing this is not a disclosure.
    ca_cert_pem: str = ""
    # Identifiers
    table: str = ""
    tail_col: str = ""
    session_col: str = ""
    wow_col: str = ""
    ts_col: str = "timestamp"
    # SQL
    search_sql: str = DEFAULT_SEARCH_SQL
    load_sql: str = DEFAULT_LOAD_SQL
    # Anything else `trino.dbapi.connect` accepts — catalog, schema, timezone,
    # max_attempts, legacy_prepared_statements, http_headers... Free-form on
    # purpose: the image cannot be edited on site, so a deployment needing a
    # connect argument this form never anticipated must still be reachable.
    # These are merged LAST, so they can also override any field above.
    extra_connect: dict[str, str] = field(default_factory=dict)
    # Limits
    max_flight_rows: int = DEFAULT_MAX_FLIGHT_ROWS
    max_search_rows: int = DEFAULT_MAX_SEARCH_ROWS
    query_timeout_sec: int = DEFAULT_QUERY_TIMEOUT_SEC
    updated_at: int | None = None

    @property
    def identifiers(self) -> dict[str, str]:
        return {name: getattr(self, name) for name in IDENTIFIER_FIELDS}

    @property
    def missing(self) -> list[str]:
        """Which required fields are still blank — surfaced in the UI so
        "not configured" says exactly what is missing."""
        required = {
            "host": self.host, "user": self.user,
            "table": self.table, "tail_col": self.tail_col, "session_col": self.session_col,
            "ts_col": self.ts_col, "searchSql": self.search_sql, "loadSql": self.load_sql,
        }
        return [name for name, value in required.items() if not str(value).strip()]

    @property
    def configured(self) -> bool:
        return not self.missing

    def to_json(self, redact: bool = True) -> dict[str, object]:
        return {
            "version": STORE_VERSION,
            "updatedAt": self.updated_at,
            "host": self.host,
            "port": self.port,
            "user": self.user,
            "password": (_REDACTED if self.password else "") if redact else self.password,
            "httpScheme": self.http_scheme,
            "verify": self.verify,
            "caCertPem": self.ca_cert_pem,
            "extraConnect": self.extra_connect,
            "table": self.table,
            "tailColumn": self.tail_col,
            "sessionColumn": self.session_col,
            "wowColumn": self.wow_col,
            "timestampColumn": self.ts_col,
            "searchSql": self.search_sql,
            "loadSql": self.load_sql,
            "maxFlightRows": self.max_flight_rows,
            "maxSearchRows": self.max_search_rows,
            "queryTimeoutSec": self.query_timeout_sec,
            "configured": self.configured,
            "missing": self.missing,
            # Field names (in this JSON's own key spelling) currently pinned by
            # the pod's environment — the admin screen greys these out rather
            # than letting an edit look like it took effect.
            "envManaged": [
                FIELD_TO_JSON_KEY[f] for f in env_managed_fields() if f in FIELD_TO_JSON_KEY
            ],
            "envCertFromPath": _env_cert_path() is not None,
        }


def normalize_verify(raw: str) -> bool | str:
    """Turns the `verify` field into what `trino.dbapi.connect` expects.

    The operator pastes the Python literal they already use, quotes and all —
    `r'\\\\server\\certs\\ca.pem'`. Left as-is that reaches requests as the
    seven-plus characters `r'\\...'`, which is a truthy nonexistent path and
    fails in a way that reads like a certificate problem rather than a typo.
    So the raw-string wrapper is stripped here, and the words true/false are
    converted to real booleans — a bare "false" string would otherwise be
    truthy and silently keep verification ON.
    """
    s = (raw or "").strip()
    if not s:
        return True
    m = re.match(r"^[rRbBuU]{0,2}(['\"])(.*)\1$", s, re.DOTALL)
    if m:
        s = m.group(2)
    lowered = s.strip().lower()
    if lowered in ("true", "1", "yes", "on"):
        return True
    if lowered in ("false", "0", "no", "off"):
        return False
    return s


def _clamp_int(value: object, default: int, low: int, high: int) -> int:
    try:
        n = int(str(value).strip())
    except (TypeError, ValueError):
        return default
    return max(low, min(high, n))


def parse_payload(payload: object, previous: DbConfig | None) -> DbConfig:
    """Validates an admin save. A password left at its masked value means
    "unchanged" rather than "set the password to asterisks"."""
    if not isinstance(payload, dict):
        raise HttpError(400, "INVALID_DB_CONFIG", "Expected a configuration object.")

    def text(key: str, fallback: str = "") -> str:
        value = payload.get(key)
        return str(value).strip() if value is not None else fallback

    password = payload.get("password")
    if password == _REDACTED or password is None:
        password = previous.password if previous else ""

    return DbConfig(
        host=text("host"),
        port=text("port", "443") or "443",
        user=text("user"),
        password=str(password),
        http_scheme=text("httpScheme", "https") or "https",
        # NOT stripped of internal characters — a UNC path is meaningful as typed.
        verify=str(payload.get("verify") or "").strip(),
        ca_cert_pem=str(payload.get("caCertPem") or "").strip(),
        extra_connect={
            str(k): str(v)
            for k, v in (payload.get("extraConnect") or {}).items()
            if str(k).strip()
        },
        table=text("table"),
        tail_col=text("tailColumn"),
        session_col=text("sessionColumn"),
        wow_col=text("wowColumn"),
        ts_col=text("timestampColumn", "timestamp"),
        # Hardcoded, not read from the payload: these two statements are
        # correct for this deployment and are deliberately not editable from
        # anywhere, including a hand-crafted PUT — see the ENV_VARS comment
        # above for the fuller reasoning.
        search_sql=DEFAULT_SEARCH_SQL,
        load_sql=DEFAULT_LOAD_SQL,
        max_flight_rows=_clamp_int(payload.get("maxFlightRows"), DEFAULT_MAX_FLIGHT_ROWS, 1, ABSOLUTE_MAX_FLIGHT_ROWS),
        max_search_rows=_clamp_int(payload.get("maxSearchRows"), DEFAULT_MAX_SEARCH_ROWS, 1, ABSOLUTE_MAX_SEARCH_ROWS),
        query_timeout_sec=_clamp_int(payload.get("queryTimeoutSec"), DEFAULT_QUERY_TIMEOUT_SEC, 5, 3600),
    )


def load_config() -> DbConfig:
    """The saved config, or defaults, with environment-variable credentials
    (see ENV_VARS above) overlaid last. A missing or corrupt file yields an
    unconfigured default rather than raising — the admin page must always be
    openable to write a fresh one, and env-var credentials alone are enough
    to make the app usable even then."""
    try:
        data = json.loads(STORE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return apply_env_overrides(DbConfig())
    if not isinstance(data, dict):
        return apply_env_overrides(DbConfig())
    config = parse_payload(data, None)
    config.password = str(data.get("password") or "")
    config.updated_at = data.get("updatedAt") if isinstance(data.get("updatedAt"), int) else None
    return apply_env_overrides(config)


def save_config(config: DbConfig) -> DbConfig:
    config.updated_at = int(time.time())
    STORE_PATH.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(STORE_PATH.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(config.to_json(redact=False), fh, ensure_ascii=False, indent=2)
        os.replace(tmp, STORE_PATH)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    try:
        os.chmod(STORE_PATH, 0o600)
    except OSError:
        pass
    return config


def coerce_connect_value(raw: str) -> object:
    """Turns an admin-typed connect argument into the type the driver expects.

    The form can only produce strings, but `connect()` wants real types for
    several arguments — `max_attempts` an int, `legacy_prepared_statements` a
    bool. Passing "3" or "false" through as text would either raise or, worse,
    be silently truthy.
    """
    text = (raw or "").strip()
    lowered = text.lower()
    if lowered in ("true", "yes", "on"):
        return True
    if lowered in ("false", "no", "off"):
        return False
    if lowered in ("none", "null"):
        return None
    try:
        return int(text)
    except ValueError:
        pass
    try:
        return float(text)
    except ValueError:
        return text


CA_CERT_HEADER = "-----BEGIN CERTIFICATE-----"


def materialize_ca_cert(pem: str) -> str | None:
    """Writes a pasted certificate to disk and returns its path.

    `requests` wants a file path, not certificate text, so an operator-supplied
    certificate has to land somewhere on disk. Written beside the config, and
    rewritten whenever the content differs, so editing the certificate in the
    settings screen takes effect on the next connection without a restart.
    """
    text = (pem or "").strip()
    if not text:
        return None
    if CA_CERT_HEADER not in text:
        raise HttpError(
            400, "INVALID_CA_CERT",
            "That does not look like a PEM certificate — it must contain "
            f"'{CA_CERT_HEADER}'. A binary .cer (DER) file has to be converted first: "
            "openssl x509 -in cert.cer -inform DER -out ca.pem -outform PEM",
        )

    # Trailing newline matters: OpenSSL rejects a PEM whose final line is not
    # terminated, which is easy to produce by copy-pasting out of a viewer.
    if not text.endswith("\n"):
        text += "\n"

    for directory in (STORE_PATH.parent, Path(tempfile.gettempdir())):
        path = directory / "trino-ca.pem"
        try:
            directory.mkdir(parents=True, exist_ok=True)
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                path.write_text(text, encoding="utf-8")
            return str(path)
        except OSError:
            # The data directory can be read-only depending on how the pod is
            # mounted; the temp directory always works.
            continue

    raise HttpError(500, "CA_CERT_WRITE_FAILED", "Could not write the certificate to disk.")
