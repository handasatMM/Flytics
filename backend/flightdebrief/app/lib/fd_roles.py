"""Flight Debrief's role registry, ported from
src/flightdebrief/lib/schema/roles.ts. Order and synonym lists matter (they
affect auto-mapping tie-breaking) — kept identical to the source."""

from __future__ import annotations

from app.lib.schema_roles import RoleSpec

FLIGHTDEBRIEF_ROLES: list[RoleSpec] = [
    RoleSpec(
        id="date", label="תאריך", data_type="date", required=False, storage="string", core=True,
        synonyms=["date", "day", "flightdate", "flight_date"],
        description="תאריך (dd/mm/yyyy). מיותר כאשר משויכת חותמת זמן מלאה.",
    ),
    RoleSpec(
        id="time", label="שעה", data_type="timestamp", required=False, storage="Float64", core=True,
        synonyms=["time", "clock", "timeofday", "time_of_day"],
        description="שעה ביום (hh:mm:ss), משולבת עם התאריך. מיותרת כאשר משויכת חותמת זמן מלאה.",
    ),
    RoleSpec(
        id="timestamp", label="חותמת זמן", data_type="timestamp", required=False, storage="Float64", core=True,
        synonyms=["timestamp", "time_stamp", "datetime", "date_time"],
        description="תאריך ושעה מלאים, למשל '2026-07-02 06:19:24.737000 +00:00'. "
        "עדיף על פני תאריך ושעה בעמודות נפרדות.",
    ),
    RoleSpec(
        id="lat", label="קו רוחב", unit="deg", data_type="numeric", required=True, storage="Float64", core=True,
        synonyms=["lat", "latitude", "gps_lat", "gpslat", "y", "position_lat"],
    ),
    RoleSpec(
        id="lon", label="קו אורך", unit="deg", data_type="numeric", required=True, storage="Float64", core=True,
        synonyms=["lon", "lng", "long", "longitude", "gps_lon", "gpslon", "x", "position_lon", "longtitude"],
    ),
    RoleSpec(
        id="altitude", label="גובה", unit="ft", data_type="numeric", required=False, storage="Float64", core=True,
        # NOTE: deliberately no bare "alt" synonym — it's too short and would
        # fuzzy-substring-match unrelated real-world columns like
        # `uav_apl_alt_cmd_rpt_vir` (a commanded setpoint, not real altitude).
        synonyms=["altitude", "height", "agl", "barometer altitude", "barometer_altitude"],
    ),
    RoleSpec(
        id="altitudeGps", label="גובה GPS", unit="ft", data_type="numeric", required=False,
        storage="Float64", core=True,
        synonyms=["uav_gps_altitude_rpt"],
        description="אחד ממקורות הגובה — ניתן להחליף ביניהם בגרף.",
    ),
    RoleSpec(
        id="altitudeReported", label="גובה מדווח", unit="ft", data_type="numeric", required=False,
        storage="Float64", core=True,
        synonyms=["uav_alt_rpt"],
        description="אחד ממקורות הגובה — ניתן להחליף ביניהם בגרף.",
    ),
    RoleSpec(
        id="speedKmh", label="מהירות קרקעית", unit="km/h", data_type="numeric", required=False, storage="Float32", core=True,
        synonyms=["speed", "speedkmh", "speed_kmh", "groundspeed", "ground speed", "velocity"],
        description="מהירות קרקעית — המקור לנתון המהירות הממוצעת.",
    ),
    RoleSpec(
        id="fuelPercent", label="דלק (אחוז)", unit="%", data_type="numeric", required=False, storage="Float32", core=True,
        # NOTE: deliberately no bare "fuel" synonym — it's too short and would
        # fuzzy-substring-match unrelated real-world columns like
        # `fuel_volume` (an absolute-liters reading, not a percentage).
        synonyms=["fuelpercent", "fuel_percent", "fuellevel", "fuel_level"],
    ),
    RoleSpec(
        id="fuelLevelAbs", label="מפלס דלק (ליטרים)", unit="L", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["heron_fuel_level_rpt", "fuel level", "fuel_volume", "fuel volume"],
        description="כמות הדלק שנותרה, בליטרים. המקור לצריכת הדלק בגיחה (מקסימום פחות מינימום), "
        "לצריכה הממוצעת ולכמות הדלק בנחיתה.",
    ),
    RoleSpec(
        id="fuelTemp", label="טמפרטורת דלק", unit="°C", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["fuel_temp_rpt"],
    ),
    RoleSpec(
        id="batteryVoltage", label="מתח מטוס", unit="V", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["battery", "batteryvoltage", "battery_voltage", "voltage", "batteryv", "bus voltage",
                  "bus_voltage"],
        description="מתח קו המתח של המטוס — המקור לנתון המתח הממוצע ולגרף שלו.",
    ),
    RoleSpec(
        id="engineTempC", label="טמפרטורת מנוע", unit="°C", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["enginetemp", "engine_temp", "engine_temperature", "enginetempc", "temperature",
                  "engine_coolant_temp"],
    ),
    RoleSpec(
        id="engineLoad", label="עומס מנוע", unit="%", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["engine_load_rpt"],
    ),
    RoleSpec(
        id="channel1Quality", label="איכות ערוץ 1", unit="%", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["channel1quality", "channel_1_quality", "channel1", "commquality", "comm_quality", "linkquality"],
        description="ערוץ התקשורת הראשי — זיהוי הניתוקים כולו מבוסס עליו. בלעדיו אין ספירת ניתוקים ואין לשונית תקשורת.",
    ),
    RoleSpec(
        id="channel2Quality", label="איכות ערוץ 2", unit="%", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["channel2quality", "channel_2_quality", "channel2"],
    ),
    RoleSpec(
        id="channel3Quality", label="איכות ערוץ 3", unit="%", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["channel3quality", "channel_3_quality", "channel3"],
    ),
    RoleSpec(
        id="gpsBlocked", label="חסימת GPS", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["gpsblocked", "gps_blocked", "gps_loss", "gpsloss", "gps_blockage"],
    ),
    RoleSpec(
        id="gpsSatellites", label="מספר לוויינים", data_type="numeric", required=False, storage="Float32", core=True,
        synonyms=["gpssatellites", "gps_satellites", "satcount", "sats", "gpssatellitescount",
                  "ins_gps_num_of_sats"],
    ),
    RoleSpec(
        id="link1Loss", label="ניתוק קישור 1", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["link1_loss_rpt"],
        description="דגל בוליאני של נפילת קישור. מתורגם לאירועים רצופים, לא לאחוזי איכות.",
    ),
    RoleSpec(
        id="link2Loss", label="ניתוק קישור 2", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["link2_loss_rpt"],
    ),
    RoleSpec(
        id="satLinkLoss", label="ניתוק קישור לוויין", data_type="boolean", required=False, storage="string",
        core=True,
        synonyms=["sat_link_loss"],
    ),
    RoleSpec(
        id="gps1Fail", label="כשל GPS 1", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["gps1_fail"],
    ),
    RoleSpec(
        id="gps2Fail", label="כשל GPS 2", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["gps2_fail"],
    ),
    RoleSpec(
        id="insGpsFail", label="כשל INS-GPS", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["ing_gps_fail"],
    ),
    RoleSpec(
        id="gpsJammingAlert", label="התרעת שיבוש GPS", data_type="boolean", required=False, storage="string",
        core=True,
        synonyms=["gps_jamming_alert"],
    ),
    RoleSpec(
        id="flightMode", label="מצב טיסה", data_type="numeric", required=False, storage="Float32", core=True,
        synonyms=["flight_mode"],
        description="קוד מצב הפעלה מדווח. מייצר את פס מצבי הטיסה הצבעוני "
        "(צבע לכל קוד, לפי סדר ההופעה בקובץ).",
    ),
    RoleSpec(
        id="tailNumber", label="מספר זנב", data_type="text", required=False, storage="string", core=True,
        synonyms=["tailnumber", "tail_number", "tail no", "tailno", "tail", "aircraft", "aircraftid", "registration",
                  "uav_address_rpt"],
        description="אם בקובץ יותר ממספר זנב אחד, הוא יפוצל לגיחה נפרדת לכל זנב.",
    ),
    RoleSpec(
        id="sortieId", label="מזהה גיחה", data_type="text", required=False, storage="string", core=True,
        synonyms=["sortieid", "sortie_id", "sortie", "flightid", "flight_id", "missionid"],
    ),
    RoleSpec(
        id="platformType", label="סוג פלטפורמה", data_type="text", required=False, storage="string", core=True,
        synonyms=["platformtype", "platform_type", "platform", "aircrafttype", "type"],
    ),
    RoleSpec(
        id="component1Fault", label="תקלת רכיב 1", data_type="boolean", required=False, storage="string",
        core=True,
        synonyms=["component1fault", "component_1_fault", "component1", "comp1fault"],
    ),
    RoleSpec(
        id="component2Fault", label="תקלת רכיב 2", data_type="boolean", required=False, storage="string",
        core=True,
        synonyms=["component2fault", "component_2_fault", "component2", "comp2fault"],
    ),
    RoleSpec(
        id="component3Fault", label="תקלת רכיב 3", data_type="boolean", required=False, storage="string",
        core=True,
        synonyms=["component3fault", "component_3_fault", "component3", "comp3fault"],
    ),
    RoleSpec(
        id="component4Fault", label="תקלת רכיב 4", data_type="boolean", required=False, storage="string",
        core=True,
        synonyms=["component4fault", "component_4_fault", "component4", "comp4fault"],
    ),
    RoleSpec(
        id="fuelCapacityLiters", label="קיבולת מיכל דלק", unit="L", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["fuelcapacity", "fuel_capacity", "fuelcapacityliters", "tankcapacity", "initial_fuel_rpt",
                  "initial fuel", "initial_fuel"],
        description="בדרך כלל קבוע לאורך הגיחה. בהיעדרו נעשה שימוש בברירת מחדל.",
    ),

    # ---------------------------------------------------------------------
    # Real-world DB schema (src/flightdebrief/columns.csv). These drive the
    # Flight Info tiles and the event log; each has a matching optional field
    # on FlightDebriefRawColumns and an entry in CORE_ROLE_STORAGE.
    # ---------------------------------------------------------------------
    RoleSpec(
        id="weightOnWheels", label="משקל על גלגלים (WOW)", data_type="boolean", required=False,
        storage="string", core=True,
        synonyms=["weight on weels", "weight on wheels", "weight_on_wheels", "wow", "weightonwheels"],
        description="הערך TRUE/1 פירושו שהמטוס על הקרקע. ההמראה היא המעבר האחרון מ-TRUE ל-FALSE, "
        "והנחיתה היא המעבר הראשון חזרה ל-TRUE אחריו. השדה הזה קובע את משך הגיחה, את חלון "
        "המהירות הממוצעת, את מרחק הגיחה ואת כמות הדלק בנחיתה — בלעדיו כל אלה מחושבים על כל הקובץ.",
    ),
    RoleSpec(
        id="takshalConnection", label='חיבור תקש"ל', data_type="boolean", required=False,
        storage="string", core=True,
        synonyms=["status takshal connection", "takshal", "takshal_connection", "takshal status install"],
        description="לוג האירועים מדווח על הרגע הראשון שבו הדגל הופך ל-TRUE.",
    ),
    RoleSpec(
        id="uhfLink", label="קישור UHF", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["uhf", "uhf_link"],
        description="הערך TRUE פירושו שהקישור פעיל; לוג האירועים מדווח על כל נפילה שלו. "
        "אין זיהוי אוטומטי לשדה הזה — יש לבחור את העמודה הנכונה ידנית "
        "(למשל LOS communication).",
    ),
    RoleSpec(
        id="flightDistanceReported", label="מרחק גיחה מדווח", unit="km", data_type="numeric", required=False,
        storage="Float64", core=True,
        synonyms=["flight distance", "flight_distance", "flightdistance"],
        description="מד מרחק מצטבר. מוצג לצד המרחק המחושב מהקואורדינטות כבדיקה צולבת בלבד, "
        "ולא מחליף אותו.",
    ),
    RoleSpec(
        id="antennaAngleUpper", label="זווית אנטנה עליונה", unit="deg", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["main comm angle antenna upper antenna angle", "upper antenna angle",
                  "upper_antenna_angle", "antenna_upper_angle"],
        description="זווית האנטנה העליונה, מוצגת בחלונית הנקודה במפת התקשורת.",
    ),
    RoleSpec(
        id="antennaAngleLower", label="זווית אנטנה תחתונה", unit="deg", data_type="numeric", required=False,
        storage="Float32", core=True,
        # "under" is the source schema's own wording, kept as the first synonym
        # so the existing files still auto-match; "lower" is the word anyone
        # naming a new column would reach for.
        synonyms=["main comm angle antenna under antenna angle", "under antenna angle",
                  "lower antenna angle", "under_antenna_angle", "lower_antenna_angle",
                  "antenna_lower_angle"],
        description="זווית האנטנה התחתונה, מוצגת בחלונית הנקודה במפת התקשורת.",
    ),
    RoleSpec(
        id="gps1Jam", label="שיבוש GPS 1", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["reciever gps1 gps jam", "receiver gps1 gps jam", "gps1_jam"],
    ),
    RoleSpec(
        id="gps2Jam", label="שיבוש GPS 2", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["reciever gps2 gps jam", "receiver gps2 gps jam", "gps2_jam"],
    ),
    RoleSpec(
        id="insGpsJam", label="שיבוש INS-GPS", data_type="boolean", required=False, storage="string", core=True,
        synonyms=["ins-gps gps jam", "ins gps gps jam", "insgps_jam"],
    ),
    RoleSpec(
        id="satLinkLossOver3m", label='ניתוק לוויין > 3 דק\'', data_type="boolean", required=False,
        storage="string", core=True,
        synonyms=["sat link loss more than 3m", "sat_link_loss_more_than_3m"],
    ),
    RoleSpec(
        id="mainCommLossOver3m", label='ניתוק תקשורת ראשית > 3 דק\'', data_type="boolean", required=False,
        storage="string", core=True,
        synonyms=["main comm loss more than 3m", "main_comm_loss_more_than_3m"],
    ),
    RoleSpec(
        id="secondaryCommLossOver3m", label='ניתוק תקשורת משנית > 3 דק\'', data_type="boolean", required=False,
        storage="string", core=True,
        synonyms=["secondary comm loss more than 3m", "secondary_comm_loss_more_than_3m"],
    ),
    RoleSpec(
        id="insGpsFailOver3m", label='כשל INS-GPS > 3 דק\'', data_type="boolean", required=False,
        storage="string", core=True,
        synonyms=["ins-gps fail more than 3m", "ins gps fail more than 3m"],
    ),
    RoleSpec(
        id="gps1FailOver3m", label='כשל GPS 1 > 3 דק\'', data_type="boolean", required=False,
        storage="string", core=True,
        synonyms=["gps1 fail more than 3m", "gps1_fail_more_than_3m"],
    ),
    RoleSpec(
        id="gps2FailOver3m", label='כשל GPS 2 > 3 דק\'', data_type="boolean", required=False,
        storage="string", core=True,
        synonyms=["gps2 fail more than 3m", "gps2_fail_more_than_3m"],
    ),
    RoleSpec(
        id="threeGpsFailOver3m", label='כשל שלושת ה-GPS > 3 דק\'', data_type="boolean", required=False,
        storage="string", core=True,
        synonyms=["three gps fail more than 3m", "all three gps fail"],
    ),
]
