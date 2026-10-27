"""Every attempt to enter a module, granted or denied, kept forever.

One JSON object per line, appended — never rewritten, never trimmed — so the
owner's access dashboard can show the full history with every SSO claim the
person arrived with. Lives next to the grants on the persistent volume
(FLIGHTDEBRIEF_ENTRY_LOG_PATH overrides the location).

Reads scan the whole file. At one line per module entry that stays small for
years; the routes that read it are sync so the scan runs in FastAPI's thread
pool instead of blocking the event loop.
"""

from __future__ import annotations

import json
import os
import threading
import time
from collections import Counter, defaultdict
from pathlib import Path

_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "entry_log.jsonl"
LOG_PATH = Path(os.environ.get("FLIGHTDEBRIEF_ENTRY_LOG_PATH", _DEFAULT_PATH))

_lock = threading.Lock()


def append(
    module: str,
    granted: bool,
    identifier: str | None,
    name: str | None,
    claims: dict | None,
    platform: str | None = None,
    reason: str | None = None,
) -> None:
    entry = {
        "ts": int(time.time()),
        "module": module,
        "platform": platform,
        "granted": granted,
        "identifier": identifier,
        "name": name,
        "reason": reason,
        "claims": claims or {},
    }
    line = json.dumps(entry, ensure_ascii=False) + "\n"
    with _lock:
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        with LOG_PATH.open("a", encoding="utf-8") as fh:
            fh.write(line)


def _all() -> list[dict]:
    try:
        text = LOG_PATH.read_text(encoding="utf-8")
    except OSError:
        return []
    out = []
    for line in text.splitlines():
        try:
            e = json.loads(line)
        except ValueError:
            continue  # a torn last line from a crash mid-append
        if isinstance(e, dict):
            out.append(e)
    return out


def entries(module: str | None = None, limit: int = 500, offset: int = 0) -> dict:
    """Newest first."""
    rows = [e for e in reversed(_all()) if module is None or e.get("module") == module]
    return {"total": len(rows), "entries": rows[offset: offset + limit]}


def attempted_by(modules: list[str]) -> list[dict]:
    """Distinct signed-in people who tried to enter any of `modules`, with
    their latest attempt per module/platform — the admin's "people who tried
    to enter" list."""
    wanted = set(modules)
    latest: dict[str, dict] = {}
    for e in _all():
        who = e.get("identifier")
        if not who or e.get("module") not in wanted:
            continue
        p = latest.setdefault(who, {"identifier": who, "name": e.get("name"), "lastTs": 0, "attempts": {}})
        p["name"] = e.get("name") or p["name"]
        p["lastTs"] = max(p["lastTs"], int(e.get("ts") or 0))
        where = e["module"] + (f":{e['platform']}" if e.get("platform") else "")
        p["attempts"][where] = {"ts": e.get("ts"), "granted": bool(e.get("granted"))}
    return sorted(latest.values(), key=lambda p: -p["lastTs"])


def stats(days: int = 30) -> dict:
    """KPIs and a per-day, per-module series for the owner dashboard."""
    rows = _all()
    since = int(time.time()) - days * 86400
    per_module = Counter()
    denied_per_module = Counter()
    people = set()
    denied_people = set()
    series: dict[str, Counter] = defaultdict(Counter)
    for e in rows:
        m = e.get("module") or "?"
        per_module[m] += 1
        if not e.get("granted"):
            denied_per_module[m] += 1
            if e.get("identifier"):
                denied_people.add(e["identifier"])
        if e.get("identifier"):
            people.add(e["identifier"])
        ts = int(e.get("ts") or 0)
        if ts >= since:
            day = time.strftime("%Y-%m-%d", time.localtime(ts))
            series[day][m] += 1
    return {
        "total": len(rows),
        "granted": len(rows) - sum(denied_per_module.values()),
        "denied": sum(denied_per_module.values()),
        "people": len(people),
        "deniedPeople": len(denied_people),
        "perModule": dict(per_module),
        "deniedPerModule": dict(denied_per_module),
        "days": days,
        "series": [{"day": d, **series[d]} for d in sorted(series)],
    }
