"""
Column-mapping endpoints — the backing API for the mapping screen.

  GET  /api/flightdebrief/roles                what the app needs (the wiring's left side)
  GET  /api/flightdebrief/column-mapping        the saved wiring, if any
  PUT  /api/flightdebrief/column-mapping        save the wiring (validated one-to-one)
  GET  /api/flightdebrief/column-display-names  saved Hebrew label per raw column name, if any
  PUT  /api/flightdebrief/column-display-names  save them (many-to-one, no uniqueness constraint)
  GET  /api/flightdebrief/column-thresholds     saved min/max per role, if any
  PUT  /api/flightdebrief/column-thresholds     save them
  GET  /api/flightdebrief/column-codebook       saved raw-value -> label translations per role, if any
  PUT  /api/flightdebrief/column-codebook       save them
  POST /api/flightdebrief/profile               a file's columns + auto-proposals (the right side)
"""

from __future__ import annotations

import json
from typing import get_args

from fastapi import APIRouter, Body, Depends, File, Form, Query, UploadFile

from app.lib.column_codebook_store import SavedCodebook, load_codebook, save_codebook
from app.lib.auth import (
    Identity, require_dictionary_access, require_dictionary_role, require_owner,
)
from app.lib.column_display_names_store import SavedDisplayNames, load_display_names, save_display_names
from app.lib.column_mapping_store import clear_mapping, load_mapping, parse_mapping_payload, save_mapping
from app.lib.column_sample_store import SavedColumnSample, save_column_sample
from app.lib.column_thresholds_store import SavedThresholds, load_thresholds, save_thresholds
from app.lib.fd_roles import FLIGHTDEBRIEF_ROLES
from app.lib.fd_types import PlatformType
from app.lib.http_error import HttpError
from app.lib.parse_flights_from_csv import profile_csv
from app.lib.platform_ids import DEFAULT_PLATFORM, normalize_platform_id

router = APIRouter()

# The profile endpoint only ever reads headers plus a sample, but it still has
# to receive the whole upload, so it carries the same ceiling as the import.
_MAX_FILE_SIZE = 200 * 1024 * 1024

_VALID_MAPPING_PLATFORMS = set(get_args(PlatformType))


def _parse_platform(raw: str | None) -> str:
    """Every endpoint in this file defaults to DEFAULT_PLATFORM (שובל) — the
    one platform that existed before the mapping/names/thresholds/sample
    screens became per-platform — so an old client (or a stale cached page)
    that never sends a platform keeps behaving exactly as it did before this
    existed. A pre-rename platform id from such a client is mapped to its
    current one (see platform_ids.py)."""
    platform = normalize_platform_id((raw or DEFAULT_PLATFORM).strip())
    if platform not in _VALID_MAPPING_PLATFORMS:
        raise HttpError(400, "INVALID_PLATFORM", f'Unknown platform "{platform}".', {"platform": platform})
    return platform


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
async def get_column_mapping(platform: str = Query(DEFAULT_PLATFORM)) -> dict[str, object]:
    mapping = load_mapping(_parse_platform(platform))
    return {"mapping": mapping.to_json() if mapping else None}


@router.put("/api/flightdebrief/column-mapping")
async def put_column_mapping(payload: dict = Body(...), _owner: Identity = Depends(require_owner)) -> dict[str, object]:
    platform = _parse_platform(payload.get("platform"))
    saved = save_mapping(platform, parse_mapping_payload(payload))
    return {"mapping": saved.to_json()}


@router.delete("/api/flightdebrief/column-mapping")
async def delete_column_mapping(platform: str = Query(DEFAULT_PLATFORM), _owner: Identity = Depends(require_owner)) -> dict[str, object]:
    """Forgets the saved wiring. The next upload falls back to auto-matching
    and the mapping screen opens again."""
    return {"cleared": clear_mapping(_parse_platform(platform)), "mapping": None}


