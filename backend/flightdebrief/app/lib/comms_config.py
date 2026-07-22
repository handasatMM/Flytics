"""Single shared definition of "comm disconnection" for Flight Debrief, ported
from src/flightdebrief/lib/commsConfig.ts — every stat (overview, event log,
comms) that counts disconnections uses this same field/threshold."""

DISCONNECT_FIELD = "channel1Quality"
DISCONNECT_COMPARISON = "below"
DISCONNECT_THRESHOLD = 40

SUSTAINED_DISCONNECT_SEC = 10
