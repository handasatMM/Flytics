#!/usr/bin/env python
"""Realistic test data for the Satcom and Supernova apps.

generate_sample_data.py writes small hand-shaped demos. These files instead
come from a physical simulation, so the patterns a model should learn, and
the anomalies it should flag, arise the way they do in real logs:

Satcom (sample-data/realistic/satcom-uav-*.csv): three UAV sorties on one
winter day, 1 Hz, 4.5-6 hours each.
  - Flight paths from a guidance loop (pure pursuit) with wind, roll-rate
    limits and coordinated turns: taxi, takeoff, climb, racetracks, orbits,
    a low-level survey, approach and landing. Orbit bank angles vary with
    the wind the way they do in real loiters.
  - GEO link at 0 deg E (the app's default slot) with exact geometry; the
    satellite direction is rotated into the airframe to drive an az-el
    antenna with a tracking loop. The reported antenna angles are that
    antenna's angles.
  - Forward link (UAV Es/No): range, beam contour, radome loss, V-tail and
    wing blockage, pointing loss, rain fade (cells that drift with the wind;
    only the slant path below the rain height counts), RF interference in a
    fixed area, modem lock/reacquisition.
  - Return link (GDT Es/No, GDT RSSI): the same geometry at 14 GHz, uplink
    power control with a feedback delay, and ACM (DVB-S2 thresholds) behind
    the inbound rate. TX is inhibited on the ground and while the forward
    link is unlocked.
  - Baro vs GPS altitude differ through QNH and temperature, and QNH falls
    as the front arrives. Logs have gaps, duplicate rows, GPS glitches and
    blank fields.

Supernova (sample-data/realistic/supernova-fleet.csv): four business jets
over two days of regional legs from TLV, one row every 5 s, gate to gate.
  - RTT grows with the distance to the nearest (assumed) ground station
    (fit from Ullah et al. 2025: about 19 ms near it, about 86 ms at
    4,900 km). Throughput and RTT step at Starlink's globally synchronised
    15 s reconfiguration boundaries (Mohan et al., WWW 2024). Uplink capacity
    is higher above 17,000 ft (Ullah et al.).
  - Obstructions at gates and in steep banks, GNSS jamming over the eastern
    Mediterranean, one spoofing episode, a firmware regression on one tail,
    an in-flight terminal reboot, a no-service area, rain at TLV.

Every planted anomaly is written with its time span to a ground-truth file
(*-ground-truth.csv), marked as one the model should flag, one flight
dynamics explains (a negative control), or a data-quality artefact. Places
like the base, the op areas, the ground stations and the no-service area
are synthetic.

    python sample-data/generate_realistic_data.py

Needs numpy. Deterministic: same seed, same files.
"""

from __future__ import annotations

import csv
import math
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path
from typing import Callable

import numpy as np

OUT_DIR = Path(__file__).resolve().parent / "realistic"

R_EARTH = 6_371_000.0
G = 9.80665
FT = 0.3048


# =============================================================================
# Geodesy and path building
# =============================================================================

def gc_dist(lat1, lon1, lat2, lon2):
    """Great-circle distance in metres (arrays welcome)."""
    p1, p2 = np.radians(lat1), np.radians(lat2)
    dp = p2 - p1
    dl = np.radians(np.asarray(lon2, dtype=float) - np.asarray(lon1, dtype=float))
    a = np.sin(dp / 2) ** 2 + np.cos(p1) * np.cos(p2) * np.sin(dl / 2) ** 2
    return 2 * R_EARTH * np.arcsin(np.sqrt(np.clip(a, 0.0, 1.0)))


def gc_bearing(lat1, lon1, lat2, lon2):
    p1, p2 = np.radians(lat1), np.radians(lat2)
    dl = np.radians(np.asarray(lon2, dtype=float) - np.asarray(lon1, dtype=float))
    y = np.sin(dl) * np.cos(p2)
    x = np.cos(p1) * np.sin(p2) - np.sin(p1) * np.cos(p2) * np.cos(dl)
    return np.degrees(np.arctan2(y, x)) % 360.0


def destination(lat, lon, brg, dist):
    p1, l1, b = np.radians(lat), np.radians(lon), np.radians(brg)
    d = np.asarray(dist, dtype=float) / R_EARTH
    p2 = np.arcsin(np.sin(p1) * np.cos(d) + np.cos(p1) * np.sin(d) * np.cos(b))
    l2 = l1 + np.arctan2(np.sin(b) * np.sin(d) * np.cos(p1), np.cos(d) - np.sin(p1) * np.sin(p2))
    return np.degrees(p2), (np.degrees(l2) + 540.0) % 360.0 - 180.0


def wrap180(a):
    return (np.asarray(a) + 180.0) % 360.0 - 180.0


def _brg(lat1, lon1, lat2, lon2) -> float:
    p1, p2, dl = math.radians(lat1), math.radians(lat2), math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return math.degrees(math.atan2(y, x)) % 360.0


def _dist(lat1, lon1, lat2, lon2) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 2 * R_EARTH * math.asin(math.sqrt(min(1.0, max(0.0, a))))


def _wrap(a: float) -> float:
    return (a + 180.0) % 360.0 - 180.0


STEP_M = 100.0  # path point spacing; the follower's look-ahead counts points


def line(points: list[tuple[float, float]]) -> tuple[np.ndarray, np.ndarray]:
    lats, lons = [], []
    for (a_lat, a_lon), (b_lat, b_lon) in zip(points[:-1], points[1:]):
        d = float(gc_dist(a_lat, a_lon, b_lat, b_lon))
        brg = float(gc_bearing(a_lat, a_lon, b_lat, b_lon))
        s = np.arange(0.0, d, STEP_M)
        la, lo = destination(a_lat, a_lon, brg, s)
        lats.append(np.atleast_1d(la))
        lons.append(np.atleast_1d(lo))
    lats.append(np.array([points[-1][0]]))
    lons.append(np.array([points[-1][1]]))
    return np.concatenate(lats), np.concatenate(lons)


def arc(c_lat, c_lon, radius, b0, b1, clockwise):
    sweep = (b1 - b0) % 360.0 if clockwise else -((b0 - b1) % 360.0)
    n = max(2, int(abs(math.radians(sweep)) * radius / STEP_M))
    brgs = b0 + sweep * np.arange(n) / n
    return destination(c_lat, c_lon, brgs, radius)


def circle(c_lat, c_lon, radius, clockwise):
    return arc(c_lat, c_lon, radius, 0.0, 359.999 if clockwise else 0.001, clockwise)


def racetrack(c_lat, c_lon, axis, length, radius, clockwise=True):
    """Stadium: two straight legs joined by semicircles around the ends."""
    e1 = destination(c_lat, c_lon, axis, length / 2)
    e2 = destination(c_lat, c_lon, axis + 180, length / 2)
    side_a, side_b = (axis - 90, axis + 90) if clockwise else (axis + 90, axis - 90)
    p_a2 = destination(*e2, side_a, radius)
    p_a1 = destination(*e1, side_a, radius)
    p_b1 = destination(*e1, side_b, radius)
    p_b2 = destination(*e2, side_b, radius)
    l1 = line([p_a2, p_a1])
    a1 = arc(*e1, radius, side_a % 360, side_b % 360, clockwise)
    l2 = line([p_b1, p_b2])
    a2 = arc(*e2, radius, side_b % 360, side_a % 360, clockwise)
    return (np.concatenate([l1[0][:-1], a1[0], l2[0][:-1], a2[0]]),
            np.concatenate([l1[1][:-1], a1[1], l2[1][:-1], a2[1]]))


def lawnmower(lat0, lon0, axis, lane, spacing, lanes):
    """Parallel lanes stepping to the right of the axis, U-turns between."""
    r = spacing / 2
    lats, lons = [], []
    for k in range(lanes):
        start = destination(lat0, lon0, axis + 90, k * spacing)
        end = destination(*start, axis, lane)
        a, b = (start, end) if k % 2 == 0 else (end, start)
        seg = line([a, b])
        lats.append(seg[0][:-1])
        lons.append(seg[1][:-1])
        if k < lanes - 1:
            heading = axis if k % 2 == 0 else axis + 180
            centre = destination(*b, axis + 90, r)
            clockwise = k % 2 == 0
            u = arc(*centre, r, (heading - 90) % 360 if clockwise else (heading + 90) % 360,
                    (heading + 90) % 360 if clockwise else (heading - 90) % 360, clockwise)
            lats.append(u[0])
            lons.append(u[1])
    return np.concatenate(lats), np.concatenate(lons)


class Follower:
    """Pure-pursuit carrot on a densely sampled path (open or closed)."""

    def __init__(self, path, closed: bool, lookahead_m: float):
        self.lat, self.lon = (np.asarray(path[0], float), np.asarray(path[1], float))
        self.n = len(self.lat)
        self.closed = closed
        self.ahead = max(1, int(lookahead_m / STEP_M))
        self.i = 0
        self.window = np.arange(-10, int(4000 / STEP_M))  # a little behind too, so the index can't run away

    def update(self, lat: float, lon: float):
        idx = self.i + self.window
        idx = idx % self.n if self.closed else idx[(idx >= 0) & (idx < self.n)]
        c = math.cos(math.radians(lat))
        dx = (self.lon[idx] - lon) * c
        dy = self.lat[idx] - lat
        self.i = int(idx[int(np.argmin(dx * dx + dy * dy))])
        j = (self.i + self.ahead) % self.n if self.closed else min(self.i + self.ahead, self.n - 1)
        done = False
        if not self.closed and self.i >= self.n - 3:
            done = _dist(lat, lon, self.lat[-1], self.lon[-1]) < 120.0
        return float(self.lat[j]), float(self.lon[j]), done

    def remaining_m(self) -> float:
        return 0.0 if self.closed else (self.n - 1 - self.i) * STEP_M


