"""Who may do what, app-wide. Locked by default.

**Scopes.** Access is granted per *scope*:

    satcom, supernova, groundcom       a whole map module
    flightdebrief:<platform>           one Flight Debrief platform

A person holds a set of *user* scopes (may use it) and a set of *admin* scopes
(may use it, and may grant others user rights on it). Being admin of a scope
implies being a user of it. Entering a module needs at least one of its scopes;
Flight Debrief is entered with any platform scope and then only the granted
platforms can be picked.

**Roles.**

    owner   everything, including granting admin scopes. Seeded owners come
            from FLYTICS_OWNERS and cannot be changed from the app.
    admin   anyone holding an admin scope. Created only by an owner. Grants
            and removes *user* rights, and only within their own admin scopes.
    user    anyone holding only user scopes.
    (none)  everyone else — locked out of every module.

Each user scope remembers who granted it, so an admin's "people I granted"
list and the owner's audit view can say so.

**Identifiers, not email addresses.** Access is keyed on whatever claim the
identity provider names a person with (see oidc.identity_from_claims). Seeded
owners are matched against every identifying claim in the token; stored grants
against the chosen identifier, since they were made from a real sign-in.

Stored as JSON under the backend's data directory, which the deployment mounts
from a persistent volume (FLIGHTDEBRIEF_ACCESS_PATH overrides the location).
Version 2 files (one role per person, administrator platforms for dictionaries)
are migrated on read.

**Password accounts** (local_accounts.py) are identifiers starting `local:`.
They hold user and admin scopes like anyone else but are never owners: not by
grant, not by FLYTICS_OWNERS.

**Names.** An owner may give anyone a display name of their choosing; it
overrides the name SSO sends, everywhere the app shows a person. The identifier
itself never changes.
"""

from __future__ import annotations

import json
import os
import tempfile
import time
from pathlib import Path

from app.lib import local_accounts
from app.lib.platform_ids import LEGACY_PLATFORM_IDS

OWNER = "owner"
ADMINISTRATOR = "administrator"
USER = "user"
NONE = "none"

MODULES = ("satcom", "supernova", "groundcom", "flightdebrief")
FD_PLATFORMS = ("kokhav", "shoval", "zeek", "saharon")
# Kept under its old name for callers that list Flight Debrief platforms.
PLATFORMS = FD_PLATFORMS

ALL_SCOPES: tuple[str, ...] = (
    "satcom", "supernova", "groundcom",
    *(f"flightdebrief:{p}" for p in FD_PLATFORMS),
)

_LEGACY_PLATFORMS = LEGACY_PLATFORM_IDS

_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "access_grants.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_ACCESS_PATH", _DEFAULT_PATH))

# How many distinct people the "seen" list remembers (newest first). The full,
# never-trimmed history is the entry log (entry_log.py); this is only the
# latest claims per person, for display.
MAX_SEEN = 1000


def module_of(scope: str) -> str:
    return scope.split(":", 1)[0]


def scopes_of_module(module: str) -> tuple[str, ...]:
    return tuple(s for s in ALL_SCOPES if module_of(s) == module)


def seeded_owners() -> set[str]:
    """Always-owners from the environment, lowercased. Never a password
    account, even if one is listed there."""
    raw = os.environ.get("FLYTICS_OWNERS", "")
    return {
        part.strip().lower() for part in raw.split(",")
        if part.strip() and not local_accounts.is_local(part.strip().lower())
    }


def _norm(value: object) -> str:
    return str(value or "").strip().lower()


def _blank() -> dict:
    return {"version": 3, "updatedAt": None, "grants": [], "seen": [], "names": {}}


