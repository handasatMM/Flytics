"""
Matomo analytics settings, edited from the administration screen.

Runtime configuration for the same reason the database settings are: the app
ships to the closed environment as an image nobody can edit, and the Matomo
server does not exist yet at build time. Its URL and site id are typed into the
settings screen once and persist across image updates, next to the column
mapping and database config under data/.

Nothing here is a secret. A Matomo base URL and site id are visible in every
tracking request the browser makes anyway, which is why the GET endpoint is
open — every visitor's browser has to read this to start tracking at all.

Note `track_admin`, which defaults to FALSE. The settings screen is unlisted,
and sending its URL to an analytics server would publish the one thing that is
meant to stay unlisted — into a system whose whole purpose is to keep and
display a list of URLs.
"""

from __future__ import annotations

import json
import os
import re
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

from app.lib.http_error import HttpError

STORE_VERSION = 1

_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "analytics_config.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_ANALYTICS_PATH", _DEFAULT_PATH))

# Matomo's own defaults. Exposed as fields anyway because an install behind a
# reverse proxy, or one that renamed these to dodge ad blockers, serves them
# from somewhere else — and that could not be fixed without a rebuild.
DEFAULT_SCRIPT_PATH = "matomo.js"
DEFAULT_TRACKER_PATH = "matomo.php"

# Upper bound on the heartbeat timer. Matomo pings every N seconds to measure
# time-on-page; anything under 5s is a pointless load on the server and a
# runaway value would be indistinguishable from a broken deployment.
MIN_HEARTBEAT_SEC = 5
MAX_HEARTBEAT_SEC = 300

_SITE_ID_RE = re.compile(r"^\d+$")


@dataclass
class AnalyticsConfig:
    enabled: bool = False
    base_url: str = ""
    site_id: str = ""
    script_path: str = DEFAULT_SCRIPT_PATH
    tracker_path: str = DEFAULT_TRACKER_PATH
    # Off by default — see the module docstring.
    track_admin: bool = False
    # Matomo's cookieless mode. Visitors are counted heuristically instead of
    # by cookie, which removes the consent question entirely. Worth having as a
    # switch because it is a policy decision, not a technical one.
    cookies_disabled: bool = False
    respect_dnt: bool = True
    # 0 disables the heartbeat entirely (Matomo's own default).
    heartbeat_sec: int = 0
    # Extra `_paq.push([...])` lines, one JSON array per line, applied after
    # everything above. The escape hatch for whatever this form did not
    # anticipate — setUserId, setCustomDimension, setDomains, a proxy tracker
    # URL — without needing a new field and a new image.
    custom_paq: str = ""
    updated_at: int | None = None

    @property
    def missing(self) -> list[str]:
        """Which required fields are still blank, so "not configured" can say
        exactly what is missing rather than just refusing."""
        required = {"baseUrl": self.base_url, "siteId": self.site_id}
        return [name for name, value in required.items() if not str(value).strip()]

    @property
    def configured(self) -> bool:
        return not self.missing

    @property
    def active(self) -> bool:
        """Whether the browser should actually load the tracker."""
        return self.enabled and self.configured

    def to_json(self) -> dict[str, object]:
        return {
            "version": STORE_VERSION,
            "updatedAt": self.updated_at,
            "enabled": self.enabled,
            "baseUrl": self.base_url,
            "siteId": self.site_id,
            "scriptPath": self.script_path,
            "trackerPath": self.tracker_path,
            "trackAdmin": self.track_admin,
            "cookiesDisabled": self.cookies_disabled,
            "respectDnt": self.respect_dnt,
            "heartbeatSec": self.heartbeat_sec,
            "customPaq": self.custom_paq,
            "configured": self.configured,
            "active": self.active,
            "missing": self.missing,
        }


def normalize_base_url(raw: str) -> str:
    """Turns whatever the operator typed into a URL the tracker can build on.

    Accepts `matomo.example.local`, `https://matomo.example.local`, and
    `https://matomo.example.local/matomo/` alike, and always returns a value
    ending in `/` — the tracker appends `matomo.js` and `matomo.php` directly,
    so a missing slash silently produces `...localmatomo.js` and a tracker that
    404s with no obvious cause.
    """
    s = (raw or "").strip()
    if not s:
        return ""
    # A bare host is the most likely thing to be typed, and defaulting it to
    # https matches how the app itself is served. An http Matomo behind an
    # https app is blocked by the browser as mixed content, so guessing http
    # here would produce a tracker that silently never loads.
    if not re.match(r"^https?://", s, re.IGNORECASE):
        s = "https://" + s.lstrip("/")
    return s if s.endswith("/") else s + "/"


