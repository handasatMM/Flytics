"""FastAPI app entry point for the ML microservice — structured like
backend/flightdebrief/app/server.py (stateless, ORJSONResponse, one
exception-handler pattern), but scoped to satcom/supernova ML endpoints."""

from __future__ import annotations

import os

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import ORJSONResponse

from app.lib.http_error import HttpError
from app.routes.satcom_insights_route import router as satcom_insights_router
from app.routes.supernova_clusters_route import router as supernova_clusters_router
from app.routes.supernova_insights_route import router as supernova_insights_router

PORT = int(os.environ.get("PORT", "8789"))

# ORJSONResponse serializes NaN/Infinity/-Infinity as `null`, matching JS
# `JSON.stringify`'s behavior — the stdlib `json` module emits invalid-JSON
# `NaN`/`Infinity` tokens instead, which would silently break the frontend.
app = FastAPI(default_response_class=ORJSONResponse)


@app.get("/health")
async def health() -> dict[str, bool]:
    return {"ok": True}


app.include_router(satcom_insights_router)
app.include_router(supernova_clusters_router)
app.include_router(supernova_insights_router)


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
    print(f"ML backend listening on http://localhost:{PORT}")
    uvicorn.run("app.server:app", host="0.0.0.0", port=PORT, reload=True)