def _parse_display_names_payload(payload: object) -> SavedDisplayNames:
    if not isinstance(payload, dict):
        raise HttpError(400, "INVALID_BODY", "Expected an object.")
    label_by_column = payload.get("labelByColumn")
    if not isinstance(label_by_column, dict):
        raise HttpError(400, "INVALID_BODY", "labelByColumn must be an object of column name -> Hebrew label.")
    cleaned: dict[str, str] = {}
    for column, label in label_by_column.items():
        if not isinstance(column, str) or not column:
            raise HttpError(400, "INVALID_BODY", "Every labelByColumn key must be a non-empty column name.")
        if not isinstance(label, str):
            raise HttpError(400, "INVALID_BODY", f'Label for column "{column}" must be a string.')
        # An emptied-out label is treated as "clear the override" rather than
        # saved as a blank string — same as never having set one.
        if label.strip():
            cleaned[column] = label
    return SavedDisplayNames(label_by_column=cleaned)


@router.get("/api/flightdebrief/column-display-names")
async def get_column_display_names(platform: str = Query(DEFAULT_PLATFORM)) -> dict[str, object]:
    return {"names": load_display_names(_parse_platform(platform)).to_json()}


@router.put("/api/flightdebrief/column-display-names")
async def put_column_display_names(
    payload: dict = Body(...),
    identity: Identity = Depends(require_dictionary_role),
) -> dict[str, object]:
    # Not owner-only any more: a base administrator may edit the dictionaries
    # of the platforms granted to them, and only those. The role check above
    # keeps plain users out; this is what scopes the ones who got in.
    platform = _parse_platform(payload.get("platform"))
    require_dictionary_access(identity, platform)
    saved = save_display_names(platform, _parse_display_names_payload(payload))
    return {"names": saved.to_json()}


def _parse_thresholds_payload(payload: object) -> SavedThresholds:
    if not isinstance(payload, dict):
        raise HttpError(400, "INVALID_BODY", "Expected an object.")
    thresholds_by_role = payload.get("thresholdsByRole")
    if not isinstance(thresholds_by_role, dict):
        raise HttpError(400, "INVALID_BODY", "thresholdsByRole must be an object of role id -> {min, max}.")

    valid_role_ids = {r.id for r in FLIGHTDEBRIEF_ROLES}
    cleaned: dict[str, dict[str, float | None]] = {}
    for role_id, bounds in thresholds_by_role.items():
        if role_id not in valid_role_ids:
            raise HttpError(400, "INVALID_BODY", f'Unknown role "{role_id}".', {"roleId": role_id})
        if not isinstance(bounds, dict):
            raise HttpError(400, "INVALID_BODY", f'Bounds for role "{role_id}" must be an object.')
        min_v, max_v = bounds.get("min"), bounds.get("max")
        for label, v in (("min", min_v), ("max", max_v)):
            if v is not None and not isinstance(v, (int, float)):
                raise HttpError(400, "INVALID_BODY", f'"{label}" for role "{role_id}" must be a number or null.')
        # Both bounds blank is the same as not having set a threshold at all.
        if min_v is not None or max_v is not None:
            cleaned[role_id] = {"min": min_v, "max": max_v}
    return SavedThresholds(thresholds_by_role=cleaned)


@router.get("/api/flightdebrief/column-thresholds")
async def get_column_thresholds(platform: str = Query(DEFAULT_PLATFORM)) -> dict[str, object]:
    return {"thresholds": load_thresholds(_parse_platform(platform)).to_json()}


@router.put("/api/flightdebrief/column-thresholds")
async def put_column_thresholds(payload: dict = Body(...), _owner: Identity = Depends(require_owner)) -> dict[str, object]:
    platform = _parse_platform(payload.get("platform"))
    saved = save_thresholds(platform, _parse_thresholds_payload(payload))
    return {"thresholds": saved.to_json()}


