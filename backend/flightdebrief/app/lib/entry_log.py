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


# A visit: everything one person does within this long of their first entry is
# one session; the next entry after it starts a new one.
SESSION_SEC = 3600


def _where(e: dict) -> str:
    return (e.get("module") or "?") + (f":{e['platform']}" if e.get("platform") else "")


def _sessions(rows: list[dict]) -> list[dict]:
    """Group oldest-first entries into visits, newest visit first.

    People are told apart by identifier. Attempts by nobody-signed-in carry no
    identity at all, so they group together per hour as one anonymous row —
    the most that can honestly be said about them.
    """
    open_: dict[str, dict] = {}
    out: list[dict] = []
    for e in rows:
        who = e.get("identifier") or ""
        ts = int(e.get("ts") or 0)
        s = open_.get(who)
        if s is None or ts >= s["ts"] + SESSION_SEC:
            s = {
                "ts": ts, "lastTs": ts, "identifier": e.get("identifier"), "name": e.get("name"),
                "modules": [], "entries": 0, "granted": 0, "denied": 0,
                "reason": None, "claims": {},
            }
            open_[who] = s
            out.append(s)
        s["lastTs"] = ts
        s["entries"] += 1
        s["name"] = e.get("name") or s["name"]
        if e.get("granted"):
            s["granted"] += 1
        else:
            s["denied"] += 1
            s["reason"] = e.get("reason")
        where = _where(e)
        if where not in s["modules"]:
            s["modules"].append(where)
        if e.get("claims"):
            s["claims"] = e["claims"]
    out.reverse()
    return out


def entries(module: str | None = None, limit: int = 500, offset: int = 0, view: str = "all") -> dict:
    """Newest first. `view="sessions"` groups them into visits (see _sessions)."""
    rows = [e for e in _all() if module is None or e.get("module") == module]
    if view == "sessions":
        grouped = _sessions(rows)
        return {"total": len(grouped), "entries": grouped[offset: offset + limit]}
    rows.reverse()
    return {"total": len(rows), "entries": rows[offset: offset + limit]}


def attempted_by(modules: list[str], since: int = 0) -> list[dict]:
    """Distinct signed-in people who tried to enter any of `modules` at or
    after `since`, with their latest attempt per module/platform — the admin's
    "people who tried to enter" list."""
    wanted = set(modules)
    latest: dict[str, dict] = {}
    for e in _all():
        who = e.get("identifier")
        if not who or e.get("module") not in wanted or int(e.get("ts") or 0) < since:
            continue
        p = latest.setdefault(who, {"identifier": who, "name": e.get("name"), "lastTs": 0, "attempts": {}})
        p["name"] = e.get("name") or p["name"]
        p["lastTs"] = max(p["lastTs"], int(e.get("ts") or 0))
        where = e["module"] + (f":{e['platform']}" if e.get("platform") else "")
        p["attempts"][where] = {"ts": e.get("ts"), "granted": bool(e.get("granted"))}
    return sorted(latest.values(), key=lambda p: -p["lastTs"])


def stats(days: int = 30, view: str = "all") -> dict:
    """KPIs and a per-day, per-module series for the owner dashboard.

    `view="sessions"` counts visits instead of entries: a visit counts once
    for each module it touched, and as denied only when nothing in it was
    granted.
    """
    if view == "sessions":
        visits = _sessions(_all())
        rows = [
            {"module": m, "granted": s["granted"] > 0, "identifier": s["identifier"], "ts": s["ts"]}
            for s in visits
            for m in dict.fromkeys(w.split(":", 1)[0] for w in s["modules"])
        ]
        total = len(visits)
        granted_total = sum(1 for s in visits if s["granted"])
    else:
        rows = _all()
        total = len(rows)
        granted_total = sum(1 for e in rows if e.get("granted"))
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
        "view": view,
        "total": total,
        "granted": granted_total,
        "denied": total - granted_total,
        "people": len(people),
        "deniedPeople": len(denied_people),
        "perModule": dict(per_module),
        "deniedPerModule": dict(denied_per_module),
        "days": days,
        "series": [{"day": d, **series[d]} for d in sorted(series)],
    }