# =============================================================================
# Point-mass flight simulation
# =============================================================================

@dataclass
class Airframe:
    bank_max: float
    roll_rate: float
    tau_roll: float
    alpha_ref: float          # angle of attack at v_ref, 1 g (deg)
    v_ref: float
    vs_up: Callable[[float], float]   # max climb (m/s) at altitude
    vs_down: float
    accel: float
    lookahead_air: float
    taxi_speed: float
    v_rotate: float


UAV = Airframe(bank_max=27, roll_rate=6, tau_roll=0.8, alpha_ref=3.0, v_ref=56,
               vs_up=lambda h: float(np.interp(h, [0, 6500], [4.2, 2.3])), vs_down=4.5,
               accel=0.8, lookahead_air=900, taxi_speed=6, v_rotate=33)
JET = Airframe(bank_max=25, roll_rate=5, tau_roll=1.5, alpha_ref=2.5, v_ref=230,
               vs_up=lambda h: float(np.interp(h, [0, 9000, 12500], [13, 7, 2.5])), vs_down=9.0,
               accel=1.2, lookahead_air=4000, taxi_speed=8, v_rotate=75)


@dataclass
class Segment:
    kind: str                         # 'hold' | 'ground' | 'takeoff' | 'air' | 'landing'
    path: tuple | None = None
    closed: bool = False
    until: float | None = None        # seconds of day (hold / closed air)
    duration: float | None = None     # seconds (hold)
    alt: Callable | float | None = None   # target MSL metres, or f(sim, follower)
    tas: Callable | float | None = None   # target TAS m/s, or f(alt)
    field_elev: float = 0.0
    tag: str = ""
    lookahead: float | None = None


@dataclass
class Sim:
    frame: Airframe
    lat: float
    lon: float
    h: float
    psi: float
    t: float                          # seconds of day
    wind: Callable[[float, float], tuple[float, float]]
    dt: float
    phi: float = 0.0
    tas: float = 0.0
    vs: float = 0.0
    theta: float = 0.0
    on_ground: bool = True
    rows: list = field(default_factory=list)
    tags: list = field(default_factory=list)

    def record(self, tag: str):
        we, wn = self.wind(self.h, self.t) if not self.on_ground else (0.0, 0.0)
        ve = self.tas * math.sin(math.radians(self.psi)) + we
        vn = self.tas * math.cos(math.radians(self.psi)) + wn
        self.rows.append((self.t, self.lat, self.lon, self.h, self.psi % 360.0, self.theta,
                          self.phi, self.tas, math.hypot(ve, vn), self.vs, float(self.on_ground)))
        self.tags.append(tag)

    def _move(self, ve: float, vn: float):
        self.lat += math.degrees(vn * self.dt / R_EARTH)
        self.lon += math.degrees(ve * self.dt / (R_EARTH * math.cos(math.radians(self.lat))))

    def ground_step(self, carrot, target_speed: float):
        brg = _brg(self.lat, self.lon, carrot[0], carrot[1])
        turn = _wrap(brg - self.psi)
        self.psi += max(-12 * self.dt, min(12 * self.dt, turn))
        dv = target_speed - self.tas
        self.tas += max(-1.5 * self.dt, min(self.frame.accel * 2 * self.dt, dv))
        self.tas = max(0.0, self.tas)
        self.phi, self.vs = 0.0, 0.0
        self._move(self.tas * math.sin(math.radians(self.psi)), self.tas * math.cos(math.radians(self.psi)))

    def air_step(self, carrot, alt_target: float, tas_target: float, k_alt: float = 0.06):
        f = self.frame
        we, wn = self.wind(self.h, self.t)
        s, c = math.sin(math.radians(self.psi)), math.cos(math.radians(self.psi))
        ve, vn = self.tas * s + we, self.tas * c + wn
        vg = max(1.0, math.hypot(ve, vn))
        chi = math.degrees(math.atan2(ve, vn))
        brg = _brg(self.lat, self.lon, carrot[0], carrot[1])
        dist = max(50.0, _dist(self.lat, self.lon, carrot[0], carrot[1]))
        eta = math.radians(_wrap(brg - chi))
        turn_rate = 2 * vg * math.sin(eta) / dist
        bank_cmd = math.degrees(math.atan(self.tas * turn_rate / G))
        bank_cmd = max(-f.bank_max, min(f.bank_max, bank_cmd))
        a = 1 - math.exp(-self.dt / f.tau_roll)
        step = max(-f.roll_rate * self.dt, min(f.roll_rate * self.dt, (bank_cmd - self.phi) * a))
        self.phi += step
        self.psi += math.degrees(G * math.tan(math.radians(self.phi)) / max(self.tas, 10.0)) * self.dt
        vs_cmd = max(-f.vs_down, min(f.vs_up(self.h), (alt_target - self.h) * k_alt))
        self.vs += (vs_cmd - self.vs) * (1 - math.exp(-self.dt / 3.0))
        dv = tas_target - self.tas
        self.tas += max(-f.accel * self.dt, min(f.accel * self.dt, dv))
        self.h += self.vs * self.dt
        gamma = math.degrees(math.atan2(self.vs, self.tas))
        alpha = f.alpha_ref * (f.v_ref / max(self.tas, 10.0)) ** 2 / math.cos(math.radians(self.phi))
        self.theta += (gamma + min(alpha, 12.0) - self.theta) * (1 - math.exp(-self.dt / 1.0))
        self._move(ve, vn)

    def run(self, seg: Segment):
        f = self.frame
        if seg.kind == "hold":
            end = seg.until if seg.until is not None else self.t + (seg.duration or 0)
            self.tas, self.phi, self.vs = 0.0, 0.0, 0.0
            while self.t < end:
                self.record(seg.tag)
                self.t += self.dt
            return
        if callable(seg.path):
            seg.path = seg.path(self)
        look = seg.lookahead or (30.0 if seg.kind == "ground" else (300.0 if seg.kind in ("takeoff", "landing") else f.lookahead_air))
        fol = Follower(seg.path, seg.closed, look)
        airborne = False
        while True:
            carrot_lat, carrot_lon, done = fol.update(self.lat, self.lon)
            if seg.kind == "ground":
                self.on_ground = True
                self.theta = 0.6
                if done:
                    self.tas = 0.0
                    return
                self.ground_step((carrot_lat, carrot_lon), seg.tas if isinstance(seg.tas, (int, float)) else f.taxi_speed)
            elif seg.kind == "takeoff":
                if not airborne:
                    self.on_ground = True
                    self.ground_step((carrot_lat, carrot_lon), f.v_rotate + 8)
                    self.theta = 0.6 if self.tas < f.v_rotate else min(8.0, self.theta + 2.0 * self.dt)
                    if self.tas >= f.v_rotate and self.theta >= 7.5:
                        airborne, self.on_ground, self.vs = True, False, 1.0
                else:
                    alt = seg.alt if isinstance(seg.alt, (int, float)) else self.h
                    self.air_step((carrot_lat, carrot_lon), alt, f.v_rotate * 1.35)
                    if done:
                        return
            elif seg.kind == "air":
                self.on_ground = False
                alt = seg.alt(self, fol) if callable(seg.alt) else seg.alt
                tas = seg.tas(self.h) if callable(seg.tas) else seg.tas
                self.air_step((carrot_lat, carrot_lon), alt, tas, k_alt=0.25 if seg.tag == "final" else 0.06)
                if seg.tag == "final" and self.h <= seg.field_elev + 0.5:
                    self.h, self.on_ground, self.vs, self.phi = seg.field_elev, True, 0.0, 0.0
                    return
                if seg.closed and self.t >= seg.until:
                    return
                if done:
                    return
            elif seg.kind == "landing":
                self.on_ground = True
                self.h = seg.field_elev
                self.theta = max(0.6, self.theta - 1.5 * self.dt)
                self.ground_step((carrot_lat, carrot_lon), 0.0 if done else f.taxi_speed)
                if done or (self.tas <= f.taxi_speed + 0.2 and fol.remaining_m() < 200):
                    return
            self.record(seg.tag)
            self.t += self.dt


def sim_array(sim: Sim, every: int):
    arr = np.array(sim.rows)[::every]
    tags = np.array(sim.tags, dtype=object)[::every]
    keys = ["t", "lat", "lon", "h", "psi", "theta", "phi", "tas", "vg", "vs", "ground"]
    out = {k: arr[:, i] for i, k in enumerate(keys)}
    out["tag"] = tags
    return out


def ar1(rng, n, rho, sigma):
    e = rng.normal(0, sigma * math.sqrt(1 - rho * rho), n)
    x = np.empty(n)
    x[0] = rng.normal(0, sigma)
    for i in range(1, n):
        x[i] = rho * x[i - 1] + e[i]
    return x


def runs(mask: np.ndarray, min_len: int = 1, join: int = 0) -> list[tuple[int, int]]:
    out: list[tuple[int, int]] = []
    m = np.concatenate([[False], mask.astype(bool), [False]])
    d = np.diff(m.astype(int))
    for a, b in zip(np.flatnonzero(d == 1), np.flatnonzero(d == -1) - 1):
        if out and a - out[-1][1] - 1 <= join:
            out[-1] = (out[-1][0], b)
        else:
            out.append((a, b))
    return [(a, b) for a, b in out if b - a + 1 >= min_len]


