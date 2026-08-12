"""
Trino connection settings and the two SQL statements, edited from the
administration screen.

Everything here is runtime configuration on purpose: the app ships to the
closed environment as an image that cannot be edited, so anything that might
need to change — a hostname, a column name, the SQL itself, the row cap — has
to be a form field rather than a line of code. If a query turns out wrong on
site, it is fixed in the browser, not by rebuilding the image.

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
DEFAULT_SEARCH_SQL = """SELECT
    {tail_col}      AS tail_number,
    {session_col}   AS session_id,
    min({ts_col})   AS takeoff_time
FROM {table}
WHERE {tail_col} = :tail_number
  AND {ts_col} BETWEEN CAST(:start_date AS TIMESTAMP) AND CAST(:end_date AS TIMESTAMP)
  AND {wow_col} = FALSE
GROUP BY {tail_col}, {session_col}
ORDER BY {session_col}
LIMIT {search_limit}"""

DEFAULT_LOAD_SQL = """SELECT *
FROM {table}
WHERE {tail_col} = :tail_number
  AND {session_col} = :session_id
ORDER BY {ts_col}
LIMIT {row_limit}"""

# Identifier names the templates may reference.
IDENTIFIER_FIELDS = ("table", "tail_col", "session_col", "wow_col", "ts_col")

_SECRET_RE = re.compile(r"pass|secret|pwd", re.IGNORECASE)
_REDACTED = "********"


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
        search_sql=str(payload.get("searchSql") or "").strip() or DEFAULT_SEARCH_SQL,
        load_sql=str(payload.get("loadSql") or "").strip() or DEFAULT_LOAD_SQL,
        max_flight_rows=_clamp_int(payload.get("maxFlightRows"), DEFAULT_MAX_FLIGHT_ROWS, 1, ABSOLUTE_MAX_FLIGHT_ROWS),
        max_search_rows=_clamp_int(payload.get("maxSearchRows"), DEFAULT_MAX_SEARCH_ROWS, 1, ABSOLUTE_MAX_SEARCH_ROWS),
        query_timeout_sec=_clamp_int(payload.get("queryTimeoutSec"), DEFAULT_QUERY_TIMEOUT_SEC, 5, 3600),
    )


def load_config() -> DbConfig:
    """The saved config, or defaults. A missing or corrupt file yields an
    unconfigured default rather than raising — the admin page must always be
    openable to write a fresh one."""
    try:
        data = json.loads(STORE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return DbConfig()
    if not isinstance(data, dict):
        return DbConfig()
    config = parse_payload(data, None)
    config.password = str(data.get("password") or "")
    config.updated_at = data.get("updatedAt") if isinstance(data.get("updatedAt"), int) else None
    return config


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
