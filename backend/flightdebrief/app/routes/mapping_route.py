"""
Column-mapping endpoints — the backing API for the mapping screen.

  GET  /api/flightdebrief/roles           what the app needs (the wiring's left side)
  GET  /api/flightdebrief/column-mapping  the saved wiring, if any
  PUT  /api/flightdebrief/column-mapping  save the wiring (validated one-to-one)
  POST /api/flightdebrief/profile         a file's columns + auto-proposals (the right side)
"""

from __future__ import annotations

import json

from fastapi import APIRouter, Body, File, Form, UploadFile

from app.lib.column_mapping_store import clear_mapping, load_mapping, parse_mapping_payload, save_mapping
from app.lib.fd_roles import FLIGHTDEBRIEF_ROLES
from app.lib.http_error import HttpError
from app.lib.parse_flights_from_csv import profile_csv

router = APIRouter()

# The profile endpoint only ever reads headers plus a sample, but it still has
# to receive the whole upload, so it carries the same ceiling as the import.
_MAX_FILE_SIZE = 200 * 1024 * 1024


def _role_json(role) -> dict[str, object]:
    return {
        "id": role.id,
        "label": role.label,
        "dataType": role.data_type,
        "required": role.required,
        "unit": role.unit,
        "description": role.description,
        "synonyms": role.synonyms,
    }


@router.get("/api/flightdebrief/roles")
async def get_roles() -> dict[str, object]:
    """Every role the app can consume, in registry order — the mapping screen
    renders one row per entry."""
    return {"roles": [_role_json(r) for r in FLIGHTDEBRIEF_ROLES]}


@router.get("/api/flightdebrief/column-mapping")
async def get_column_mapping() -> dict[str, object]:
    mapping = load_mapping()
    return {"mapping": mapping.to_json() if mapping else None}


@router.put("/api/flightdebrief/column-mapping")
async def put_column_mapping(payload: dict = Body(...)) -> dict[str, object]:
    saved = save_mapping(parse_mapping_payload(payload))
    return {"mapping": saved.to_json()}


@router.delete("/api/flightdebrief/column-mapping")
async def delete_column_mapping() -> dict[str, object]:
    """Forgets the saved wiring. The next upload falls back to auto-matching
    and the mapping screen opens again."""
    return {"cleared": clear_mapping(), "mapping": None}


@router.post("/api/flightdebrief/profile")
async def profile_upload(
    file: UploadFile | None = File(None),
    encoding: str = Form("auto"),
) -> dict[str, object]:
    """Inspects an uploaded file without importing it: returns its headers,
    each column's detected type and examples, the auto-proposed role for each,
    and whatever mapping is already saved — everything the screen needs to
    show a pre-filled, editable wiring."""
    if file is None:
        raise HttpError(400, "NO_FILE", 'No file uploaded — expected a multipart "file" field.')

    data = await file.read()
    if len(data) > _MAX_FILE_SIZE:
        raise HttpError(413, "FILE_TOO_LARGE", "File too large — the limit is 200MB.")

    result = profile_csv(data, encoding)
    proposal_by_column = {p.column: p for p in result.proposals}
    saved = load_mapping()

    columns = []
    for profile in result.profiles:
        proposal = proposal_by_column.get(profile.name)
        columns.append(
            {
                "name": profile.name,
                "inferredType": profile.inferred_type,
                "examples": profile.examples,
                "nonNullCount": profile.non_null_count,
                "uniqueValues": profile.unique_values,
                "numericRange": profile.numeric_range,
                "proposedRoleId": proposal.role_id if proposal else None,
                "confidence": proposal.confidence if proposal else 0.0,
            }
        )

    return {
        "fileName": file.filename or "upload.csv",
        "encodingUsed": result.encodingUsed,
        "rowCount": result.row_count,
        "headers": result.headers,
        "columns": columns,
        "roles": [_role_json(r) for r in FLIGHTDEBRIEF_ROLES],
        "savedMapping": saved.to_json() if saved else None,
    }


def parse_mapping_form_field(raw: str | None):
    """Decodes the optional `mapping` field of an import request.

    Shared with import_route so both paths validate identically — an override
    sent with an upload gets the same one-to-one checks as one being saved.
    """
    if raw is None or raw.strip() == "":
        return None
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HttpError(400, "INVALID_MAPPING", f"mapping field is not valid JSON: {exc.msg}") from exc
    return parse_mapping_payload(payload)