def _parse_codebook_payload(payload: object) -> SavedCodebook:
    if not isinstance(payload, dict):
        raise HttpError(400, "INVALID_BODY", "Expected an object.")
    labels_by_column = payload.get("labelsByColumn")
    if not isinstance(labels_by_column, dict):
        raise HttpError(400, "INVALID_BODY", "labelsByColumn must be an object of column name -> {rawValue: label}.")

    # Any column name is valid here — unlike thresholds (keyed by a fixed
    # role id) this picks from whatever columns the DB/file actually has
    # (see "תרגום שמות עמודות"'s same unrestricted column list), not the
    # app's own role registry.
    cleaned: dict[str, dict[str, str]] = {}
    for column, labels in labels_by_column.items():
        if not isinstance(column, str) or not column:
            raise HttpError(400, "INVALID_BODY", "Every labelsByColumn key must be a non-empty column name.")
        if not isinstance(labels, dict):
            raise HttpError(400, "INVALID_BODY", f'Labels for column "{column}" must be an object.')
        column_labels: dict[str, str] = {}
        for raw_value, label in labels.items():
            if not isinstance(raw_value, str) or not raw_value:
                raise HttpError(400, "INVALID_BODY", f'Every raw value key for column "{column}" must be a non-empty string.')
            if not isinstance(label, str):
                raise HttpError(400, "INVALID_BODY", f'Label for column "{column}" value "{raw_value}" must be a string.')
            # An emptied-out label is treated as "clear this row" rather than
            # saved as a blank string — same as never having set one.
            if label.strip():
                column_labels[raw_value] = label
        if column_labels:
            cleaned[column] = column_labels
    return SavedCodebook(labels_by_column=cleaned)


@router.get("/api/flightdebrief/column-codebook")
async def get_column_codebook(platform: str = Query(DEFAULT_PLATFORM)) -> dict[str, object]:
    return {"codebook": load_codebook(_parse_platform(platform)).to_json()}


@router.put("/api/flightdebrief/column-codebook")
async def put_column_codebook(
    payload: dict = Body(...),
    identity: Identity = Depends(require_dictionary_role),
) -> dict[str, object]:
    # Not owner-only any more: a base administrator may edit the dictionaries
    # of the platforms granted to them, and only those. The role check above
    # keeps plain users out; this is what scopes the ones who got in.
    platform = _parse_platform(payload.get("platform"))
    require_dictionary_access(identity, platform)
    saved = save_codebook(platform, _parse_codebook_payload(payload))
    return {"codebook": saved.to_json()}


@router.post("/api/flightdebrief/profile")
async def profile_upload(file: UploadFile | None = File(None),
    encoding: str = Form("auto"),
    platform: str = Form(DEFAULT_PLATFORM), _owner: Identity = Depends(require_owner)) -> dict[str, object]:
    """Inspects an uploaded file without importing it: returns its headers,
    each column's detected type and examples, the auto-proposed role for each,
    and whatever mapping is already saved — everything the screen needs to
    show a pre-filled, editable wiring. This is סהרון's "read columns" path —
    the DB-backed platforms use POST /db/profile instead (db_route.py)."""
    platform = _parse_platform(platform)
    if file is None:
        raise HttpError(400, "NO_FILE", 'No file uploaded — expected a multipart "file" field.')

    data = await file.read()
    if len(data) > _MAX_FILE_SIZE:
        raise HttpError(413, "FILE_TOO_LARGE", "File too large — the limit is 200MB.")

    result = profile_csv(data, encoding)
    proposal_by_column = {p.column: p for p in result.proposals}
    saved = load_mapping(platform)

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

    # Saved so revisiting this platform's tab doesn't require re-uploading the
    # CSV every time — mirrors /db/profile's own "read once" behavior below.
    save_column_sample(
        platform,
        SavedColumnSample(
            file_name=file.filename or "upload.csv",
            encoding_used=result.encodingUsed,
            row_count=result.row_count,
            headers=result.headers,
            columns=columns,
        ),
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
