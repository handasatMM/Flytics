"""Username + password accounts, for people SSO cannot identify.

Only an owner creates them, sets their password and resets it; the person
cannot change it themselves. Inside the app such a person is the identifier
`local:<username>`, so a password account can never collide with, or be
mistaken for, an SSO identity — and access_store refuses to make one an owner:
owner rights stay behind a smart card.

Passwords are stored as scrypt hashes (stdlib, no dependency) with a per-account
salt. Each account carries a `version` that changes whenever its password is
reset; a session remembers the version it was issued under, so resetting a
password or deleting the account ends that person's sessions on their next
request.

Stored next to the grants on the persistent volume
(FLIGHTDEBRIEF_LOCAL_ACCOUNTS_PATH overrides the location).
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import tempfile
import threading
import time
from pathlib import Path

PREFIX = "local:"

_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "local_accounts.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_LOCAL_ACCOUNTS_PATH", _DEFAULT_PATH))

USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,39}$")
MIN_PASSWORD = 8

# scrypt cost: ~50ms per check, 16MB memory. Plenty against offline guessing
# for a handful of accounts, cheap enough for a sign-in.
_N, _R, _P = 2 ** 14, 8, 1

# Failed sign-ins per username before a pause. In memory: a restart clearing
# it is fine, the point is to make online guessing slow, not to keep a record.
_MAX_FAILURES = 5
_LOCK_SEC = 300
_failures: dict[str, tuple[int, float]] = {}
_lock = threading.Lock()


def is_local(identifier: str | None) -> bool:
    return bool(identifier) and str(identifier).startswith(PREFIX)


def identifier_of(username: str) -> str:
    return PREFIX + username


def normalize_username(raw: object) -> str:
    return str(raw or "").strip().lower()


def _hash(password: str, salt: bytes) -> str:
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=_N, r=_R, p=_P, dklen=32).hex()


def _read() -> dict:
    try:
        data = json.loads(STORE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"accounts": []}
    if not isinstance(data, dict) or not isinstance(data.get("accounts"), list):
        return {"accounts": []}
    return data


def _write(data: dict) -> None:
    STORE_PATH.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(STORE_PATH.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False, indent=2)
        os.replace(tmp, STORE_PATH)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def _find(data: dict, username: str) -> dict | None:
    for a in data["accounts"]:
        if a.get("username") == username:
            return a
    return None


def _check_password(password: str) -> None:
    if len(password) < MIN_PASSWORD:
        raise ValueError(f"הסיסמה חייבת להכיל לפחות {MIN_PASSWORD} תווים.")


def list_accounts() -> list[dict]:
    """What the owner's screen shows — never the hash or salt."""
    return [
        {
            "username": a["username"],
            "identifier": identifier_of(a["username"]),
            "createdAt": a.get("createdAt"),
            "createdBy": a.get("createdBy"),
            "passwordSetAt": a.get("passwordSetAt"),
        }
        for a in _read()["accounts"]
    ]


def create(username: str, password: str, created_by: str) -> None:
    username = normalize_username(username)
    if not USERNAME_RE.match(username):
        raise ValueError("שם משתמש: 2–40 תווים, אותיות באנגלית, ספרות, נקודה, מקף או קו תחתון.")
    _check_password(password)
    data = _read()
    if _find(data, username):
        raise ValueError("שם המשתמש כבר קיים.")
    salt = secrets.token_bytes(16)
    now = int(time.time())
    data["accounts"].append({
        "username": username,
        "salt": salt.hex(),
        "hash": _hash(password, salt),
        "version": secrets.token_hex(8),
        "createdAt": now,
        "createdBy": created_by,
        "passwordSetAt": now,
    })
    _write(data)


def reset_password(username: str, password: str) -> None:
    username = normalize_username(username)
    _check_password(password)
    data = _read()
    account = _find(data, username)
    if not account:
        raise ValueError("החשבון לא נמצא.")
    salt = secrets.token_bytes(16)
    account.update({
        "salt": salt.hex(),
        "hash": _hash(password, salt),
        # A new version ends every session issued under the old password.
        "version": secrets.token_hex(8),
        "passwordSetAt": int(time.time()),
    })
    _write(data)
    with _lock:
        _failures.pop(username, None)


def delete(username: str) -> None:
    username = normalize_username(username)
    data = _read()
    data["accounts"] = [a for a in data["accounts"] if a.get("username") != username]
    _write(data)


def version_of(username: str) -> str | None:
    """The account's current version, or None if it no longer exists."""
    account = _find(_read(), normalize_username(username))
    return account.get("version") if account else None


def verify(username: str, password: str) -> str | None:
    """The account's version when the password is right, else None.

    Raises ValueError while the username is paused after repeated failures.
    """
    username = normalize_username(username)
    now = time.monotonic()
    with _lock:
        count, until = _failures.get(username, (0, 0.0))
        if until > now:
            raise ValueError("יותר מדי ניסיונות כושלים. נסו שוב בעוד כמה דקות.")
    account = _find(_read(), username)
    # Hash even for an unknown username, so the response time does not tell
    # which usernames exist.
    salt = bytes.fromhex(account["salt"]) if account else secrets.token_bytes(16)
    actual = _hash(password, salt)
    if account and hmac.compare_digest(actual, account["hash"]):
        with _lock:
            _failures.pop(username, None)
        return account.get("version")
    with _lock:
        count += 1
        _failures[username] = (0, now + _LOCK_SEC) if count >= _MAX_FAILURES else (count, 0.0)
    return None
