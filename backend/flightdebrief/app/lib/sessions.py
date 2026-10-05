"""Signed, httpOnly session cookies. No server-side session table.

A session here is a small JSON payload — who signed in, and until when —
carried in a cookie that is HMAC-signed with a server-side key. The browser can
read none of it (httpOnly) and cannot alter it undetected (signature). There is
no session store to keep in sync across pod replicas or to lose on a restart,
which matters in a deployment whose data directory has no persistent volume.

Two things this deliberately does NOT do:

  It does not put the IdP's access token in the cookie. The app never calls the
  IdP on the user's behalf, so holding that token would be carrying a liability
  for no benefit. Only identity and role-relevant claims are kept.

  It does not trust anything the cookie says about permissions. The cookie says
  WHO you are; access_store.py decides what that person may do, at request
  time. A cookie carrying its own role would still be valid after someone's
  access was revoked.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time

# Lifetime of a sign-in. Short enough that revoking someone's access in the
# admin page takes effect in a day at worst; long enough not to interrupt a
# working session. Role is re-resolved on every request regardless, so a
# revocation actually takes effect immediately for anything that matters.
SESSION_TTL_SEC = 12 * 3600

# Separate, short-lived cookie that carries the in-flight sign-in (state,
# nonce, PKCE verifier) between the redirect out and the callback back. Keeping
# it in a signed cookie rather than server memory means a sign-in survives the
# pod being rescheduled mid-flow, and works with more than one replica.
LOGIN_TTL_SEC = 600

SESSION_COOKIE = "flytics_session"
LOGIN_COOKIE = "flytics_login"


def _secret() -> bytes:
    """The signing key.

    A generated fallback is used when none is configured, which is fine while
    OIDC is off (no sessions exist). Once sign-in is real, set
    FLYTICS_SESSION_SECRET: a per-process random key silently signs everyone
    out whenever the pod restarts, and signs them out of ONE replica's sessions
    only when there is more than one pod — which presents as random,
    intermittent logouts that are very hard to diagnose.
    """
    configured = os.environ.get("FLYTICS_SESSION_SECRET", "").strip()
    if configured:
        return configured.encode("utf-8")
    return _EPHEMERAL_SECRET


_EPHEMERAL_SECRET = secrets.token_bytes(32)


def has_configured_secret() -> bool:
    return bool(os.environ.get("FLYTICS_SESSION_SECRET", "").strip())


def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def sign(payload: dict, ttl_sec: int) -> str:
    body = dict(payload)
    body["exp"] = int(time.time()) + ttl_sec
    raw = json.dumps(body, separators=(",", ":"), sort_keys=True).encode("utf-8")
    mac = hmac.new(_secret(), raw, hashlib.sha256).digest()
    return f"{_b64(raw)}.{_b64(mac)}"


def unsign(value: str | None) -> dict | None:
    """Returns the payload, or None for anything that is not a valid, unexpired
    cookie this server signed. Never raises — a malformed or tampered cookie is
    simply not a session, and is treated the same as having no cookie at all.
    """
    if not value or "." not in value:
        return None
    encoded, _, signature = value.partition(".")
    try:
        raw = _unb64(encoded)
        expected = hmac.new(_secret(), raw, hashlib.sha256).digest()
        # Constant-time: a short-circuiting comparison leaks, byte by byte, how
        # much of a forged signature was correct.
        if not hmac.compare_digest(expected, _unb64(signature)):
            return None
        payload = json.loads(raw.decode("utf-8"))
    except (ValueError, TypeError, json.JSONDecodeError):
        return None

    if not isinstance(payload, dict):
        return None
    if int(payload.get("exp", 0)) < int(time.time()):
        return None
    return payload


def cookie_kwargs(secure: bool, max_age: int) -> dict:
    """Flags every cookie this module sets.

    `samesite="lax"` rather than "strict": the IdP redirects the browser back
    to the callback as a top-level navigation, and a strict cookie would not be
    sent on it, breaking sign-in. Lax still blocks the cross-site POST cases
    that matter.
    """
    return {
        "httponly": True,
        "secure": secure,
        "samesite": "lax",
        "max_age": max_age,
        "path": "/",
    }
