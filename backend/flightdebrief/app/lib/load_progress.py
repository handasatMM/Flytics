"""Where a flight load has actually got to, so the browser can say so.

A load is one request that takes tens of seconds, and the server already knows
precisely which stage it is in — it prints exactly that to the log. This makes
the same fact readable by the client instead of only by whoever is tailing the
pod.

It is a plain in-memory dict. No database, no queue, no broker: the thing being
tracked lives for under a minute, matters to exactly one browser tab, and is
worthless the moment the load finishes. Anything more durable would be more
machinery than the problem has.

Two deliberate properties:

  Reporting never fails a load. Every write is wrapped by the caller's own
  `try` or is incapable of raising, because a flight that loaded perfectly well
  must not be lost to a bookkeeping error.

  Entries expire. A load that crashes between its first stage and its last
  would otherwise sit in the dict forever, so every write sweeps anything older
  than TTL_SEC, and the dict is capped.

Multiple replicas: a poll that lands on a different pod than the one doing the
work simply finds nothing, and the client falls back to showing no stage at
all. That is the correct failure - it reports less, never something untrue.
"""

from __future__ import annotations

import threading
import time

# Stage identifiers. The frontend maps these to Hebrew; keeping them as codes
# means the wording can change without touching the backend.
QUERY = "query"
PARSE = "parse"
STATS = "stats"
SENDING = "sending"

# Long enough to cover a slow load, short enough that abandoned entries clear
# themselves well before anyone notices.
TTL_SEC = 300.0
MAX_ENTRIES = 64

_lock = threading.Lock()
_entries: dict[str, dict] = {}


def _sweep_locked(now: float) -> None:
    stale = [k for k, v in _entries.items() if now - v["at"] > TTL_SEC]
    for k in stale:
        _entries.pop(k, None)
    # Hard cap as well as a TTL: a burst of loads that all die early would
    # otherwise grow this unbounded within the TTL window.
    if len(_entries) > MAX_ENTRIES:
        for k, _ in sorted(_entries.items(), key=lambda kv: kv[1]["at"])[: len(_entries) - MAX_ENTRIES]:
            _entries.pop(k, None)


def set_stage(load_id: str | None, stage: str, **detail) -> None:
    """Record that `load_id` is now in `stage`. Safe to call with no id."""
    if not load_id:
        return
    now = time.time()
    with _lock:
        _sweep_locked(now)
        entry = _entries.get(load_id) or {"startedAt": now}
        entry.update(detail)
        entry["stage"] = stage
        entry["at"] = now
        _entries[load_id] = entry


def get(load_id: str) -> dict | None:
    if not load_id:
        return None
    now = time.time()
    with _lock:
        _sweep_locked(now)
        entry = _entries.get(load_id)
        if entry is None:
            return None
        return {
            "stage": entry.get("stage"),
            "rowsFetched": entry.get("rowsFetched"),
            "elapsedSec": round(now - entry.get("startedAt", now), 1),
        }


def clear(load_id: str | None) -> None:
    """Drop the entry once the response is on its way out."""
    if not load_id:
        return
    with _lock:
        _entries.pop(load_id, None)