def _migrate_v2(data: dict) -> dict:
    """v2 rows: {identifier|email, role, platforms[]} → v3 scoped rows.

    An old owner stays owner. An old administrator was a dictionary editor for
    some Flight Debrief platforms; that is exactly an admin of those platforms
    now. Old plain users had no stored row.
    """
    grants = []
    for g in data.get("grants") or []:
        key = _norm(g.get("identifier") or g.get("email"))
        if not key:
            continue
        role = str(g.get("role", USER))
        admin = []
        if role == ADMINISTRATOR:
            for p in g.get("platforms") or []:
                p = _LEGACY_PLATFORMS.get(p, p)
                if p in FD_PLATFORMS:
                    admin.append(f"flightdebrief:{p}")
        if role != OWNER and not admin:
            continue
        grants.append({
            "identifier": key,
            "displayName": g.get("displayName"),
            "owner": role == OWNER,
            "admin": admin,
            "user": {},
            "updatedAt": g.get("grantedAt"),
        })
    return {"version": 3, "updatedAt": data.get("updatedAt"), "grants": grants, "seen": data.get("seen") or []}


def _clean_grant(g: dict) -> dict | None:
    key = _norm(g.get("identifier"))
    if not key:
        return None
    admin = [s for s in (g.get("admin") or []) if s in ALL_SCOPES]
    user = {s: str(by or "") for s, by in (g.get("user") or {}).items() if s in ALL_SCOPES}
    return {
        "identifier": key,
        "displayName": g.get("displayName"),
        "owner": bool(g.get("owner")),
        "admin": sorted(set(admin), key=ALL_SCOPES.index),
        "user": user,
        "updatedAt": g.get("updatedAt"),
    }


