"""Flight Debrief's role registry, ported from
src/flightdebrief/lib/schema/roles.ts. Order and synonym lists matter (they
affect auto-mapping tie-breaking) — kept identical to the source."""

from __future__ import annotations

from app.lib.schema_roles import RoleSpec

FLIGHTDEBRIEF_ROLES: list[RoleSpec] = [
    RoleSpec(
        id="date", label="Date", data_type="date", required=False, storage="string", core=True,
        synonyms=["date", "day", "flightdate", "flight_date"],
        description="Calendar date (dd/mm/yyyy). Superseded by `timestamp` when present; kept for back-compat.",
    ),
    RoleSpec(
        id="time", label="Time", data_type="timestamp", required=False, storage="Float64", core=True,
        synonyms=["time", "clock", "timeofday", "time_of_day"],
        description="Time of day (hh:mm:ss), combined with Date. Superseded by `timestamp` when present.",
    ),
    RoleSpec(
        id="timestamp", label="Timestamp", data_type="timestamp", required=False, storage="Float64", core=True,
        synonyms=["timestamp", "time_stamp", "datetime", "date_time"],
        description="Combined absolute date+time, e.g. 'yyyy-mm-dd hh:mm:ss.ffffff+00:00'. "
        "Preferred over separate Date+Time columns when present.",
    ),
    RoleSpec(
        id="lat", label="Latitude", unit="deg", data_type="numeric", required=True, storage="Float64", core=True,
        synonyms=["lat", "latitude", "gps_lat", "gpslat", "y", "position_lat"],
    ),
    RoleSpec(
        id="lon", label="Longitude", unit="deg", data_type="numeric", required=True, storage="Float64", core=True,
        synonyms=["lon", "lng", "long", "longitude", "gps_lon", "gpslon", "x", "position_lon", "longtitude"],
    ),
    RoleSpec(
        id="altitude", label="Altitude", unit="ft", data_type="numeric", required=False, storage="Float64", core=True,
        # NOTE: deliberately no bare "alt" synonym — it's too short and would
        # fuzzy-substring-match unrelated real-world columns like
        # `uav_apl_alt_cmd_rpt_vir` (a commanded setpoint, not real altitude).
        synonyms=["altitude", "height", "agl"],
    ),
    RoleSpec(
        id="altitudeGps", label="GPS altitude", unit="ft", data_type="numeric", required=False,
        storage="Float64", core=True,
        synonyms=["uav_gps_altitude_rpt"],
        description="One of possibly several altitude sources shown with a toggle in the UI.",
    ),
    RoleSpec(
        id="altitudeReported", label="Reported altitude", unit="ft", data_type="numeric", required=False,
        storage="Float64", core=True,
        synonyms=["uav_alt_rpt"],
        description="One of possibly several altitude sources shown with a toggle in the UI.",
    ),
    RoleSpec(
        id="speedKmh", label="Speed", unit="km/h", data_type="numeric", required=False, storage="Float32", core=True,
        synonyms=["speed", "speedkmh", "speed_kmh", "groundspeed", "velocity"],
    ),
    RoleSpec(
        id="fuelPercent", label="Fuel", unit="%", data_type="numeric", required=False, storage="Float32", core=True,
        # NOTE: deliberately no bare "fuel" synonym — it's too short and would
        # fuzzy-substring-match unrelated real-world columns like
        # `fuel_volume` (an absolute-liters reading, not a percentage).
        synonyms=["fuelpercent", "fuel_percent", "fuellevel", "fuel_level"],
    ),
    RoleSpec(
        id="fuelLevelAbs", label="Fuel level (absolute)", unit="L", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["heron_fuel_level_rpt"],
        description="Absolute fuel remaining (liters). Converted to `fuelPercent` (as % of the flight's "
        "starting fuel) when no direct percentage column is present.",
    ),
    RoleSpec(
        id="fuelTemp", label="Fuel temperature", unit="°C", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["fuel_temp_rpt"],
    ),
    RoleSpec(
        id="batteryVoltage", label="Battery voltage", unit="V", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["battery", "batteryvoltage", "battery_voltage", "voltage", "batteryv"],
    ),
    RoleSpec(
        id="engineTempC", label="Engine temperature", unit="°C", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["enginetemp", "engine_temp", "engine_temperature", "enginetempc", "temperature",
                  "engine_coolant_temp"],
    ),
    RoleSpec(
        id="engineLoad", label="Engine load", unit="%", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["engine_load_rpt"],
    ),
    RoleSpec(
        id="channel1Quality", label="Channel 1 quality", unit="%", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["channel1quality", "channel_1_quality", "channel1", "commquality", "comm_quality", "linkquality"],
        description="Primary comm link — the app's disconnection detection is defined against this channel.",
    ),
    RoleSpec(
        id="channel2Quality", label="Channel 2 quality", unit="%", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["channel2quality", "channel_2_quality", "channel2"],
    ),
    RoleSpec(
        id="channel3Quality", label="Channel 3 quality", unit="%", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["channel3quality", "channel_3_quality", "channel3"],
    ),
    RoleSpec(
        id="gpsBlocked", label="GPS blocked", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["gpsblocked", "gps_blocked", "gps_loss", "gpsloss", "gps_blockage"],
    ),
    RoleSpec(
        id="gpsSatellites", label="GPS satellites", data_type="numeric", required=False, storage="Float32", core=True,
        synonyms=["gpssatellites", "gps_satellites", "satcount", "sats", "gpssatellitescount",
                  "ins_gps_num_of_sats"],
    ),
    RoleSpec(
        id="link1Loss", label="Link 1 loss", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["link1_loss_rpt"],
        description="Boolean comm-link-down flag, treated as run-length events (like gpsBlocked), not a "
        "percentage-quality channel.",
    ),
    RoleSpec(
        id="link2Loss", label="Link 2 loss", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["link2_loss_rpt"],
    ),
    RoleSpec(
        id="satLinkLoss", label="Satellite link loss", data_type="boolean", required=False, storage="string",
        core=True,
        synonyms=["sat_link_loss"],
    ),
    RoleSpec(
        id="gps1Fail", label="GPS 1 failure", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["gps1_fail"],
    ),
    RoleSpec(
        id="gps2Fail", label="GPS 2 failure", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["gps2_fail"],
    ),
    RoleSpec(
        id="insGpsFail", label="INS/GPS failure", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["ing_gps_fail"],
    ),
    RoleSpec(
        id="gpsJammingAlert", label="GPS jamming alert", data_type="boolean", required=False, storage="string",
        core=True,
        synonyms=["gps_jamming_alert"],
    ),
    RoleSpec(
        id="flightMode", label="Flight mode", data_type="numeric", required=False, storage="Float32", core=True,
        synonyms=["flight_mode"],
        description="Reported operational-mode code; drives a dynamically-colored segment bar in the UI "
        "(one color per distinct code, assigned on first encounter — no fixed code/label dictionary).",
    ),
    RoleSpec(
        id="tailNumber", label="Tail number", data_type="text", required=False, storage="string", core=True,
        synonyms=["tailnumber", "tail_number", "tail no", "tailno", "tail", "aircraft", "aircraftid", "registration",
                  "uav_address_rpt"],
        description="When multiple distinct values appear, the file splits into one flight per tail.",
    ),
    RoleSpec(
        id="sortieId", label="Sortie ID", data_type="text", required=False, storage="string", core=True,
        synonyms=["sortieid", "sortie_id", "sortie", "flightid", "flight_id", "missionid"],
    ),
    RoleSpec(
        id="platformType", label="Platform type", data_type="text", required=False, storage="string", core=True,
        synonyms=["platformtype", "platform_type", "platform", "aircrafttype", "type"],
    ),
    RoleSpec(
        id="component1Fault", label="Component 1 fault", data_type="boolean", required=False, storage="string",
        core=True,
        synonyms=["component1fault", "component_1_fault", "component1", "comp1fault"],
    ),
    RoleSpec(
        id="component2Fault", label="Component 2 fault", data_type="boolean", required=False, storage="string",
        core=True,
        synonyms=["component2fault", "component_2_fault", "component2", "comp2fault"],
    ),
    RoleSpec(
        id="component3Fault", label="Component 3 fault", data_type="boolean", required=False, storage="string",
        core=True,
        synonyms=["component3fault", "component_3_fault", "component3", "comp3fault"],
    ),
    RoleSpec(
        id="component4Fault", label="Component 4 fault", data_type="boolean", required=False, storage="string",
        core=True,
        synonyms=["component4fault", "component_4_fault", "component4", "comp4fault"],
    ),
    RoleSpec(
        id="fuelCapacityLiters", label="Fuel tank capacity", unit="L", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["fuelcapacity", "fuel_capacity", "fuelcapacityliters", "tankcapacity", "initial_fuel_rpt"],
        description="Usually constant per flight. Falls back to a generic default when absent.",
    ),
]