def hms(sec: float) -> str:
    s = int(round(sec)) % 86400
    return f"{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}"


def t_of(hhmm: str) -> float:
    parts = [int(p) for p in hhmm.split(":")]
    return parts[0] * 3600 + parts[1] * 60 + (parts[2] if len(parts) > 2 else 0)


# =============================================================================
# SATCOM: three UAV sorties, 24 Nov 2026
# =============================================================================

SAT_DATE = "2026-11-24"
SAT_LON = 0.0                       # the app's default GEO slot
BASE = (30.905, 34.705)             # synthetic strip in the Negev
BASE_ELEV = 350.0                   # m
RWY_HDG = 290.0
RWY_LEN = 2400.0
BEAM_CENTRE = (31.4, 34.9)
BEAM_HPBW = 1.3                     # deg, seen from the satellite
RAIN_HEIGHT_KM = 3.0                # winter storm rain height
RACETRACK_N = dict(c=(32.20, 34.45), axis=30.0, length=30_000, radius=1_200)
ORBIT_R = 1_300.0          # bank ~7-22 deg as ground speed swings with the wind
INTERFERENCE = dict(c=(32.075, 34.365), r_km=8.0)
HUB_OUTAGE = (t_of("10:42:10"), t_of("10:45:40"))
HUB_RAIN = (t_of("13:05"), t_of("13:50"), 5.5)    # return-link fade at the hub, peak dB


def uav_wind(h: float, t: float) -> tuple[float, float]:
    speed = 7.0 + 9.0 * min(1.0, max(0.0, h / 6000.0)) ** 0.8
    direction = 262.0 + 10.0 * math.sin(2 * math.pi * (t - 21600) / 30000)  # from
    rad = math.radians(direction + 180.0)
    return speed * math.sin(rad), speed * math.cos(rad)


def runway_points():
    thr_e = BASE
    thr_w = destination(*BASE, RWY_HDG, RWY_LEN)
    mid = destination(*BASE, RWY_HDG, RWY_LEN / 2)
    park = destination(*mid, 200.0, 450.0)
    hold_short = destination(*thr_e, 200.0, 150.0)
    twy_w = destination(*thr_w, 200.0, 150.0)
    return thr_e, thr_w, mid, park, hold_short, twy_w


def uav_departure(t_power: float, t_takeoff: float, climb_to: float) -> list[Segment]:
    thr_e, thr_w, mid, park, hold_short, _ = runway_points()
    ext = destination(*thr_w, RWY_HDG, 7000.0)
    return [
        Segment("hold", until=t_takeoff - 480, tag="ground"),
        Segment("ground", path=line([park, destination(*park, 110.0, 900.0), hold_short, thr_e]), tag="taxi"),
        Segment("hold", duration=90, tag="ground"),
        Segment("takeoff", path=line([thr_e, thr_w, ext]), alt=climb_to, tag="takeoff"),
    ]


def uav_arrival(from_pt) -> list[Segment]:
    thr_e, thr_w, mid, park, _, twy_w = runway_points()
    iaf = destination(*thr_e, RWY_HDG + 180, 24_000)
    faf = destination(*thr_e, RWY_HDG + 180, 14_000)
    gs = math.tan(math.radians(3.0))

    def descend(sim, fol):
        return BASE_ELEV + 700.0 if fol.remaining_m() < 75_000 else sim.h + 0.0

    def glide(sim, fol):
        return BASE_ELEV + _dist(sim.lat, sim.lon, *thr_e) * gs - 5.0

    return [
        Segment("air", path=lambda sim: line([(sim.lat, sim.lon), from_pt, iaf]), alt=descend, tas=50.0, tag="rtb"),
        Segment("air", path=line([iaf, faf]), alt=BASE_ELEV + 700.0, tas=42.0, tag="approach"),
        Segment("air", path=line([faf, thr_e, thr_w]), alt=glide, tas=38.0, field_elev=BASE_ELEV, tag="final"),
        Segment("landing", path=line([destination(*thr_e, RWY_HDG, 300.0), thr_w]), field_elev=BASE_ELEV, tag="rollout"),
        Segment("ground", path=line([twy_w, mid, park]), tag="taxi"),
        Segment("hold", duration=300, tag="ground"),
    ]


def climb_tas(h: float) -> float:
    return float(np.interp(h, [BASE_ELEV, 3000], [46.0, 56.0]))


def satcom_plans():
    thr_e, *_ = runway_points()
    rt = racetrack(**{k: RACETRACK_N[k] for k in ("axis", "length", "radius")},
                   c_lat=RACETRACK_N["c"][0], c_lon=RACETRACK_N["c"][1])
    rt_entry = (float(rt[0][0]), float(rt[1][0]))
    a_cruise = 18_000 * FT
    plans = {
        "satcom-uav-a": dict(
            power=t_of("06:00"), takeoff=t_of("06:12"), seed=11, offset_db=0.0,
            segments=lambda: uav_departure(t_of("06:00"), t_of("06:12"), 1200.0) + [
                Segment("air", path=line([destination(*thr_e, RWY_HDG, 9000), (31.60, 34.55), rt_entry]),
                        alt=a_cruise, tas=climb_tas, tag="transit"),
                Segment("air", path=rt, closed=True, until=t_of("10:58"), alt=a_cruise, tas=56.0, tag="racetrack", lookahead=650),
            ] + uav_arrival((31.55, 34.62))),
        "satcom-uav-b": dict(
            power=t_of("07:30"), takeoff=t_of("07:42"), seed=22, offset_db=0.0,
            segments=lambda: uav_departure(t_of("07:30"), t_of("07:42"), 1200.0) + [
                Segment("air", path=line([destination(*thr_e, RWY_HDG, 9000), (31.45, 34.32), (31.60, 34.17)]),
                        alt=12_000 * FT, tas=climb_tas, tag="transit"),
                Segment("air", path=lawnmower(31.60, 34.17, 20.0, 24_000, 3_000, 12),
                        alt=6_500 * FT, tas=52.0, tag="survey"),
                Segment("air", path=circle(31.35, 34.55, ORBIT_R, clockwise=False), closed=True,
                        until=t_of("11:35"), alt=15_000 * FT, tas=56.0, tag="orbit", lookahead=650),
            ] + uav_arrival((31.30, 34.62))),
        "satcom-uav-c": dict(
            power=t_of("09:00"), takeoff=t_of("09:12"), seed=33, offset_db=1.8,
            segments=lambda: uav_departure(t_of("09:00"), t_of("09:12"), 1200.0) + [
                Segment("air", path=line([destination(*thr_e, RWY_HDG, 9000), (30.75, 34.85), (30.60, 35.09)]),
                        alt=20_000 * FT, tas=climb_tas, tag="transit"),
                Segment("air", path=circle(30.60, 35.10, ORBIT_R, clockwise=False), closed=True,
                        until=t_of("11:40"), alt=20_000 * FT, tas=56.0, tag="orbit", lookahead=650),
                Segment("air", path=lambda sim: line([(sim.lat, sim.lon), (31.60, 34.60), rt_entry]),
                        alt=16_000 * FT, tas=56.0, tag="transit"),
                Segment("air", path=rt, closed=True, until=t_of("13:30"), alt=16_000 * FT, tas=56.0, tag="racetrack", lookahead=650),
            ] + uav_arrival((31.55, 34.62))),
    }
    return plans


@dataclass
class Cell:
    lat: float
    lon: float
    t_ref: float
    r_km: float
    peak: float
    t_on: float
    t_off: float
    drift_brg: float = 70.0
    drift_kmh: float = 32.0


RAIN_CELLS = [
    Cell(30.86, 34.60, t_of("11:45"), 13.0, 38.0, t_of("10:50"), t_of("12:40")),   # over the base at landing time
    Cell(31.67, 34.33, t_of("08:55"), 10.0, 45.0, t_of("08:10"), t_of("10:10")),   # over UAV-B's low survey
    Cell(31.64, 34.48, t_of("09:40"), 8.0, 30.0, t_of("09:00"), t_of("10:30")),
    Cell(32.24, 34.70, t_of("08:30"), 9.0, 35.0, t_of("07:30"), t_of("09:30")),    # under racetrack at FL180: no fade
]


def rain_rate(lat, lon, t):
    lat, lon, t = np.asarray(lat), np.asarray(lon), np.asarray(t)
    total = np.zeros(np.broadcast(lat, lon, t).shape)
    for c in RAIN_CELLS:
        moved = c.drift_kmh / 3.6 * (t - c.t_ref)
        clat, clon = destination(c.lat, c.lon, np.where(moved >= 0, c.drift_brg, c.drift_brg + 180), np.abs(moved))
        env = np.clip((t - c.t_on) / 900.0, 0, 1) * np.clip((c.t_off - t) / 900.0, 0, 1)
        d = gc_dist(lat, lon, clat, clon) / 1000.0
        total = total + c.peak * env * np.exp(-(d / c.r_km) ** 2)
    return total


