"""FastAPI app entry point, ported from backend/flightdebrief/src/server.ts."""

from __future__ import annotations

import os
import time
import traceback

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import ORJSONResponse

from app.lib.applog import log
from app.lib.http_error import HttpError
from app.routes.analytics_config_route import router as analytics_config_router
from app.routes.auth_route import router as auth_router
from app.routes.db_route import router as db_router
from app.routes.demo_route import router as demo_router
from app.routes.import_route import router as import_router
from app.routes.map_config_route import router as map_config_router
from app.routes.mapping_route import router as mapping_router
from app.routes.report_route import router as report_router
from app.routes.satcom_route import router as satcom_router
from app.routes.splash_route import router as splash_router
from app.routes.towers_route import router as towers_router

PORT = int(os.environ.get("PORT", "8787"))

# ORJSONResponse serializes NaN/Infinity/-Infinity as `null`, matching JS
# `JSON.stringify`'s behavior — the stdlib `json` module emits invalid-JSON
# `NaN`/`Infinity` tokens instead, which would silently break the frontend.
app = FastAPI(default_response_class=ORJSONResponse)


# One line per request, live in `oc logs -f deployment/flytics-app` — method,
# path, status, and total time, for every /api/flightdebrief/* and
# /mlapi/* call the pod handles, not just the routes that happened to get
# their own ad hoc timing prints. Route-specific handlers (db_route.py's
# db/load breakdown, for one) still log their own internal stage timing
# under this same one-line summary, for when THIS number needs explaining
# further.
@app.middleware("http")
async def log_requests(request: Request, call_next):
    start = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        elapsed = time.perf_counter() - start
        log("request", f"{request.method} {request.url.path} -> UNHANDLED EXCEPTION ({elapsed:.2f}s)")
        raise
    elapsed = time.perf_counter() - start
    log("request", f"{request.method} {request.url.path} -> {response.status_code} ({elapsed:.2f}s)")
    return response


# Stamped into the image at build time (see the Dockerfile). Without it there
# is no way to tell which build a running pod is, which turned "is that fix
# deployed?" into guesswork more than once.
BUILD_VERSION = os.environ.get("FLYTICS_BUILD", "dev")


@app.get("/health")
async def health() -> dict[str, object]:
    return {"ok": True, "build": BUILD_VERSION}


@app.get("/api/flightdebrief/build")
async def build_info() -> dict[str, object]:
    return {"build": BUILD_VERSION}


# Registered first so the sign-in endpoints exist even if a later router
# fails to import - locking everyone out of the admin screen because an
# unrelated feature broke would be a bad failure mode.
app.include_router(auth_router)
app.include_router(import_router)
app.include_router(mapping_router)
app.include_router(db_router)
app.include_router(demo_router)
app.include_router(report_router)
app.include_router(map_config_router)
app.include_router(analytics_config_router)
app.include_router(towers_router)
app.include_router(splash_router)
app.include_router(satcom_router)


@app.exception_handler(HttpError)
async def http_error_handler(request: Request, exc: HttpError) -> ORJSONResponse:
    # A "normal" rejection (bad input, not configured, etc) — logged as one
    # line, not a traceback, so it doesn't read as a crash while it's live in
    # the log alongside everything else.
    log("error", f"{request.method} {request.url.path} -> {exc.status} {exc.code}: {exc.message}")
    body = {"error": {"code": exc.code, "message": exc.message, **(exc.extra or {})}}
    return ORJSONResponse(status_code=exc.status, content=body)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> ORJSONResponse:
    # The full traceback, not just repr(exc) — this is the one case where
    # the log line has to be enough to diagnose from on its own, since
    # whatever crashed can't add more context after the fact.
    log("error", f"{request.method} {request.url.path} -> UNHANDLED {exc!r}\n{traceback.format_exc()}")
    body = {"error": {"code": "INTERNAL_ERROR", "message": "Internal server error."}}
    return ORJSONResponse(status_code=500, content=body)


if __name__ == "__main__":
    print(f"Flight Debrief backend listening on http://localhost:{PORT}")
    uvicorn.run("app.server:app", host="0.0.0.0", port=PORT, reload=True)
