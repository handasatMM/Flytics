"""POST /api/flightdebrief/import, ported from
backend/flightdebrief/src/routes/importRoute.ts."""

from __future__ import annotations

from fastapi import APIRouter, File, Form, UploadFile

from app.lib.build_flight_bundle import build_flight_bundle
from app.lib.http_error import HttpError
from app.lib.parse_flights_from_csv import parse_flights_from_csv

_ALLOWED_ENCODINGS = ["auto", "utf-8", "windows-1255", "windows-1252", "iso-8859-8"]
_ALLOWED_PLATFORM_TYPES = ["fixedWing", "rotary", "jet"]
_MAX_FILE_SIZE = 200 * 1024 * 1024

router = APIRouter()


@router.post("/api/flightdebrief/import")
async def import_flights(
    file: UploadFile | None = File(None),
    encoding: str = Form("auto"),
    platformType: str | None = Form(None),
) -> dict[str, object]:
    if file is None:
        raise HttpError(400, "NO_FILE", 'No file uploaded — expected a multipart "file" field.')

    if encoding not in _ALLOWED_ENCODINGS:
        raise HttpError(
            400,
            "INVALID_ENCODING",
            f'Unknown encoding "{encoding}". Expected one of: {", ".join(_ALLOWED_ENCODINGS)}.',
        )

    if platformType is not None and platformType not in _ALLOWED_PLATFORM_TYPES:
        raise HttpError(
            400,
            "INVALID_PLATFORM_TYPE",
            f'Unknown platformType "{platformType}". Expected one of: {", ".join(_ALLOWED_PLATFORM_TYPES)}.',
        )

    data = await file.read()
    if len(data) > _MAX_FILE_SIZE:
        raise HttpError(413, "FILE_TOO_LARGE", "File too large — the limit is 200MB.")

    result = parse_flights_from_csv(data, file.filename or "upload.csv", encoding, platformType)

    return {
        "fileName": file.filename or "upload.csv",
        "encodingUsed": result.encodingUsed,
        "flights": [build_flight_bundle(f) for f in result.flights],
    }