def geo_los(lat, lon, h_m):
    """Unit vector to the GEO satellite in local ENU, plus slant range (km)."""
    re, rs = 6378.137, 6378.137 + 35786.0
    phi, lam, ls = np.radians(lat), np.radians(lon), math.radians(SAT_LON)
    r = re + h_m / 1000.0
    ox, oy, oz = r * np.cos(phi) * np.cos(lam), r * np.cos(phi) * np.sin(lam), r * np.sin(phi)
    dx, dy, dz = rs * math.cos(ls) - ox, rs * math.sin(ls) - oy, -oz
    e = -np.sin(lam) * dx + np.cos(lam) * dy
    n = -np.sin(phi) * np.cos(lam) * dx - np.sin(phi) * np.sin(lam) * dy + np.cos(phi) * dz
    u = np.cos(phi) * np.cos(lam) * dx + np.cos(phi) * np.sin(lam) * dy + np.sin(phi) * dz
    rng = np.sqrt(e * e + n * n + u * u)
    return e / rng, n / rng, u / rng, rng


def to_body(e, n, u, psi, theta, phi):
    """ENU direction -> body frame (x nose, y right wing, z down); standard
    aerospace Euler angles (heading clockwise from north, pitch nose-up,
    roll right-wing-down). Returns azimuth clockwise from the nose and
    elevation above the airframe's x-y plane, in degrees."""
    ps, th, ph = np.radians(psi), np.radians(theta), np.radians(phi)
    cps, sps, cth, sth, cph, sph = np.cos(ps), np.sin(ps), np.cos(th), np.sin(th), np.cos(ph), np.sin(ph)
    vn, ve, vd = n, e, -u
    c00, c10, c20 = cps * cth, sps * cth, -sth
    c01, c11, c21 = -sps * cph + cps * sth * sph, cps * cph + sps * sth * sph, cth * sph
    c02, c12, c22 = sps * sph + cps * sth * cph, -cps * sph + sps * sth * cph, cth * cph
    bx = c00 * vn + c10 * ve + c20 * vd
    by = c01 * vn + c11 * ve + c21 * vd
    bz = c02 * vn + c12 * ve + c22 * vd
    az = np.degrees(np.arctan2(by, bx)) % 360.0
    el = np.degrees(np.arctan2(-bz, np.hypot(bx, by)))
    return az, el


def unit_from_azel(az, el):
    a, e = np.radians(az), np.radians(el)
    return np.cos(e) * np.cos(a), np.cos(e) * np.sin(a), np.sin(e)


def track_antenna(az_cmd, el_cmd, dt):
    """Az-el mount with IMU feed-forward: fast first-order loop plus rate limits."""
    a = 1 - math.exp(-dt / 0.08)
    az_a = np.empty_like(az_cmd)
    el_a = np.empty_like(el_cmd)
    az, el = float(az_cmd[0]), float(el_cmd[0])
    for i in range(len(az_cmd)):
        daz = (az_cmd[i] - az + 180.0) % 360.0 - 180.0
        az = (az + max(-60 * dt, min(60 * dt, daz * a))) % 360.0
        el += max(-30 * dt, min(30 * dt, (el_cmd[i] - el) * a))
        az_a[i], el_a[i] = az, el
    return az_a, el_a


def telegraph(rng, t0, t1, on=(30, 120), off=(15, 70)):
    spans, t, state = [], t0, bool(rng.random() < 0.6)
    while t < t1:
        d = rng.uniform(*(on if state else off))
        if state:
            spans.append((t, t + d))
        t += d
        state = not state
    return spans


MODCODS_RETURN = [  # (name, Es/No threshold dB [EN 302 307], inbound rate label)
    ("8PSK 3/4", 7.91, "6.0Mbps"), ("8PSK 2/3", 6.62, "5.3Mbps"), ("QPSK 3/4", 4.03, "4.0Mbps"),
    ("QPSK 1/2", 1.00, "2.7Mbps"), ("QPSK 1/3", -1.24, "1.8Mbps"), ("QPSK 1/4", -2.35, "1.3Mbps"),
]
MODCODS_FWD = [("16APSK 3/4", 10.21), ("8PSK 3/4", 7.91), ("8PSK 2/3", 6.62), ("QPSK 3/4", 4.03),
               ("QPSK 1/2", 1.00), ("QPSK 1/3", -1.24), ("QPSK 1/4", -2.35)]


def acm(esno: np.ndarray, table, margin=1.0, up_after=5):
    """Index into table per sample: step down at once, step up after a few
    seconds of headroom (hysteresis)."""
    out = np.full(len(esno), len(table) - 1)
    cur = len(table) - 1
    good = 0
    for i, v in enumerate(esno):
        if not np.isfinite(v):
            out[i] = -1
            continue
        best = next((k for k, row in enumerate(table) if v >= row[1] + margin), len(table) - 1)
        if best > cur:
            cur, good = best, 0
        elif best < cur:
            good += 1
            if good >= up_after:
                cur, good = cur - 1, 0
        else:
            good = 0
        out[i] = cur
    return out


