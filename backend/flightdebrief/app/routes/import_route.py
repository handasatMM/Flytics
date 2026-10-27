"""POST /api/flightdebrief/import, ported from
backend/flightdebrief/src/routes/importRoute.ts."""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, UploadFile
from starlette.concurrency import run_in_threadpool

from app.lib import load_progress
from app.lib.auth import Identity, require_module, require_platform_access
from app.lib.build_flight_bundle import build_flight_bundle
from app.lib.column_mapping_store import load_mapping
from app.lib.http_error import HttpError
from app.lib.parse_flights_from_csv import parse_flights_from_csv
from app.lib.platform_ids import DEFAULT_PLATFORM, PLATFORM_IDS, normalize_platform_id
from app.routes.mapping_route import parse_mapping_form_field

_ALLOWED_ENCODINGS = ["auto", "utf-8", "windows-1255", "windows-1252", "iso-8859-8"]
_ALLOWED_PLATFORM_TYPES = list(PLATFORM_IDS)
_MAX_FILE_SIZE = 200 * 1024 * 1024

router = APIRouter()


@router.post("/api/flightdebrief/import")
async def import_flights(
    file: UploadFile | None = File(None),
    encoding: str = Form("auto"),
    platformType: str | None = Form(None),
    # Explicit column wiring as a JSON string. Precedence is: this field, then
    # the mapping saved on the server, then auto-matching. `useSavedMapping=false`
    # forces auto-matching even when one is saved — that's what the mapping
    # screen's "detect again" path relies on.
    mapping: str | None = Form(None),
    useSavedMapping: bool = Form(True),
    # Same purpose as on /db/load: lets the loading screen report which stage
    # is really running. Optional - omit it and the import behaves identically.
    loadId: str | None = Form(None),
    identity: Identity = Depends(require_module("flightdebrief")),
) -> dict[str, object]:
    if file is None:
        raise HttpError(400, "NO_FILE", 'No file uploaded — expected a multipart "file" field.')

    if encoding not in _ALLOWED_ENCODINGS:
        raise HttpError(
            400,
            "INVALID_ENCODING",
            f'Unknown encoding "{encoding}". Expected one of: {", ".join(_ALLOWED_ENCODINGS)}.',
        )

    # A stale cached page may still send a pre-rename id (see platform_ids.py).
    if platformType is not None:
        platformType = str(normalize_platform_id(platformType))
    if platformType is not None and platformType not in _ALLOWED_PLATFORM_TYPES:
        raise HttpError(
            400,
            "INVALID_PLATFORM_TYPE",
            f'Unknown platformType "{platformType}". Expected one of: {", ".join(_ALLOWED_PLATFORM_TYPES)}.',
        )
    # The platform whose mapping this import uses — the same default as below —
    # so leaving the field out is not a way around the check.
    require_platform_access(identity, platformType or DEFAULT_PLATFORM)

    data = await file.read()
    if len(data) > _MAX_FILE_SIZE:
        raise HttpError(413, "FILE_TOO_LARGE", "File too large — the limit is 200MB.")

    saved_mapping = parse_mapping_form_field(mapping)
    if saved_mapping is None and useSavedMapping:
        saved_mapping = load_mapping(platformType or DEFAULT_PLATFORM)

    # Parsing a large CSV and building every flight's stats bundle is real CPU
    # work that can run for a while — done directly on the event loop, it
    # blocks every other request this pod has to answer (including OpenShift's
    # own readiness probe) for the whole duration. run_in_threadpool moves it
    # to a worker thread so the pod stays responsive to everything else while
    # a big upload is being processed.
    def _parse_and_build() -> dict[str, object]:
        load_progress.set_stage(loadId, load_progress.PARSE)
        result = parse_flights_from_csv(
            data, file.filename or "upload.csv", encoding, platformType, saved_mapping
        )
        load_progress.set_stage(loadId, load_progress.STATS)
        bundles = [build_flight_bundle(f) for f in result.flights]
        load_progress.set_stage(loadId, load_progress.SENDING)
        return {
            "fileName": file.filename or "upload.csv",
            "encodingUsed": result.encodingUsed,
            "mappingSource": "saved" if saved_mapping is not None else "auto",
            "flights": bundles,
        }

    return await run_in_threadpool(_parse_and_build)
