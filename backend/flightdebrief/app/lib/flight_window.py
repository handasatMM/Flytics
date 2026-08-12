"""
Derives the airborne window of a flight from the weight-on-wheels (WOW) column.

Every Flight Info stat that says "during the sortie" is measured over this
window rather than over the whole file, because a real export brackets the
flight with ground time (engine start, taxi, shutdown) that would otherwise be
folded into the duration, the average ground speed, and the distance.

WOW semantics come straight from the source schema (`weight on weels`, bool,
"1 is on ground"):
  * wheels-up  = the LAST true->false edge. Taking the last one rather than the
    first makes the detection immune to WOW chatter/bounces during the ground
    roll, which would otherwise start the flight early.
  * touchdown  = the FIRST false->true edge AFTER wheels-up. Taking the first
    one after (rather than the last in the file) means post-landing rollout
    chatter can't stretch the flight past the actual touchdown.

When no usable WOW column is mapped, `from_wow` is False and the window
degrades to the whole file — the same behavior the app had before — so callers
never have to special-case a missing column.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

from app.lib.stats_utils import is_truthy_flag

# Ground speed (km/h) above which the aircraft is considered to have started
# its takeoff roll. Low enough to catch brake release on a light UAV, high
# enough to ignore GPS jitter while parked.
ROLL_START_SPEED_KMH = 5.0


@dataclass(frozen=True)
class FlightWindow:
    """Index/time bounds of the airborne portion of a flight.

    `start_idx`/`end_idx` are inclusive and always valid indices into the
    flight's columns (given a non-empty flight), so callers can slice with
    `[start_idx : end_idx + 1]` unconditionally.
    """

    start_idx: int
    end_idx: int
    start_time_sec: float
    end_time_sec: float
    #: True when both bounds came from real WOW edges. False means the column
    #: was absent, empty, or never changed state, and the window is the whole
    #: file — stats that would be misleading in that case can check this.
    from_wow: bool
    #: Index where the takeoff roll began (first sample above
    #: ROLL_START_SPEED_KMH at or before wheels-up), or None if not derivable.
    roll_start_idx: int | None
    roll_start_time_sec: float | None

    @property
    def duration_sec(self) -> float:
        return self.end_time_sec - self.start_time_sec

    @property
    def takeoff_duration_sec(self) -> float | None:
        """Ground roll: from the start of the takeoff roll to wheels-up."""
        if self.roll_start_time_sec is None:
            return None
        return self.start_time_sec - self.roll_start_time_sec


def _on_ground_flags(wow: list[str] | None, n: int) -> list[bool] | None:
    """Normalizes the WOW column to booleans, or None when it carries no
    signal (unmapped, all-blank, or constant — a column that never changes
    state has no edges to find and must not be trusted)."""
    if not wow or len(wow) < n or n == 0:
        return None
    if not any((v or "").strip() for v in wow):
        return None
    flags = [is_truthy_flag(v) for v in wow[:n]]
    if all(flags) or not any(flags):
        return None
    return flags


def _find_roll_start(speed_kmh: np.ndarray, wheels_up_idx: int) -> int | None:
    """Walks back from wheels-up to the first sample of the contiguous run of
    above-threshold ground speed that leads into it — i.e. brake release.
    Scanning backwards (rather than forwards from 0) keeps an earlier taxi
    movement from being mistaken for the takeoff roll."""
    if wheels_up_idx <= 0 or len(speed_kmh) == 0:
        return None
    i = min(wheels_up_idx, len(speed_kmh) - 1)
    if not (math.isfinite(speed_kmh[i]) and speed_kmh[i] > ROLL_START_SPEED_KMH):
        return None
    while i > 0:
        prev = speed_kmh[i - 1]
        if not (math.isfinite(prev) and prev > ROLL_START_SPEED_KMH):
            break
        i -= 1
    return i if i < wheels_up_idx else None


def compute_flight_window(
    wow: list[str] | None,
    time_sec: np.ndarray,
    speed_kmh: np.ndarray,
) -> FlightWindow:
    n = len(time_sec)
    if n == 0:
        return FlightWindow(0, 0, math.nan, math.nan, False, None, None)

    whole_file = FlightWindow(
        start_idx=0,
        end_idx=n - 1,
        start_time_sec=float(time_sec[0]),
        end_time_sec=float(time_sec[n - 1]),
        from_wow=False,
        roll_start_idx=None,
        roll_start_time_sec=None,
    )

    on_ground = _on_ground_flags(wow, n)
    if on_ground is None:
        return whole_file

    # Wheels-up: the last true->false edge anywhere in the file.
    wheels_up_idx: int | None = None
    for i in range(1, n):
        if on_ground[i - 1] and not on_ground[i]:
            wheels_up_idx = i
    if wheels_up_idx is None:
        return whole_file

    # Touchdown: the first false->true edge after wheels-up. A flight whose
    # export ends while still airborne has none — fall back to the last sample
    # rather than discarding the (valid) wheels-up we did find.
    touchdown_idx = n - 1
    for i in range(wheels_up_idx + 1, n):
        if not on_ground[i - 1] and on_ground[i]:
            touchdown_idx = i
            break

    roll_start_idx = _find_roll_start(speed_kmh, wheels_up_idx)

    return FlightWindow(
        start_idx=wheels_up_idx,
        end_idx=touchdown_idx,
        start_time_sec=float(time_sec[wheels_up_idx]),
        end_time_sec=float(time_sec[touchdown_idx]),
        from_wow=True,
        roll_start_idx=roll_start_idx,
        roll_start_time_sec=float(time_sec[roll_start_idx]) if roll_start_idx is not None else None,
    )
