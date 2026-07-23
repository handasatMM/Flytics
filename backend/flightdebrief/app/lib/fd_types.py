"""Ported from src/flightdebrief/lib/types.ts (+ the shared ExtraColumn/Bbox
shapes from src/lib/types.ts). Only what the backend pipeline needs — the
frontend's `PLATFORM_LABELS` display strings and `FlightDebriefImportProgress`
(a browser-worker progress union) are UI-only and not ported."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

import numpy as np

PlatformType = Literal["fixedWing", "rotary", "jet"]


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
    gpsBlocked: list[str]
    gpsSatellites: np.ndarray
    tailNumber: list[str]
    sortieId: list[str]
    platformType: list[str]
    component1Fault: list[str]
    component2Fault: list[str]
    component3Fault: list[str]
    component4Fault: list[str]
    fuelCapacityLiters: np.ndarray
    # Real-world UAV telemetry schema additions (see fd_roles.py for the
    # corresponding role specs / real column-name synonyms).
    altitudeGps: np.ndarray
    altitudeReported: np.ndarray
    fuelLevelAbs: np.ndarray
    fuelTemp: np.ndarray
    engineLoad: np.ndarray
    flightMode: np.ndarray
    link1Loss: list[str]
    link2Loss: list[str]
    satLinkLoss: list[str]
    gps1Fail: list[str]
    gps2Fail: list[str]
    insGpsFail: list[str]
    gpsJammingAlert: list[str]
    extras: dict[str, ExtraColumn] = field(default_factory=dict)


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
    mapping: dict[str, object] | None = None


@dataclass
class FlightDebriefDataset:
    id: str
    label: str
    raw: FlightDebriefRawColumns
    meta: FlightDebriefDatasetMeta