def simulate_satcom_flight(name: str, plan: dict, interference_spans):
    rng = np.random.default_rng(plan["seed"])
    thr_e, thr_w, mid, park, *_ = runway_points()
    dt = 0.2
    sim = Sim(UAV, park[0], park[1], BASE_ELEV, 110.0, plan["power"], uav_wind, dt)
    for seg in plan["segments"]():
        sim.run(seg)
    fine = sim_array(sim, 1)
    n_f = len(fine["t"])

    # Turbulence on attitude: stronger low down and near showers.
    rain_here = rain_rate(fine["lat"][::25], fine["lon"][::25], fine["t"][::25])
    rain_here = np.repeat(rain_here, 25)[:n_f]
    agl_ft = (fine["h"] - BASE_ELEV) / FT
    sig_r = 0.5 + 1.2 * np.clip(1 - agl_ft / 4000, 0, 1) + 0.05 * rain_here
    sig_r = np.where(fine["ground"] > 0, 0.15, sig_r)
    roll = fine["phi"] + ar1(rng, n_f, math.exp(-dt / 1.2), 1.0) * sig_r
    pitch = fine["theta"] + ar1(rng, n_f, math.exp(-dt / 1.5), 1.0) * sig_r * 0.45
    heading = fine["psi"]

    e, n, u, rng_km = geo_los(fine["lat"], fine["lon"], fine["h"])
    az_b, el_b = to_body(e, n, u, heading, pitch, roll)
    az_a, el_a = track_antenna(az_b, np.clip(el_b, -15, 90), dt)
    bx, by, bz = unit_from_azel(az_b, el_b)
    ax_, ay_, az_ = unit_from_azel(az_a, el_a)
    point_err = np.degrees(np.arccos(np.clip(bx * ax_ + by * ay_ + bz * az_, -1, 1)))

    s = slice(None, None, 5)                       # 1 Hz telemetry snapshots
    t = fine["t"][s]
    lat, lon, h = fine["lat"][s], fine["lon"][s], fine["h"][s]
    ground = fine["ground"][s] > 0
    tags = fine["tag"][s]
    roll, pitch, heading = roll[s], pitch[s], heading[s]
    az_b, el_b, az_a, el_a, point_err = az_b[s], el_b[s], az_a[s], el_a[s], point_err[s] + 0.12
    e, n, u, rng_km = e[s], n[s], u[s], rng_km[s]
    N = len(t)

    # --- loss terms (dB) --------------------------------------------------
    l_range = 20 * np.log10(rng_km / 37_600.0)
    d_beam = gc_dist(lat, lon, *BEAM_CENTRE)
    theta_b = np.degrees(d_beam / (rng_km * 1000.0))
    l_beam = 12 * (theta_b / BEAM_HPBW) ** 2
    el_pos = np.clip(el_b, 0, 90)
    l_radome = 0.3 + 1.6 * (1 - np.sin(np.radians(el_pos))) ** 3
    d_aft = np.abs(wrap180(az_b - 180.0))
    l_aft = 9.0 * np.clip(1 - (d_aft / 40.0) ** 2, 0, 1) / (1 + np.exp((el_b - 30.0) / 4.0))
    d_side = np.minimum(np.abs(wrap180(az_b - 90.0)), np.abs(wrap180(az_b - 270.0)))
    l_wing = 14.0 * np.clip(1 - (d_side / 55.0) ** 2, 0, 1) / (1 + np.exp((el_b - 15.0) / 2.5))
    l_below = 15.0 / (1 + np.exp(el_b / 2.0))
    geometry = l_radome + l_aft + l_wing + l_below
    l_point_rx = 12 * (point_err / 3.4) ** 2
    l_point_tx = 12 * (np.hypot(point_err, 0.25) / 2.9) ** 2

    # Rain along the slant path below the rain height (approx. ITU-R P.838).
    top_el = np.degrees(np.arcsin(np.clip(u, -1, 1)))
    top_az = np.degrees(np.arctan2(e, n)) % 360
    below = np.clip(RAIN_HEIGHT_KM - h / 1000.0, 0, None)
    path_km = below / np.sin(np.radians(np.clip(top_el, 5, 90)))
    horiz_m = below * 1000.0 / np.tan(np.radians(np.clip(top_el, 5, 90)))
    r_samples = []
    for k in range(4):
        plat, plon = destination(lat, lon, top_az, horiz_m * (k + 0.5) / 4)
        r_samples.append(rain_rate(plat, plon, t))
    rr = np.stack(r_samples)
    fluct = np.exp(0.25 * ar1(rng, N, math.exp(-1 / 20), 1.0))
    a12 = (0.0242 * rr ** 1.152).mean(axis=0) * path_km * fluct
    a14 = (0.0371 * rr ** 1.118).mean(axis=0) * path_km * fluct

    # Interference (forward link) inside a fixed area while the emitter is on.
    d_int = gc_dist(lat, lon, *INTERFERENCE["c"]) / 1000.0
    inside = d_int < INTERFERENCE["r_km"]
    active = np.zeros(N, bool)
    for a_, b_ in interference_spans:
        active |= (t >= a_) & (t < b_)
    c_i = np.where(inside & active, 6.5 + 2.5 * (d_int / INTERFERENCE["r_km"]) ** 2, np.inf)

    hub_out = (t >= HUB_OUTAGE[0]) & (t < HUB_OUTAGE[1])
    h0, h1, hpk = HUB_RAIN
    hub_fade = np.where((t >= h0) & (t < h1), hpk * np.clip(np.sin(np.pi * (t - h0) / (h1 - h0)), 0, None) ** 1.5, 0.0)

    reset = np.zeros(N, bool)
    if name == "satcom-uav-b":
        reset = (t >= t_of("09:55:20")) & (t < t_of("09:56:45"))

    offset = plan["offset_db"]
    fwd_clear = 12.0 - l_range - l_beam - geometry - l_point_rx - offset
    fwd_true = fwd_clear - a12
    fwd_true = -10 * np.log10(10 ** (-fwd_true / 10) + 10 ** (-c_i / 10))
    fwd_true = np.where(hub_out, -15.0, fwd_true)

    # Modem lock: lose lock below -2 dB, reacquire after 3 s above 0 dB + acquisition time.
    locked = np.zeros(N, bool)
    state, above, acq = True, 0, 0
    for i in range(N):
        v = fwd_true[i]
        if reset[i]:
            state, above, acq = False, 0, int(rng.uniform(8, 18))
        elif state and v < -2.0:
            state, above, acq = False, 0, int(rng.uniform(8, 18))
        elif not state:
            above = above + 1 if v > 0.0 else 0
            if above >= 3:
                acq -= 1
                if acq <= 0:
                    state = True
        locked[i] = state
    fwd_rep = fwd_true + rng.normal(0, 0.22, N)
    fwd_rep = np.where(locked, fwd_rep, np.clip(fwd_true, -8, -2.5) + rng.normal(0, 0.7, N))

    # Return link with uplink power control (target 9.5 dB, 2 s feedback delay).
    avail = 15.0 - l_range - 0.8 * l_beam - geometry - l_point_tx - a14 - hub_fade - offset
    tx_on = locked & ~ground & ~hub_out
    ret = np.full(N, np.nan)
    backoff = 5.0
    hist = [9.5, 9.5]
    for i in range(N):
        if not tx_on[i]:
            backoff = 5.0
            hist = [9.5, 9.5]
            continue
        ret[i] = avail[i] - backoff
        meas = hist[0]
        hist = [hist[1], ret[i]]
        backoff = min(14.0, max(0.0, backoff + 0.3 * (meas - 9.5)))   # slow loop: stable with the 2 s delay
    ret_rep = ret + rng.normal(0, 0.18, N)
    airborne_muted = ~ground & ~tx_on
    ret_rep = np.where(airborne_muted, rng.normal(-3.0, 0.8, N), ret_rep)
    rssi = np.where(np.isfinite(ret), -57.0 + (ret - 9.5) + rng.normal(0, 0.4, N), np.nan)
    rssi = np.where(airborne_muted, rng.normal(-96, 1.2, N), rssi)
    tx_power = np.where(tx_on, 40.0 - (avail - np.nan_to_num(ret)), np.nan)    # max power minus UPC backoff

    rate_idx = acm(np.where(tx_on, ret_rep, np.nan), MODCODS_RETURN)
    rate = np.array([MODCODS_RETURN[k][2] if k >= 0 else "" for k in rate_idx], dtype=object)
    rate = np.where(ground, "TX Inhibit", rate)
    rate = np.where(airborne_muted, "No Lock", rate)
    fwd_mc_idx = acm(np.where(locked, fwd_rep, np.nan), MODCODS_FWD, margin=1.0)
    fwd_mc = np.array([MODCODS_FWD[k][0] if k >= 0 else "" for k in fwd_mc_idx], dtype=object)
    modem = np.where(hub_out & ~locked, "NO CARRIER", np.where(locked, "LOCKED", "ACQUIRING"))

    # Altimetry: GPS (geometric) vs baro (pressure altitude, QNH falling with the front).
    qnh = 1018.0 - 9.0 * np.clip((t - t_of("07:00")) / (6 * 3600), 0, 1)
    isa_dev = 5.0
    true_ft = h / FT
    gps_alt = true_ft + rng.normal(0, 10, N)
    baro_alt = (true_ft - (qnh - 1013.25) * 27.3) / (1 + isa_dev / 288.0) + rng.normal(0, 4, N)

    we_wn = np.array([uav_wind(float(hh), float(tt)) for hh, tt in zip(h[::10], t[::10])])
    we = np.repeat(we_wn[:, 0], 10)[:N]
    wn = np.repeat(we_wn[:, 1], 10)[:N]
    tas = fine["tas"][s]
    psi_r = np.radians(heading)
    gs_kt = np.where(ground, tas, np.hypot(tas * np.sin(psi_r) + we, tas * np.cos(psi_r) + wn)) / 0.514444

    cols = {
        "t": t, "lat": lat, "lon": lon, "heading": (heading + rng.normal(0, 0.15, N)) % 360,
        "pitch": pitch, "roll": roll, "gps_alt": gps_alt, "baro_alt": baro_alt,
        "ant_az": (az_a + rng.normal(0, 0.1, N)) % 360, "ant_rx_el": el_a + rng.normal(0, 0.08, N),
        "ant_tx_el": el_a + 0.25 + rng.normal(0, 0.08, N),
        "uav_esno": fwd_rep, "gdt_esno": ret_rep, "gdt_rssi": rssi, "rate": rate,
        "airspeed_kt": tas / 0.514444, "gs_kt": gs_kt, "vs_fpm": fine["vs"][s] / FT * 60,
        "modem": modem, "fwd_modcod": fwd_mc, "tx_power": tx_power,
    }
    truth = dict(t=t, ground=ground, tags=tags, a12=a12, a14=a14, c_i=c_i, inside=inside, active=active,
                 hub_out=hub_out, hub_fade=hub_fade, reset=reset, geometry=geometry, locked=locked,
                 fwd_clear=fwd_clear, el_b=el_b, offset=offset, tx_on=tx_on)
    return cols, truth


