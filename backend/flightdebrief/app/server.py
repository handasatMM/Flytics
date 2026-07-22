"""FastAPI app entry point, ported from backend/flightdebrief/src/server.ts."""

from __future__ import annotations

import os

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import ORJSONResponse

from app.lib.http_error import HttpError
from app.routes.demo_route import router as demo_router
from app.routes.import_route import router as import_router
from app.routes.report_route import router as report_router

PORT = int(os.environ.get("PORT", "8787"))

# ORJSONResponse serializes NaN/Infinity/-Infinity as `null`, matching JS
# `JSON.stringify`'s behavior — the stdlib `json` module emits invalid-JSON
# `NaN`/`Infinity` tokens instead, which would silently break the frontend.
app = FastAPI(default_response_class=ORJSONResponse)


@app.get("/health")
async def health() -> dict[str, bool]:
    return {"ok": True}


app.include_router(import_router)
app.include_router(demo_router)
app.include_router(report_router)


@app.exception_handler(HttpError)
async def http_error_handler(_request: Request, exc: HttpError) -> ORJSONResponse:
    body = {"error": {"code": exc.code, "message": exc.message, **(exc.extra or {})}}
    return ORJSONResponse(status_code=exc.status, content=body)


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception) -> ORJSONResponse:
    print(f"Unhandled error: {exc!r}")
    body = {"error": {"code": "INTERNAL_ERROR", "message": "Internal server error."}}
    return ORJSONResponse(status_code=500, content=body)


if __name__ == "__main__":
    print(f"Flight Debrief backend listening on http://localhost:{PORT}")
    uvicorn.run("app.server:app", host="0.0.0.0", port=PORT, reload=True)
