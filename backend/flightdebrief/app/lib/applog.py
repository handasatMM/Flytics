"""
Tiny structured print-based logger, so `oc logs deployment/flytics-app -f`
gives a live, readable narrative of what the pod is doing while someone uses
the app — not just uvicorn's own bare access-log line, and not just the one
route (db/load) that happened to get ad hoc timing prints first.

Deliberately plain print(), not the stdlib logging module: matches this
codebase's existing convention (server.py's own unhandled-exception print
predates this file), and needs zero configuration to work under uvicorn.
Requires PYTHONUNBUFFERED=1 (see the Dockerfile) to actually appear
live rather than sitting in a buffer.
"""

from __future__ import annotations

import time


def log(tag: str, message: str) -> None:
    ms = int(time.time() * 1000) % 1000
    ts = f"{time.strftime('%H:%M:%S', time.localtime())}.{ms:03d}"
    line = f"[{ts}] [{tag}] {message}"
    try:
        print(line, flush=True)
    except UnicodeEncodeError:
        # A console that can't show Hebrew (a Windows dev shell) must not turn
        # a log line into a failed request.
        print(line.encode("ascii", "backslashreplace").decode("ascii"), flush=True)