def _read() -> dict:
    try:
        data = json.loads(STORE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return _blank()
    if not isinstance(data, dict) or not isinstance(data.get("grants", []), list):
        return _blank()
    if int(data.get("version") or 0) < 3:
        data = _migrate_v2(data)
    data["grants"] = [c for c in (_clean_grant(g) for g in data["grants"] if isinstance(g, dict)) if c]
    if not isinstance(data.get("seen"), list):
        data["seen"] = []
    if not isinstance(data.get("names"), dict):
        data["names"] = {}
    return data


def _write(data: dict) -> dict:
    data["version"] = 3
    data["updatedAt"] = int(time.time())
    STORE_PATH.parent.mkdir(parents=True, exist_ok=True)
    # Atomic replace, same recipe as every other store in this package: a
    # half-written permissions file is the one thing worse than none.
    fd, tmp = tempfile.mkstemp(dir=str(STORE_PATH.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False, indent=2)
        os.replace(tmp, STORE_PATH)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    return data


# --- Resolving one person ------------------------------------------------------

class Access:
    """What one identity may do. Built fresh from the store on every request,
    so a grant or a removal takes effect on that person's very next call."""

    __slots__ = ("owner", "admin", "user")

    def __init__(self, owner: bool, admin: frozenset[str], user: frozenset[str]):
        self.owner = owner
        self.admin = frozenset(ALL_SCOPES) if owner else admin
        # Admin of a scope is also a user of it.
        self.user = frozenset(ALL_SCOPES) if owner else (user | admin)

    @property
    def role(self) -> str:
        if self.owner:
            return OWNER
        if self.admin:
            return ADMINISTRATOR
        if self.user:
            return USER
        return NONE

    def can_enter(self, module: str) -> bool:
        return any(module_of(s) == module for s in self.user)

    def admin_scopes_of(self, module: str) -> list[str]:
        return [s for s in ALL_SCOPES if s in self.admin and module_of(s) == module]


NO_ACCESS = Access(False, frozenset(), frozenset())


def access_for(identifier: str | None, all_values: set[str] | None = None) -> Access:
    candidates = {_norm(v) for v in (all_values or set()) if v}
    if identifier:
        candidates.add(_norm(identifier))
    candidates.discard("")
    if not candidates:
        return NO_ACCESS
    local = local_accounts.is_local(identifier)
    if not local and candidates & seeded_owners():
        return Access(True, frozenset(), frozenset())
    owner, admin, user = False, set(), set()
    for g in _read()["grants"]:
        if g["identifier"] not in candidates:
            continue
        owner = owner or (g["owner"] and not local)
        admin.update(g["admin"])
        user.update(g["user"].keys())
    return Access(owner, frozenset(admin), frozenset(user))


def role_for(identifier: str | None, all_values: set[str] | None = None) -> str:
    return access_for(identifier, all_values).role


def platforms_for(identifier: str | None, all_values: set[str] | None = None) -> tuple[str, ...]:
    """Flight Debrief platforms whose dictionaries this person may edit — the
    ones they administer (every one, for an owner)."""
    acc = access_for(identifier, all_values)
    return tuple(p for p in FD_PLATFORMS if f"flightdebrief:{p}" in acc.admin)


# --- Listing --------------------------------------------------------------------

def _public(g: dict, names: dict, seeded: bool = False) -> dict:
    return {
        "identifier": g["identifier"],
        "displayName": names.get(g["identifier"]) or g.get("displayName"),
        "ssoName": g.get("displayName"),
        "customName": g["identifier"] in names,
        "local": local_accounts.is_local(g["identifier"]),
        "owner": g["owner"],
        "admin": list(g["admin"]),
        "user": [{"scope": s, "grantedBy": by} for s, by in g["user"].items()],
        "seeded": seeded,
        "updatedAt": g.get("updatedAt"),
    }


def list_grants() -> dict:
    """Everything the owner's screen needs: every grant, seeded owners marked
    as such (present but not removable), and people seen but never granted."""
    stored = _read()
    names = stored["names"]
    seeded_keys = seeded_owners()
    seen_names = {_norm(s.get("identifier")): s.get("displayName") for s in stored["seen"]}
    seeded = [
        _public({"identifier": k, "displayName": seen_names.get(k), "owner": True, "admin": [], "user": {}},
                names, seeded=True)
        for k in sorted(seeded_keys)
    ]
    grants = [_public(g, names) for g in stored["grants"] if g["identifier"] not in seeded_keys]
    granted_keys = {g["identifier"] for g in grants} | seeded_keys
    seen = [
        {**{k: v for k, v in s.items() if k != "claims"},
         "displayName": names.get(_norm(s.get("identifier"))) or s.get("displayName"),
         "ssoName": s.get("displayName"),
         "customName": _norm(s.get("identifier")) in names,
         "local": local_accounts.is_local(s.get("identifier"))}
        for s in stored["seen"] if _norm(s.get("identifier")) not in granted_keys
    ]
    # Password accounts that were never granted nor signed in still belong in
    # the list, or a freshly created account would be nowhere to grant.
    listed = granted_keys | {s["identifier"] for s in seen}
    for a in local_accounts.list_accounts():
        if a["identifier"] not in listed:
            seen.append({"identifier": a["identifier"], "displayName": names.get(a["identifier"]),
                         "ssoName": None, "customName": a["identifier"] in names, "local": True,
                         "lastSeen": None})
    return {
        "updatedAt": stored.get("updatedAt"),
        "scopes": list(ALL_SCOPES),
        "grants": seeded + grants,
        "seen": seen,
    }


def grantees_in(scopes: list[str]) -> list[dict]:
    """People holding a user (or admin) right on any of `scopes` — what an
    admin's "people I granted" list shows, restricted to their own scopes."""
    wanted = set(scopes)
    out = []
    data = _read()
    for g in data["grants"]:
        if g["identifier"] in seeded_owners() or g["owner"]:
            continue
        users = [{"scope": s, "grantedBy": by} for s, by in g["user"].items() if s in wanted]
        admins = [s for s in g["admin"] if s in wanted]
        if users or admins:
            out.append({"identifier": g["identifier"],
                        "displayName": data["names"].get(g["identifier"]) or g.get("displayName"),
                        "user": users, "admin": admins})
    return out


def custom_name(identifier: str | None) -> str | None:
    """The owner-given name for this person, or None."""
    return _read()["names"].get(_norm(identifier)) if identifier else None


def custom_names() -> dict[str, str]:
    return dict(_read()["names"])


def display_name_of(identifier: str) -> str | None:
    key = _norm(identifier)
    for s in _read()["seen"]:
        if _norm(s.get("identifier")) == key:
            return s.get("displayName")
    return None


# --- Changing ---------------------------------------------------------------------

def _guard_seeded(key: str) -> None:
    if key in seeded_owners():
        raise ValueError(
            "That identity is configured as a permanent owner in the deployment "
            "and cannot be changed from here."
        )


def _row(data: dict, key: str, display_name: str | None) -> dict:
    for g in data["grants"]:
        if g["identifier"] == key:
            if display_name and not g.get("displayName"):
                g["displayName"] = display_name
            return g
    g = {"identifier": key, "displayName": display_name or display_name_of(key),
         "owner": False, "admin": [], "user": {}, "updatedAt": None}
    data["grants"].append(g)
    return g


def _drop_empty(data: dict) -> None:
    data["grants"] = [g for g in data["grants"] if g["owner"] or g["admin"] or g["user"]]


def set_grant(
    identifier: str,
    owner: bool,
    admin: list[str],
    user: list[str],
    granted_by: str,
    display_name: str | None = None,
) -> dict:
    """Owner's full edit of one person. Returns the updated listing."""
    key = _norm(identifier)
    if not key:
        raise ValueError("An identifier is required.")
    _guard_seeded(key)
    unknown = [s for s in [*admin, *user] if s not in ALL_SCOPES]
    if unknown:
        raise ValueError(f"Unknown scope: {', '.join(unknown)}")
    if owner and local_accounts.is_local(key):
        raise ValueError("חשבון שם משתמש וסיסמה אינו יכול להיות בעלים.")
    data = _read()
    g = _row(data, key, display_name)
    g["owner"] = bool(owner)
    g["admin"] = sorted(set(admin), key=ALL_SCOPES.index)
    # Keep who originally granted a scope that stays; new ones are the caller's.
    g["user"] = {s: g["user"].get(s) or granted_by for s in user}
    g["updatedAt"] = int(time.time())
    _drop_empty(data)
    _write(data)
    return list_grants()


def set_user_scopes(
    identifier: str,
    add: list[str],
    remove: list[str],
    granted_by: str,
    display_name: str | None = None,
) -> None:
    """Add/remove *user* rights only — what an admin may do. The caller has
    already checked every scope is inside the admin's own admin scopes."""
    key = _norm(identifier)
    if not key:
        raise ValueError("An identifier is required.")
    _guard_seeded(key)
    data = _read()
    g = _row(data, key, display_name)
    for s in add:
        if s in ALL_SCOPES:
            g["user"].setdefault(s, granted_by)
    for s in remove:
        g["user"].pop(s, None)
    g["updatedAt"] = int(time.time())
    _drop_empty(data)
    _write(data)


def set_custom_name(identifier: str, name: str | None) -> None:
    """Give a person a display name, or drop it (None/blank) to go back to the
    name SSO sends."""
    key = _norm(identifier)
    if not key:
        raise ValueError("An identifier is required.")
    name = (name or "").strip()[:80]
    data = _read()
    if name:
        data["names"][key] = name
    else:
        data["names"].pop(key, None)
    _write(data)


def forget(identifier: str) -> None:
    """Drop every trace of a person but the entry log - for a deleted
    password account."""
    key = _norm(identifier)
    data = _read()
    data["grants"] = [g for g in data["grants"] if g["identifier"] != key]
    data["seen"] = [s for s in data["seen"] if _norm(s.get("identifier")) != key]
    data["names"].pop(key, None)
    _write(data)


def remove_grant(identifier: str) -> dict:
    key = _norm(identifier)
    _guard_seeded(key)
    data = _read()
    data["grants"] = [g for g in data["grants"] if g["identifier"] != key]
    _write(data)
    return list_grants()


# --- Sign-ins -------------------------------------------------------------------

def record_seen(identifier: str, display_name: str | None, claims: dict | None = None) -> None:
    """Remember the latest claims and name per person, for display and so an
    owner can pick people from a list instead of typing identifiers."""
    key = _norm(identifier)
    if not key:
        return
    data = _read()
    seen = [s for s in data["seen"] if _norm(s.get("identifier")) != key]
    seen.insert(0, {
        "identifier": key,
        "displayName": display_name or None,
        "lastSeen": int(time.time()),
        "claims": claims or {},
    })
    data["seen"] = seen[:MAX_SEEN]
    _write(data)


def claims_for(identifier: str) -> dict:
    """The claims recorded at this person's last sign-in, or {}."""
    key = _norm(identifier)
    for entry in _read()["seen"]:
        if _norm(entry.get("identifier")) == key:
            return entry.get("claims", {}) or {}
    return {}