def _as_bool(value: object, default: bool) -> bool:
    if isinstance(value, bool):
        return value
    if value is None:
        return default
    text = str(value).strip().lower()
    if text in ("true", "1", "yes", "on"):
        return True
    if text in ("false", "0", "no", "off"):
        return False
    return default


def _clean_path(value: object, default: str) -> str:
    """A path relative to the base URL — leading slashes stripped so it can be
    concatenated without producing a double slash or escaping to the host root."""
    s = str(value or "").strip().lstrip("/")
    return s or default


def parse_payload(payload: object, previous: AnalyticsConfig | None) -> AnalyticsConfig:
    """Validates an incoming settings save.

    Rejects rather than repairs the two fields that decide whether tracking
    works at all: a bad URL or site id saved silently would leave the screen
    showing a green "saved" over a tracker that never sends anything.
    """
    if not isinstance(payload, dict):
        raise HttpError(400, "INVALID_ANALYTICS", "Expected an analytics settings object.")

    prev = previous or AnalyticsConfig()

    base_url = normalize_base_url(str(payload.get("baseUrl", prev.base_url)))
    site_id = str(payload.get("siteId", prev.site_id) or "").strip()
    enabled = _as_bool(payload.get("enabled"), prev.enabled)

    if site_id and not _SITE_ID_RE.match(site_id):
        raise HttpError(
            400,
            "INVALID_ANALYTICS",
            f'Site ID must be a number — Matomo numbers its sites from 1. Got "{site_id}".',
            {"field": "siteId"},
        )

    # Only blocks TURNING IT ON with incomplete settings. A half-filled form can
    # still be saved and come back to, which is the normal way of working when
    # the Matomo server is not up yet.
    if enabled:
        if not base_url:
            raise HttpError(400, "INVALID_ANALYTICS", "A Matomo URL is required to enable tracking.", {"field": "baseUrl"})
        if not site_id:
            raise HttpError(400, "INVALID_ANALYTICS", "A site ID is required to enable tracking.", {"field": "siteId"})

    heartbeat = payload.get("heartbeatSec", prev.heartbeat_sec)
    try:
        heartbeat_sec = int(str(heartbeat).strip() or 0)
    except (TypeError, ValueError):
        heartbeat_sec = 0
    if heartbeat_sec > 0:
        heartbeat_sec = max(MIN_HEARTBEAT_SEC, min(MAX_HEARTBEAT_SEC, heartbeat_sec))
    else:
        heartbeat_sec = 0

    return AnalyticsConfig(
        enabled=enabled,
        base_url=base_url,
        site_id=site_id,
        script_path=_clean_path(payload.get("scriptPath", prev.script_path), DEFAULT_SCRIPT_PATH),
        tracker_path=_clean_path(payload.get("trackerPath", prev.tracker_path), DEFAULT_TRACKER_PATH),
        track_admin=_as_bool(payload.get("trackAdmin"), prev.track_admin),
        cookies_disabled=_as_bool(payload.get("cookiesDisabled"), prev.cookies_disabled),
        respect_dnt=_as_bool(payload.get("respectDnt"), prev.respect_dnt),
        heartbeat_sec=heartbeat_sec,
        custom_paq=str(payload.get("customPaq", prev.custom_paq) or ""),
    )


def load_config() -> AnalyticsConfig:
    """The saved settings, or defaults (tracking off) if nothing is saved.

    Never raises. A corrupt or unreadable file means analytics stays off, which
    is the correct failure direction: a broken settings file must not be able to
    take down the app it is only meant to measure.
    """
    try:
        data = json.loads(STORE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return AnalyticsConfig()
    if not isinstance(data, dict):
        return AnalyticsConfig()

    try:
        config = parse_payload(data, AnalyticsConfig())
    except HttpError:
        # A file written by a future/older build whose values this one rejects.
        return AnalyticsConfig()
    config.updated_at = data.get("updatedAt") if isinstance(data.get("updatedAt"), int) else None
    return config


def save_config(config: AnalyticsConfig) -> AnalyticsConfig:
    config.updated_at = int(time.time())
    STORE_PATH.parent.mkdir(parents=True, exist_ok=True)

    # Same atomic write as the other stores: a temp file in the same directory
    # then os.replace, so an interrupted write cannot leave a truncated config
    # that reads back as "tracking off" on the next start.
    fd, tmp_path = tempfile.mkstemp(dir=str(STORE_PATH.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(config.to_json(), fh, ensure_ascii=False, indent=2)
        os.replace(tmp_path, STORE_PATH)
    except BaseException:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise

    return config
