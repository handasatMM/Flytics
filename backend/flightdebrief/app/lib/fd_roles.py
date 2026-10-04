"""Flight Debrief's role registry, ported from
src/flightdebrief/lib/schema/roles.ts. Order and synonym lists matter (they
affect auto-mapping tie-breaking) — kept identical to the source."""

from __future__ import annotations

from app.lib.schema_roles import RoleSpec

FLIGHTDEBRIEF_ROLES: list[RoleSpec] = [
    # `date` and `time` used to exist as a fallback pair for a source with no
    # single combined timestamp column — removed from the admin mapping
    # screen at explicit operator request, since every source this app reads
    # from carries a full timestamp already. That makes `timestamp` the only
    # way to satisfy the temporal requirement, so it is `required=True` now
    # (see parse_flights_from_csv.py, which used to also accept date+time as
    # an alternative and now just requires this one role like any other).
    RoleSpec(
        id="timestamp", label="חותמת זמן", data_type="timestamp", required=True, storage="Float64", core=True,
        synonyms=["timestamp", "time_stamp", "datetime", "date_time"],
        description="תאריך ושעה מלאים, למשל '2026-07-02 06:19:24.737000 +00:00'.",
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
        id="altitude", label="גובה ברומטרי", unit="ft", data_type="numeric", required=False, storage="Float64", core=True,
        # NOTE: deliberately no bare "alt" synonym — it's too short and would
        # fuzzy-substring-match unrelated real-world columns like
        # `uav_apl_alt_cmd_rpt_vir` (a commanded setpoint, not real altitude).
        synonyms=["altitude", "height", "agl", "barometer altitude", "barometer_altitude"],
        description="מקור גובה חלופי, נבחר לתצוגה בגרף. גובה GPS הוא מקור הגובה הראשי לכל שאר "
        "החישובים (גובה מקסימלי, לוג האירועים, פילוח שלבי הטיסה).",
    ),
    RoleSpec(
        id="altitudeGps", label="גובה GPS", unit="ft", data_type="numeric", required=False,
        storage="Float64", core=True,
        synonyms=["uav_gps_altitude_rpt"],
        description="מקור הגובה הראשי של האפליקציה — גובה מקסימלי, לוג האירועים ופילוח שלבי הטיסה "
        "מחושבים ממנו. גובה ברומטרי משמש כגיבוי רק אם עמודה זו לא משויכת.",
    ),
    RoleSpec(
        id="speedKmh", label="מהירות קרקעית", unit="קשר", data_type="numeric", required=False, storage="Float32", core=True,
        synonyms=["speed", "speedkmh", "speed_kmh", "groundspeed", "ground speed", "velocity"],
        description="מהירות קרקעית — המקור לנתון המהירות הממוצעת.",
    ),
    RoleSpec(
        id="fuelLevelAbs", label="מפלס דלק (ליטרים)", unit="L", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["heron_fuel_level_rpt", "fuel level", "fuel_volume", "fuel volume"],
        description="כמות הדלק שנותרה, בליטרים. המקור לצריכת הדלק בגיחה (מקסימום פחות מינימום), "
        "לצריכה הממוצעת ולכמות הדלק בנחיתה.",
    ),
    RoleSpec(
        id="batteryVoltage", label="מתח מטוס", unit="V", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["battery", "batteryvoltage", "battery_voltage", "voltage", "batteryv", "bus voltage",
                  "bus_voltage"],
        description="מתח קו המתח של המטוס — המקור לנתון המתח הממוצע ולגרף שלו.",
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
        id="channel3Quality", label="איכות תקשורת לווינית", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["channel3quality", "channel_3_quality", "channel3",
                  "satquality", "sat_quality", "satellitequality", "satelitequality"],
        # No unit: this channel reports three levels (low / medium / high,
        # carried as 0/50/100 or as -50/0/50 depending on the source - see
        # parse_flights_from_csv._quality_column), and labelling three steps as
        # a percentage reads as a continuous 0-100 measurement that it is not.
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
        synonyms=["sortie_id", "sortieid", "sortie", "flight_id", "flightid", "session_number", "sessionnumber"],
        description="מזהה הגיחה כפי שמדווח במקור — מוצג בכותרת הדוח ובמסך הגיחה.",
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
        id="mainCommEventCount", label="סה\"כ אירועי ניתוק תקשורת ראשית", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["main comm event count", "main_comm_event_count", "main comm disconnect count"],
        description="מונה מצטבר של אירועי ניתוק — הערך האחרון בקובץ הוא סך האירועים בגיחה.",
    ),
    RoleSpec(
        id="secondaryCommEventCount", label="סה\"כ אירועי ניתוק תקשורת משנית", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["secondary comm event count", "secondary_comm_event_count", "secondary comm disconnect count"],
        description="מונה מצטבר של אירועי ניתוק — הערך האחרון בקובץ הוא סך האירועים בגיחה.",
    ),
    RoleSpec(
        id="satCommEventCount", label="סה\"כ אירועי ניתוק לוויין", data_type="numeric", required=False,
        storage="Float32", core=True,
        synonyms=["sat comm event count", "sat_comm_event_count", "sat comm disconnect count"],
        description="מונה מצטבר של אירועי ניתוק — הערך האחרון בקובץ הוא סך האירועים בגיחה.",
    ),
    # Whether each comms channel was even turned on at that sample — without
    # this, a channel that's deliberately OFF reads its own loss flag as
    # "down" (1), and "איכות הקשר" counted that as a real failure across the
    # whole flight instead of excluding the time it was never meant to be up.
    RoleSpec(
        id="mainCommOn", label="תקשורת ראשית פעילה", data_type="boolean", required=False,
        storage="string", core=True,
        synonyms=["main comm on", "main_comm_on", "main comm active", "link1 on", "link1_on"],
        description="דגל בוליאני: האם ערוץ התקשורת הראשי היה פעיל בכלל בדגימה זו. "
        "משמש לחשב את אחוז \"איכות הקשר\" רק על פני הזמן שבו הערוץ היה אמור לפעול — "
        "זמן שבו הערוץ כבוי מכוונה אינו נספר כניתוק.",
    ),
    RoleSpec(
        id="secondaryCommOn", label="תקשורת משנית פעילה", data_type="boolean", required=False,
        storage="string", core=True,
        synonyms=["secondary comm on", "secondary_comm_on", "secondary comm active", "link2 on", "link2_on"],
    ),
    RoleSpec(
        id="satCommOn", label="תקשורת לוויינית פעילה", data_type="boolean", required=False,
        storage="string", core=True,
        synonyms=["sat comm on", "sat_comm_on", "sat comm active", "sat link on", "sat_link_on"],
    ),
]