def write_satcom(name: str, cols: dict, truth: dict, rng) -> list[dict]:
    """Writes the CSV with realistic logging artefacts; returns data-quality events."""
    N = len(cols["t"])
    keep = np.ones(N, bool)
    events: list[dict] = []
    airborne_idx = np.flatnonzero(~truth["ground"])
    for _ in range(int(rng.integers(4, 8))):                 # recorder gaps
        i = int(rng.choice(airborne_idx))
        L = int(rng.integers(2, 35))
        keep[i:i + L] = False
        events.append(dict(type="logging_gap", a=i, b=min(N - 1, i + L - 1), link="n/a", peak="",
                           expected="data-quality", note=f"{L} s with no rows"))
    dup = set(int(i) for i in rng.choice(airborne_idx, 4, replace=False))
    glitch = set(int(i) for i in rng.choice(airborne_idx, 2, replace=False))
    for i in sorted(glitch):
        events.append(dict(type="gps_glitch", a=i, b=i, link="n/a", peak="", expected="data-quality",
                           note="one-sample position/altitude jump (multipath)"))
    blank_ant = []
    for _ in range(4):
        i = int(rng.choice(airborne_idx))
        blank_ant.append((i, i + int(rng.integers(2, 6))))
        events.append(dict(type="blank_fields", a=i, b=blank_ant[-1][1], link="n/a", peak="",
                           expected="data-quality", note="antenna angles missing"))
    i0 = int(rng.choice(airborne_idx))
    blank_baro = (i0, i0 + 10)
    events.append(dict(type="blank_fields", a=i0, b=i0 + 10, link="n/a", peak="", expected="data-quality",
                       note="baro altitude missing"))

    header = ["Timestamp", "Latitude", "Longitude", "Heading", "Pitch", "Roll", "GPS Alt", "Baro Alt",
              "Ant Mech Az", "Antenna RX Elevation", "Antenna TX Elevation", "UAV EsNo", "GDT EsNo",
              "GDT RSSI", "Inbound Rate", "Airspeed kt", "Ground Speed kt", "Vertical Speed fpm",
              "Modem State", "Fwd MODCOD", "Tx Power dBm"]

    def f(v, nd):
        return "" if not np.isfinite(v) else f"{v:.{nd}f}"

    path = OUT_DIR / f"{name}.csv"
    with path.open("w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(header)
        for i in range(N):
            if not keep[i]:
                continue
            lat, lon, galt = cols["lat"][i], cols["lon"][i], cols["gps_alt"][i]
            if i in glitch:
                lat += rng.normal(0, 0.004)
                lon += rng.normal(0, 0.004)
                galt += rng.choice([-1, 1]) * rng.uniform(250, 600)
            ant = [cols["ant_az"][i], cols["ant_rx_el"][i], cols["ant_tx_el"][i]]
            if any(a <= i <= b for a, b in blank_ant):
                ant = [np.nan] * 3
            baro = np.nan if blank_baro[0] <= i <= blank_baro[1] else cols["baro_alt"][i]
            ts = f"{SAT_DATE} {hms(cols['t'][i])}"
            row = [ts, f"{lat:.6f}", f"{lon:.6f}", f(cols["heading"][i], 1), f(cols["pitch"][i], 2),
                   f(cols["roll"][i], 2), f(galt, 0), f(baro, 0), f(ant[0], 1), f(ant[1], 2), f(ant[2], 2),
                   f(cols["uav_esno"][i], 1), f(cols["gdt_esno"][i], 1), f(cols["gdt_rssi"][i], 1),
                   cols["rate"][i], f(cols["airspeed_kt"][i], 0), f(cols["gs_kt"][i], 0),
                   f(cols["vs_fpm"][i], 0), cols["modem"][i], cols["fwd_modcod"][i], f(cols["tx_power"][i], 1)]
            w.writerow(row)
            if i in dup:
                w.writerow(row)
    for i in sorted(dup):
        events.append(dict(type="duplicate_row", a=i, b=i, link="n/a", peak="", expected="data-quality",
                           note="row written twice"))
    print(f"Wrote {path.relative_to(OUT_DIR.parent)} ({int(keep.sum()) + len(dup)} rows)")
    return events


def satcom_events(name: str, tr: dict) -> list[dict]:
    t = tr["t"]
    ev: list[dict] = []
    air = ~tr["ground"]

    def add(kind, mask, link, peak_arr, expected, note, min_len=3, join=10):
        for a, b in runs(mask, min_len=min_len, join=join):
            pk = float(np.nanmax(peak_arr[a:b + 1])) if peak_arr is not None else float("nan")
            ev.append(dict(type=kind, a=a, b=b, link=link, peak=pk, expected=expected, note=note))

    add("hub_outage", tr["hub_out"] & air, "both", None, "flag", "hub carrier lost for every airborne UAV")
    add("modem_reset", tr["reset"], "both", None, "flag", "terminal modem reboot")
    add("rain_fade", tr["a12"] > 1.0, "both", tr["a12"], "flag",
        "shower on the slant path below the rain height (return fade ~1.3x)", join=20)
    deg_int = tr["fwd_clear"] - (-10 * np.log10(10 ** (-tr["fwd_clear"] / 10) + 10 ** (-tr["c_i"] / 10)))
    add("rf_interference", (deg_int > 1.5) & air, "forward", deg_int, "flag",
        "interferer inside a fixed area; recurs at the same place", join=25)
    add("hub_rain_return", (tr["hub_fade"] > 1.0) & air, "return", tr["hub_fade"], "flag (GDT signals)",
        "rain at the hub: return link only, partly absorbed by uplink power control")
    geo_excess = tr["geometry"] - 0.45
    add("airframe_blockage", (geo_excess > 2.0) & air, "both", geo_excess, "explained",
        "wing or V-tail between antenna and satellite in a turn: flight dynamics explains it", min_len=2, join=3)
    if tr["offset"] > 0:
        a, b = int(np.flatnonzero(air)[0]), int(np.flatnonzero(air)[-1])
        ev.append(dict(type="degraded_terminal", a=a, b=b, link="both", peak=tr["offset"],
                       expected="whole-flight", note="wet/damaged radome: the whole flight runs ~1.8 dB low"))
    tx = tr["tx_on"].astype(int)
    starts = np.flatnonzero(np.diff(tx) == 1) + 1
    settle = np.zeros(len(t), bool)
    for k in starts:
        settle[k:k + 30] = True
    add("tx_startup", settle & air, "return", None, "n/a",
        "uplink power control settling after TX is enabled (takeoff, or after reacquisition)", min_len=1, join=0)
    ground_unlock = (~tr["locked"]) & tr["ground"]
    add("ground_blockage", ground_unlock, "forward", None, "n/a", "parked/taxiing behind buildings", min_len=5)
    for e_ in ev:
        e_["flight"] = name
    return ev


def generate_satcom() -> list[dict]:
    rng_int = np.random.default_rng(5)
    spans = telegraph(rng_int, t_of("05:00"), t_of("16:00"))
    all_events: list[dict] = []
    for name, plan in satcom_plans().items():
        cols, truth = simulate_satcom_flight(name, plan, spans)
        rng = np.random.default_rng(plan["seed"] + 100)
        dq = write_satcom(name, cols, truth, rng)
        for e_ in dq:
            e_["flight"] = name
        evs = satcom_events(name, truth) + dq
        for e_ in evs:
            e_["start"] = f"{SAT_DATE} {hms(truth['t'][e_['a']])}"
            e_["end"] = f"{SAT_DATE} {hms(truth['t'][e_['b']])}"
            e_["duration_s"] = int(round(truth["t"][e_["b"]] - truth["t"][e_["a"]])) + 1
        all_events += evs
    return all_events


# =============================================================================
# SUPERNOVA: four business jets, 23-24 Nov 2026
# =============================================================================

AIRPORTS = {
    #       gate (lat, lon)        runway threshold        hdg   elev  gate obstruction
    "TLV": dict(gate=(32.0090, 34.8790), thr=(32.0063, 34.9030), hdg=255.0, elev=40.0, gate_obs=0.25),
    "ATH": dict(gate=(37.9330, 23.9490), thr=(37.9180, 23.9370), hdg=35.0, elev=94.0, gate_obs=0.15),
    "LCA": dict(gate=(34.8790, 33.6290), thr=(34.8890, 33.6390), hdg=220.0, elev=2.0, gate_obs=0.05),
    "FCO": dict(gate=(41.7990, 12.2460), thr=(41.8240, 12.2310), hdg=160.0, elev=4.0, gate_obs=0.30),
    "ETM": dict(gate=(29.7230, 35.0060), thr=(29.7080, 35.0050), hdg=30.0, elev=88.0, gate_obs=0.0),
    "RHO": dict(gate=(36.4040, 28.0910), thr=(36.3990, 28.0740), hdg=70.0, elev=6.0, gate_obs=0.10),
}
GROUND_STATIONS = [(37.95, 23.70), (37.50, 15.05)]        # assumed sites, not real ones
JAM_ZONE = dict(c=(32.70, 34.40), a_km=120.0, b_km=85.0)  # synthetic E-Med GNSS interference area
NO_SERVICE = dict(c=(33.90, 31.50), r_km=50.0)            # synthetic
SPOOF_TARGET = (33.8209, 35.4884)
TLV_RAIN = (datetime(2026, 11, 24, 6, 20), datetime(2026, 11, 24, 8, 10))
SN_DT, SN_EVERY = 0.5, 10                                  # 0.5 s sim, one row per 5 s

FLEET = [
    dict(tail="4X-SNA", terminal="UT-7A21", seed=401, version=["2026.44.1", "2026.44.1"], legs=[
        ("2026-11-23", "07:05", "TLV", "ATH", 11_300), ("2026-11-23", "10:20", "ATH", "TLV", 11_900),
        ("2026-11-24", "08:00", "TLV", "LCA", 7_600), ("2026-11-24", "10:00", "LCA", "TLV", 8_200)]),
    dict(tail="4X-SNB", terminal="UT-7B54", seed=402, version=["2026.44.1", "2026.44.1"], legs=[
        ("2026-11-23", "06:40", "TLV", "FCO", 11_900), ("2026-11-24", "11:30", "FCO", "TLV", 11_300)]),
    dict(tail="4X-SNC", terminal="UT-7C08", seed=403, version=["2026.44.1", "2026.47.0"], legs=[
        ("2026-11-23", "06:15", "TLV", "LCA", 7_600), ("2026-11-23", "07:50", "LCA", "TLV", 8_200),
        ("2026-11-23", "13:00", "TLV", "ETM", 7_000), ("2026-11-24", "07:00", "ETM", "TLV", 7_600),
        ("2026-11-24", "09:30", "TLV", "ATH", 11_300), ("2026-11-24", "12:45", "ATH", "TLV", 11_900)]),
    dict(tail="4X-SND", terminal="UT-7D93", seed=404, version=["2026.44.1", "2026.44.1"], legs=[
        ("2026-11-23", "09:00", "TLV", "RHO", 10_700), ("2026-11-23", "11:40", "RHO", "TLV", 11_300),
        ("2026-11-24", "06:30", "TLV", "ETM", 7_000), ("2026-11-24", "08:15", "ETM", "TLV", 7_600)]),
]


def jet_wind(h: float, t: float) -> tuple[float, float]:
    speed = 8.0 + 42.0 * min(1.0, max(0.0, h / 11_000.0)) ** 1.2
    rad = math.radians(272.0 + 180.0)
    return speed * math.sin(rad), speed * math.cos(rad)


def jet_tas(h: float) -> float:
    return float(np.interp(h, [0, 3000, 8000, 11000], [130, 150, 210, 232]))


def leg_segments(dep: str, arr: str, cruise: float, t_push: float, hold: bool) -> list[Segment]:
    A, B = AIRPORTS[dep], AIRPORTS[arr]
    thr_far = destination(*A["thr"], A["hdg"], 3000.0)
    climb_out = destination(*A["thr"], A["hdg"], 14_000.0)
    taxi = line([A["gate"], destination(*A["gate"], A["hdg"] + 90, 400.0),
                 destination(*A["thr"], A["hdg"] - 90, 250.0), A["thr"]])
    gs = math.tan(math.radians(3.0))
    faf = destination(*B["thr"], B["hdg"] + 180, 15_000.0)
    iaf = destination(*B["thr"], B["hdg"] + 180, 30_000.0)
    # Join the extended centreline from the side the aircraft arrives on.
    side = 1 if float(wrap180(gc_bearing(*B["thr"], *A["thr"]) - (B["hdg"] + 180))) > 0 else -1
    base_pt = destination(*B["thr"], B["hdg"] + 180 + side * 45, 34_000.0)
    route = [climb_out]
    if dep == "TLV":
        route.append((32.10, 34.30))
    if arr == "TLV":
        route += [(32.35, 34.55), (32.22, 35.02)]
    route += [base_pt, iaf]
    h_iaf = B["elev"] + 1500.0

    def enroute_alt(sim, fol):
        tod = (cruise - h_iaf) / 0.042
        return cruise if fol.remaining_m() > tod else h_iaf

    def glide(sim, fol):
        return B["elev"] + _dist(sim.lat, sim.lon, *B["thr"]) * gs - 5.0

    segs = [
        Segment("hold", until=t_push, tag="gate"),
        Segment("ground", path=taxi, tag="taxi"),
        Segment("hold", duration=60, tag="taxi"),
        Segment("takeoff", path=line([A["thr"], thr_far, climb_out]), alt=A["elev"] + 900, tag="takeoff"),
        Segment("air", path=line(route), alt=enroute_alt, tas=jet_tas, tag="enroute"),
    ]
    if hold:
        segs.append(Segment("air", path=racetrack(32.40, 34.50, 75.0, 7000.0, 3000.0, True), closed=True,
                            until=-1, alt=4500.0, tas=118.0, tag="holding"))
    segs += [
        Segment("air", path=line([iaf, faf]), alt=h_iaf, tas=95.0, tag="approach"),
        Segment("air", path=line([faf, B["thr"], destination(*B["thr"], B["hdg"], 3000.0)]), alt=glide, tas=72.0,
                field_elev=B["elev"], tag="final"),
        Segment("landing", path=line([destination(*B["thr"], B["hdg"], 600.0), destination(*B["thr"], B["hdg"], 2600.0)]),
                field_elev=B["elev"], tag="rollout"),
        Segment("ground", path=line([destination(*B["thr"], B["hdg"], 2600.0),
                                     destination(*B["gate"], B["hdg"] + 90, 400.0), B["gate"]]), tag="taxi"),
    ]
    return segs


def simulate_tail(cfg: dict):
    by_day: dict[str, list] = {}
    for leg in cfg["legs"]:
        by_day.setdefault(leg[0], []).append(leg)
    days = []
    for d_i, (day, legs) in enumerate(sorted(by_day.items())):
        first = legs[0]
        A = AIRPORTS[first[2]]
        t0 = t_of(first[1]) - 45 * 60
        sim = Sim(JET, A["gate"][0], A["gate"][1], A["elev"], (A["hdg"] + 90) % 360, t0, jet_wind, SN_DT)
        for k, (_, t_push, dep, arr, cruise) in enumerate(legs):
            hold = cfg["tail"] == "4X-SNB" and day == "2026-11-24" and arr == "TLV"
            segs = leg_segments(dep, arr, cruise, t_of(t_push), hold)
            for seg in segs:
                if seg.tag == "holding":
                    seg.until = sim.t + 480.0
                sim.run(seg)
            if k + 1 < len(legs):
                next_push = t_of(legs[k + 1][1])
                if next_push - sim.t > 2 * 3600:     # long turnaround: terminal off, back on 45 min before
                    sim.run(Segment("hold", duration=15 * 60, tag="gate"))
                    sim.t = next_push - 45 * 60
                continue
            sim.run(Segment("hold", duration=15 * 60, tag="gate"))
        arr_ = sim_array(sim, SN_EVERY)
        arr_["day"] = day
        arr_["day_index"] = d_i
        arr_["airport"] = np.array([_nearest_airport(la, lo) for la, lo in zip(arr_["lat"], arr_["lon"])], dtype=object)
        days.append(arr_)
    return days


def _nearest_airport(lat, lon):
    best, bd = "", 1e18
    for k, ap in AIRPORTS.items():
        d = (ap["gate"][0] - lat) ** 2 + ((ap["gate"][1] - lon) * math.cos(math.radians(lat))) ** 2
        if d < bd:
            best, bd = k, d
    return best


def supernova_day(cfg: dict, day: dict, rng) -> tuple[list[list], list[dict]]:
    t, lat, lon, h = day["t"], day["lat"].copy(), day["lon"].copy(), day["h"].copy()
    N = len(t)
    ground = day["ground"] > 0
    vg, vs, phi = day["vg"], day["vs"], day["phi"]
    tags = day["tag"]
    date = datetime.fromisoformat(day["day"])
    abs_t = np.array([date + timedelta(seconds=float(x)) for x in t])
    events: list[dict] = []

    def add(kind, mask, expected, note, peak=None, min_len=2, join=3):
        for a, b in runs(mask, min_len=min_len, join=join):
            pk = "" if peak is None else f"{float(np.nanmax(peak[a:b + 1])):.1f}"
            events.append(dict(type=kind, a=a, b=b, peak=pk, expected=expected, note=note))

    # --- obstruction -----------------------------------------------------------
    gate_d = np.array([gc_dist(la, lo, *AIRPORTS[ap]["gate"]) for la, lo, ap in zip(lat, lon, day["airport"])])
    gate_obs = np.array([AIRPORTS[ap]["gate_obs"] for ap in day["airport"]])
    at_gate = ground & (gate_d < 250) & (vg < 1.0)
    near_bldg = ground & ~at_gate & (gate_d < 1300)
    mult = np.clip(1.0 + 0.35 * ar1(rng, N, 0.97, 1.0), 0.3, 1.8)
    obs_frac = np.where(at_gate, gate_obs * mult, 0.0)
    flick = (ar1(rng, N, 0.8, 1.0) > 0.6) & near_bldg
    obs_frac = obs_frac + np.where(flick, 0.08, 0.0)
    obs_frac = obs_frac + np.clip((np.abs(phi) - 15.0) / 30.0, 0, 1) * 0.35 * ~ground
    obstructions = np.round(obs_frac * 24).astype(int)

    # --- environment and faults -------------------------------------------------
    dx = gc_dist(JAM_ZONE["c"][0], lon, JAM_ZONE["c"][0], JAM_ZONE["c"][1]) / 1000.0
    dy = gc_dist(lat, JAM_ZONE["c"][1], JAM_ZONE["c"][0], JAM_ZONE["c"][1]) / 1000.0
    rho = np.hypot(dx / JAM_ZONE["a_km"], dy / JAM_ZONE["b_km"])
    jam_on = ar1(rng, N, 0.995, 1.0) > -1.0
    jammed = (rho < 0.7) & jam_on
    degraded = (rho < 1.0) & ~jammed & jam_on

    spoof = np.zeros(N, bool)
    if cfg["tail"] == "4X-SNA" and day["day"] == "2026-11-23":
        cand = np.flatnonzero((tags == "enroute") & jammed)
        if len(cand):
            k0 = int(cand[0]) + 6
            spoof[k0:k0 + 36] = True                 # 3 minutes
            jammed &= ~spoof

    fw = np.zeros(N, bool)
    version = cfg["version"][day["day_index"]]
    if version == "2026.47.0":
        i = 0
        air_idx = ~ground
        while i < N:
            i += int(rng.uniform(120, 300))          # 10-25 min between bursts
            L = int(rng.uniform(4, 18))              # 20-90 s
            if i + L < N and air_idx[i:i + L].all():
                fw[i:i + L] = True

    reboot_gap = np.zeros(N, bool)
    reacq = np.zeros(N, bool)
    if cfg["tail"] == "4X-SND" and day["day"] == "2026-11-23":
        k0 = int(np.argmin(np.abs(t - t_of("12:31"))))
        reboot_gap[k0:k0 + 20] = True                # 100 s, no telemetry at all
        reacq[k0 + 20:k0 + 25] = True

    no_svc = (gc_dist(lat, lon, *NO_SERVICE["c"]) / 1000.0 < NO_SERVICE["r_km"]) & ~ground
    rain_db = np.zeros(N)
    in_rain_window = np.array([TLV_RAIN[0] <= x <= TLV_RAIN[1] for x in abs_t])
    near_tlv = gc_dist(lat, lon, *AIRPORTS["TLV"]["gate"]) < 40_000
    low = h < 2500
    rain_mask = in_rain_window & near_tlv & low
    if rain_mask.any():
        prof = np.array([math.sin(math.pi * (x - TLV_RAIN[0]).total_seconds() /
                                  (TLV_RAIN[1] - TLV_RAIN[0]).total_seconds()) for x in abs_t])
        rain_db = np.where(rain_mask, np.clip(5.5 * prof * np.exp(0.2 * ar1(rng, N, 0.9, 1.0)), 0, None), 0.0)

    # --- 15 s reconfiguration intervals (globally synchronised at :12/:27/:42/:57) --
    sec = np.array([x.hour * 3600 + x.minute * 60 + x.second for x in abs_t]) + day["day_index"] * 86400
    interval = np.floor((sec - 12) / 15).astype(int)
    uniq, inv = np.unique(interval, return_inverse=True)
    sq_step = rng.normal(0, 1.8, len(uniq))[inv]
    lat_step = rng.normal(0, 4.0, len(uniq))[inv]
    boundary = (np.floor((sec - 12) / 15) != np.floor((sec - 5 - 12) / 15))
    spike = boundary & (rng.random(N) < 0.4)

    # --- link metrics ---------------------------------------------------------------
    sq = (93.0 + np.where(h > 3000, 1.5, 0.0) - np.where(ground, 2.0, 0.0) + sq_step
          + ar1(rng, N, 0.9, 1.2) - 140 * obs_frac - 3.5 * rain_db
          - np.where(jammed, 6.0, np.where(degraded, 2.0, 0.0))
          - np.where(fw, rng.uniform(15, 35, N), 0.0))
    ramp = np.zeros(N)
    for a, b in runs(reacq):
        ramp[a:b + 1] = np.linspace(60, 10, b - a + 1)
    sq = sq - ramp
    sq = np.where(no_svc, rng.uniform(0, 3, N), sq)
    sq = np.clip(sq, 0, 100)

    d_gs = np.min([gc_dist(lat, lon, *g) for g in GROUND_STATIONS], axis=0) / 1000.0
    rtt = (19.0 + 0.0137 * d_gs + np.where(d_gs > 1000, 8 + 0.004 * (d_gs - 1000), 0.0) + lat_step
           + rng.gamma(2.0, 2.5, N) + np.where(spike, rng.uniform(10, 40, N), 0.0)
           + np.clip(70 - sq, 0, None) * 1.5 + np.where(fw, rng.uniform(60, 200, N), 0.0)
           + np.where(jammed, rng.uniform(0, 10, N), 0.0))
    pdr = (0.15 + 100.0 / (1 + np.exp(-(35 - sq) / 5)) + np.where(spike, rng.uniform(0.3, 1.5, N), 0.0)
           + np.where(fw, rng.uniform(3, 12, N), 0.0) + np.abs(rng.normal(0, 0.1, N)))
    pdr = np.where(no_svc, 100.0, np.clip(pdr, 0, 100))
    rtt = np.where(no_svc, np.nan, rtt)

    cabin = (~ground) & (h > 3000)
    demand_dl = np.where(cabin, rng.lognormal(math.log(45), 0.45, N), rng.lognormal(math.log(5), 0.6, N))
    demand_ul = np.where(cabin, rng.lognormal(math.log(7), 0.5, N), rng.lognormal(math.log(1.2), 0.6, N))
    cap = np.clip((sq - 20) / 75, 0, 1) ** 1.5
    metro = np.min([gc_dist(lat, lon, *AIRPORTS[k]["gate"]) for k in ("TLV", "ATH", "FCO")], axis=0) < 100_000
    load = np.where(metro & (h < 6000), 0.6, 1.0)
    dl = np.minimum(demand_dl, 240 * cap * load) * (1 - pdr / 100)
    ul_cap = np.where(h > 17_000 * FT, 33.0, 20.0)
    ul = np.minimum(demand_ul, ul_cap * cap) * (1 - pdr / 100)

    sats = np.where(ground, 13 + rng.normal(0, 2, N), 17 + rng.normal(0, 1.5, N))
    sats = np.where(degraded, rng.uniform(4, 9, N), sats)
    sats = np.where(jammed, rng.uniform(0, 3.4, N), sats)
    sats = np.where(spoof, 9 + rng.normal(0, 0.5, N), sats)
    sats = np.clip(np.round(sats), 0, 30).astype(int)
    sigma = np.where(ground, 3.5 + np.abs(rng.normal(0, 1.2, N)), 1.8 + np.abs(rng.normal(0, 0.6, N)))
    sigma = np.where(degraded, rng.uniform(15, 80, N), sigma)
    sigma = np.where(jammed, np.nan, sigma)
    gps_ready = np.where(sats >= 4, "true", "false")

    rep_lat, rep_lon, rep_h = lat.copy(), lon.copy(), h.copy()
    rep_vg, rep_vs = vg * 3.6, vs * 3.6
    last = 0
    for i in range(N):                                  # jammed: the fix freezes at its last value
        if jammed[i]:
            rep_lat[i], rep_lon[i], rep_h[i] = rep_lat[last], rep_lon[last], rep_h[last]
            rep_vg[i], rep_vs[i] = rep_vg[last], rep_vs[last]
        else:
            last = i
    rep_lat = np.where(spoof, SPOOF_TARGET[0] + rng.normal(0, 2e-5, N), rep_lat)
    rep_lon = np.where(spoof, SPOOF_TARGET[1] + rng.normal(0, 2e-5, N), rep_lon)
    rep_h = np.where(spoof, 26.0, rep_h)
    rep_vg = np.where(spoof, 0.0, rep_vg)
    rep_vs = np.where(spoof, 0.0, rep_vs)

    warnings = np.where(obstructions > 0, "obstructed", "")
    warnings = np.where(jammed | degraded, "gnss_degraded", warnings)
    warnings = np.where(spoof, "unexpected_location", warnings)

    # Uptime: from power-on (a gap in the timeline is a power cycle); resets after the reboot.
    up = np.empty(N)
    starts = np.concatenate([[0], np.flatnonzero(np.diff(t) > 60) + 1, [N]])
    for a, b in zip(starts[:-1], starts[1:]):
        up[a:b] = t[a:b] - t[a] + rng.uniform(30, 90)
    if reboot_gap.any():
        k1 = int(np.flatnonzero(reboot_gap)[-1]) + 1
        up[k1:] = t[k1:] - t[k1] + 20.0

    keep = ~reboot_gap
    rows = []
    for i in np.flatnonzero(keep):
        x = abs_t[i]
        rows.append([
            x.strftime("%d/%m/%Y"), x.strftime("%H:%M:%S"), f"{rep_lat[i]:.6f}", f"{rep_lon[i]:.6f}",
            cfg["terminal"], f"{dl[i]:.2f}", f"{ul[i]:.2f}", "" if not np.isfinite(rtt[i]) else f"{rtt[i]:.1f}",
            f"{pdr[i]:.2f}", f"{sq[i]:.1f}", int(up[i]), int(obstructions[i]), version, cfg["tail"],
            f"{rep_h[i]:.0f}", f"{rep_vg[i]:.1f}", f"{rep_vs[i]:.1f}", int(sats[i]), gps_ready[i],
            "" if not np.isfinite(sigma[i]) else f"{sigma[i]:.1f}", warnings[i],
        ])

    add("no_service_area", no_svc, "flag", "synthetic no-service area: zero throughput, 100% drop, no RTT",
        min_len=2)
    add("terminal_reboot", reboot_gap | reacq, "flag", "100 s with no telemetry, uptime resets, then reacquisition",
        min_len=1)
    add("firmware_regression", fw, "flag", f"bursts on {version}: signal, RTT and drops degrade", min_len=1, join=0)
    add("rain_at_tlv", rain_mask & (rain_db > 1.0), "flag", "showers at TLV while on the ground or low",
        peak=rain_db, min_len=2, join=6)
    add("gnss_jamming", jammed, "data-quality", "no fix: position frozen, sats 0-3, GPS not ready, small SQ dip",
        min_len=2, join=6)
    add("gnss_spoofing", spoof, "data-quality", "position reported at a false fixed location with GPS ready",
        min_len=1)
    add("gate_obstruction", at_gate & (obstructions > 0), "explained (with obstructions)",
        "terminal buildings block part of the sky at the gate", min_len=6, join=6)
    add("turn_obstruction", (~ground) & (obstructions > 0), "explained (with obstructions)",
        "steep bank in a turn or a hold", min_len=1, join=2)
    for e_ in events:
        e_["flight"] = cfg["tail"]
        e_["start"] = f"{abs_t[e_['a']]:%Y-%m-%d %H:%M:%S}"
        e_["end"] = f"{abs_t[e_['b']]:%Y-%m-%d %H:%M:%S}"
        e_["duration_s"] = int(round(t[e_["b"]] - t[e_["a"]] + SN_EVERY * SN_DT))
        e_["link"] = "n/a"
    return rows, events


def generate_supernova() -> list[dict]:
    header = ["Date", "Time", "Latitude", "Longitude", "Terminal Id", "Download Mbps", "Upload Mbps",
              "Latency Ms", "Ping Drop Rate", "Signal Quality", "Uptime Sec", "Obstructions",
              "Software Version", "Tail Number", "Altitude", "Horizontal Speed", "Vertical Speed",
              "GPS Satellites", "GPS Ready", "Sigma M", "Warnings"]
    all_rows, all_events = [], []
    for cfg in FLEET:
        rng = np.random.default_rng(cfg["seed"])
        for day in simulate_tail(cfg):
            rows, evs = supernova_day(cfg, day, rng)
            all_rows += rows
            all_events += evs
    path = OUT_DIR / "supernova-fleet.csv"
    with path.open("w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(header)
        w.writerows(all_rows)
    print(f"Wrote {path.relative_to(OUT_DIR.parent)} ({len(all_rows)} rows across {len(FLEET)} tails)")
    return all_events


def write_truth(name: str, events: list[dict]):
    path = OUT_DIR / name
    cols = ["flight", "type", "start", "end", "duration_s", "link", "peak", "expected", "note"]
    with path.open("w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(cols)
        for e_ in sorted(events, key=lambda e: (e["flight"], e["start"])):
            pk = e_.get("peak", "")
            if isinstance(pk, float):
                pk = "" if not math.isfinite(pk) else f"{pk:.1f}"
            w.writerow([e_["flight"], e_["type"], e_["start"], e_["end"], e_["duration_s"], e_.get("link", ""),
                        pk, e_["expected"], e_["note"]])
    print(f"Wrote {path.relative_to(OUT_DIR.parent)} ({len(events)} events)")


if __name__ == "__main__":
    OUT_DIR.mkdir(exist_ok=True)
    write_truth("satcom-ground-truth.csv", generate_satcom())
    write_truth("supernova-ground-truth.csv", generate_supernova())
