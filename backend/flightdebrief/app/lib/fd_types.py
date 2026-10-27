"""Ported from src/flightdebrief/lib/types.ts (+ the shared ExtraColumn/Bbox
shapes from src/lib/types.ts). Only what the backend pipeline needs — the
frontend's `PLATFORM_LABELS` display strings and `FlightDebriefImportProgress`
(a browser-worker progress union) are UI-only and not ported."""

from __future__ import annotations

from dataclasses import dataclass, field, fields
from typing import Literal

import numpy as np

# Ids were renamed — see platform_ids.py, which maps the pre-rename ids for
# data saved before the rename.
PlatformType = Literal["kokhav", "shoval", "zeek", "saharon"]

# Columns added for the real-world DB schema (see src/flightdebrief/columns.csv).
# Unlike the older fields these are declared optional so every existing
# construction site — notably demo_flights.py, which synthesizes the
# generic/legacy schema only — keeps working untouched: __post_init__ backfills
# whatever wasn't passed with a correctly-sized empty column of the right kind.
# Adding another real-schema column is a one-line entry here plus one in
# raw_columns_assembly.CORE_ROLE_STORAGE and fd_roles.FLIGHTDEBRIEF_ROLES.
_OPTIONAL_COLUMN_KINDS: dict[str, str] = {
    "weightOnWheels": "string",
    "takshalConnection": "string",
    "gps1Jam": "string",
    "gps2Jam": "string",
    "insGpsJam": "string",
    "satLinkLossOver3m": "string",
    "mainCommLossOver3m": "string",
    "secondaryCommLossOver3m": "string",
    "flightDistanceReported": "Float64",
    "antennaAngleUpper": "Float32",
    "antennaAngleLower": "Float32",
    "mainCommEventCount": "Float32",
    "secondaryCommEventCount": "Float32",
    "satCommEventCount": "Float32",
    "mainCommOn": "string",
    "secondaryCommOn": "string",
    "satCommOn": "string",
}


@dataclass
class ExtraColumn:
    kind: str  # 'numeric' | 'string'
    label: str
    values: np.ndarray | list[str]
    unit: str | None = None


@dataclass
class FlightDebriefRawColumns:
    timeSec: np.ndarray
    lat: np.ndarray
    lon: np.ndarray
    altitude: np.ndarray
    speedKmh: np.ndarray
    fuelPercent: np.ndarray
    batteryVoltage: np.ndarray
    engineTempC: np.ndarray
    channel1Quality: np.ndarray
    channel2Quality: np.ndarray
    channel3Quality: np.ndarray
    gpsSatellites: np.ndarray
    tailNumber: list[str]
    sortieId: list[str]
    platformType: list[str]
    fuelCapacityLiters: np.ndarray
    # Real-world UAV telemetry schema additions (see fd_roles.py for the
    # corresponding role specs / real column-name synonyms).
    altitudeGps: np.ndarray
    fuelLevelAbs: np.ndarray
    flightMode: np.ndarray
    link1Loss: list[str]
    link2Loss: list[str]
    satLinkLoss: list[str]
    # --- Real-world DB schema (all optional, see _OPTIONAL_COLUMN_KINDS) -----
    # `weight on weels` — 1/true means ON THE GROUND. Wheels-up is the
    # true->false edge; touchdown is the false->true edge after it.
    weightOnWheels: list[str] | None = None
    takshalConnection: list[str] | None = None
    gps1Jam: list[str] | None = None
    gps2Jam: list[str] | None = None
    insGpsJam: list[str] | None = None
    # `... more than 3m` flags — each is TRUE once that link has been down for
    # over three minutes; the event log reports the first TRUE timestamp.
    satLinkLossOver3m: list[str] | None = None
    mainCommLossOver3m: list[str] | None = None
    secondaryCommLossOver3m: list[str] | None = None
    # `flight distance` — a monotonically incrementing odometer, used to
    # cross-check the coordinate-derived distance rather than replace it.
    flightDistanceReported: np.ndarray | None = None
    # Upper/lower comms antenna elevation, shown per point in the comms map
    # tooltip. These were previously read straight out of the raw columns by
    # their literal English header, which meant they only ever appeared for the
    # one schema those names came from.
    antennaAngleUpper: np.ndarray | None = None
    antennaAngleLower: np.ndarray | None = None
    # Cumulative per-channel disconnect-event counters — the source's own
    # running total, never reset within a flight (see comms_stats.py, which
    # reads only the last finite value).
    mainCommEventCount: np.ndarray | None = None
    secondaryCommEventCount: np.ndarray | None = None
    satCommEventCount: np.ndarray | None = None
    # Whether each channel was even on at that sample (see comms_stats.py) —
    # blank/unmapped falls back to the old "every row counts" calculation.
    mainCommOn: list[str] | None = None
    secondaryCommOn: list[str] | None = None
    satCommOn: list[str] | None = None
    extras: dict[str, ExtraColumn] = field(default_factory=dict)

    def __post_init__(self) -> None:
        n = len(self.timeSec)
        for name, kind in _OPTIONAL_COLUMN_KINDS.items():
            if getattr(self, name) is not None:
                continue
            if kind == "string":
                setattr(self, name, [""] * n)
            elif kind == "Float32":
                setattr(self, name, np.full(n, np.nan, dtype=np.float32))
            else:
                setattr(self, name, np.full(n, np.nan, dtype=np.float64))


def column_field_names() -> list[str]:
    """Every per-sample column field on FlightDebriefRawColumns (i.e. all of
    them except the `extras` bag), in declaration order. Lets the assembly and
    slicing helpers stay generic instead of re-listing every field by hand —
    the old hand-written lists silently dropped any newly added column."""
    return [f.name for f in fields(FlightDebriefRawColumns) if f.name != "extras"]


@dataclass
class FlightDebriefDatasetMeta:
    fileName: str
    rowCount: int
    durationSec: float
    loadedAt: int
    bbox: dict[str, float]
    tailNumber: str
    sortieId: str
    # None when the platform genuinely isn't known (no platform-type column in
    # the CSV and no explicit override at upload) — the UI shows this blank
    # rather than guessing, since a guessed default reads as real data.
    platformType: str | None
    date: str
    # The database's true row count for this flight, when rowCount above was
    # capped by the configured row limit (see db_route.py's load_flight).
    # None for a CSV upload, or when the source is unknown/uncounted — the
    # header only shows a "read X of Y" note when this differs from rowCount.
    sourceTotalRowCount: int | None = None
    # The load stopped at its row cap, so this flight is a prefix of itself.
    truncated: bool = False
    mapping: dict[str, object] | None = None


@dataclass
class FlightDebriefDataset:
    id: str
    label: str
    raw: FlightDebriefRawColumns
    meta: FlightDebriefDatasetMeta
