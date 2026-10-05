"""Who may do what. Three roles, one of which is simply "everybody else".

    owner          everything, including this screen. The supreme leaders.
    administrator  a specific module, granted per person. (Module TBD.)
    user           can use the app and change nothing. This is the default for
                   everyone, including anyone not signed in at all.

`user` is not a stored role and is never granted — it is what you are when
nothing else applies. The app stays open and anonymous exactly as before; what
signing in buys is the chance to be something more than `user`.

**Identifiers, not email addresses.**

Access is keyed on whatever claim the identity provider uses to name a person,
because email cannot be assumed. Where sign-in is by smart card the IdP often
issues no email claim at all: people arrive as a UPN, a personal or employee
number, or a certificate subject DN, and `sub` is frequently a bare GUID. See
oidc.identity_from_claims for how that value is chosen.

Two consequences shape this file:

  Seeded owners are matched against EVERY identifying claim in the token, not
  just the chosen one. Someone setting FLYTICS_OWNERS has to type something,
  and they will type the thing they know — an email address, a username — which
  may not be the claim the IdP happens to lead with. Matching broadly means the
  bootstrap works without anyone having to know the claim layout first.

  Grants are made from a list of people who have actually signed in, which is
  what `record_seen` is for. Nobody can read a GUID off a colleague's badge, so
  asking an owner to type one is asking for a support ticket.

**Why owners come from the environment.**

FLYTICS_OWNERS lists the people who are always owners, read from the
environment (on the cluster, the same secret that carries the OIDC client).
They cannot be demoted or removed through the app, and that is the point:

  - Grants are stored in a JSON file under this backend's data directory, and
    that directory has no persistent volume on the live deployment. A rollout
    empties it. If owners lived only there, the first restart would leave the
    admin page permanently unreachable by anyone.
  - A privileged account the running application cannot revoke is also the
    standard answer to "someone removed their own access by mistake".
"""

from __future__ import annotations

import json
import os
import tempfile
import time
from pathlib import Path

OWNER = "owner"
ADMINISTRATOR = "administrator"
USER = "user"

ROLES = (OWNER, ADMINISTRATOR, USER)

# The platforms a dictionary can be scoped to. Mirrors PlatformType in
# src/flightdebrief/lib/types.ts - kept in step by hand, which is tolerable
# because the set changes roughly never and a mismatch fails loudly (an
# unknown platform is rejected rather than silently granting nothing).
PLATFORMS = ("fixedWing", "rotary", "jet", "sahron")
# Highest first — used to resolve someone who matches more than one rule.
_PRECEDENCE = {OWNER: 0, ADMINISTRATOR: 1, USER: 2}

_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "access_grants.json"
STORE_PATH = Path(os.environ.get("FLIGHTDEBRIEF_ACCESS_PATH", _DEFAULT_PATH))

# How many sign-ins to remember. This list exists so an owner can grant access
# by picking a person rather than typing an identifier; it is not an audit log,
# and letting it grow without bound would turn a convenience into a liability.
MAX_SEEN = 200


def seeded_owners() -> set[str]:
    """Always-owners from the environment, lowercased."""
    raw = os.environ.get("FLYTICS_OWNERS", "")
    return {part.strip().lower() for part in raw.split(",") if part.strip()}


def _blank() -> dict:
    return {"version": 2, "updatedAt": None, "grants": [], "seen": []}


def _read() -> dict:
    try:
        data = json.loads(STORE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return _blank()
    if not isinstance(data, dict):
        return _blank()
    data.setdefault("grants", [])
    data.setdefault("seen", [])
    if not isinstance(data["grants"], list) or not isinstance(data["seen"], list):
        return _blank()
    return data


def _key(grant: dict) -> str:
    """The identifier a stored row is keyed on.

    Reads `email` as a fallback so rows written before identifiers were
    generalised keep working instead of silently losing their grant.
    """
    return str(grant.get("identifier") or grant.get("email") or "").strip().lower()


def _write(data: dict) -> dict:
    data["version"] = 2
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


def list_grants() -> dict:
    """Everything the admin screen needs, seeded owners and sign-ins included.

    Seeded owners are returned with `seeded: true` so the UI can show them as
    present but not removable, rather than appearing to offer a delete that
    would silently do nothing.
    """
    stored = _read()
    seeded = [
        {"identifier": value, "displayName": None, "role": OWNER,
         "platforms": list(PLATFORMS), "seeded": True, "grantedAt": None}
        for value in sorted(seeded_owners())
    ]
    seeded_keys = seeded_owners()
    grants = [
        {
            "identifier": _key(g),
            "displayName": g.get("displayName"),
            "role": str(g.get("role", USER)),
            "platforms": [p for p in (g.get("platforms") or []) if p in PLATFORMS],
            "seeded": False,
            "grantedAt": g.get("grantedAt"),
        }
        for g in stored["grants"]
        if _key(g) and _key(g) not in seeded_keys
    ]
    granted_keys = {g["identifier"] for g in grants} | seeded_keys
    return {
        "version": stored.get("version", 2),
        "updatedAt": stored.get("updatedAt"),
        "grants": seeded + grants,
        # People who have signed in but hold no grant — the pick-list that
        # replaces typing an identifier nobody can read off a badge.
        "seen": [s for s in stored["seen"] if str(s.get("identifier", "")).lower() not in granted_keys],
    }


def platforms_for(identifier: str | None, all_values: set[str] | None = None) -> tuple[str, ...]:
    """Which platforms' dictionaries this person may edit.

    An owner gets all of them, always and implicitly - the alternative is a
    supreme leader who can be locked out of a platform by forgetting to tick a
    box, which is not what "access to everything" means. An administrator gets
    exactly what was granted; anyone else gets nothing.
    """
    if role_for(identifier, all_values) == OWNER:
        return PLATFORMS

    candidates = {v.strip().lower() for v in (all_values or set()) if v}
    key = (identifier or "").strip().lower()
    if key:
        candidates.add(key)

    allowed: set[str] = set()
    for grant in _read()["grants"]:
        if _key(grant) not in candidates:
            continue
        if str(grant.get("role")) != ADMINISTRATOR:
            continue
        for platform in grant.get("platforms") or []:
            if platform in PLATFORMS:
                allowed.add(platform)
    # Returned in declaration order rather than set order, so the UI lists them
    # the same way every time.
    return tuple(p for p in PLATFORMS if p in allowed)


def role_for(identifier: str | None, all_values: set[str] | None = None) -> str:
    """The effective role for a signed-in identity.

    `all_values` is every identifying claim the token carried. Seeded owners
    match against any of them so the bootstrap works whichever one the IdP
    leads with; stored grants match the chosen identifier only, since those
    were created from a real sign-in and are already correct.

    Anonymous callers never reach this: they are `user` by definition. When
    someone matches more than one rule the strongest wins, so adding a grant
    can never accidentally weaken a seeded owner.
    """
    key = (identifier or "").strip().lower()
    candidates = {v.strip().lower() for v in (all_values or set()) if v}
    if key:
        candidates.add(key)
    if not candidates:
        return USER

    best = USER
    if candidates & seeded_owners():
        best = OWNER

    for grant in _read()["grants"]:
        if _key(grant) not in candidates:
            continue
        role = str(grant.get("role", USER))
        if role in ROLES and _PRECEDENCE[role] < _PRECEDENCE[best]:
            best = role
    return best


def record_seen(identifier: str, display_name: str | None, claims: dict | None = None) -> None:
    """Remember that someone signed in, so an owner can grant them access.

    Stores the claims the IdP sent alongside them. That is deliberate: with
    card-based sign-in the claim layout is not predictable from outside, and
    being able to look at a real one is the difference between configuring
    FLYTICS_OIDC_IDENTITY_CLAIM correctly and guessing at it.
    """
    key = (identifier or "").strip().lower()
    if not key:
        return
    data = _read()
    seen = [s for s in data["seen"] if str(s.get("identifier", "")).strip().lower() != key]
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
    key = (identifier or "").strip().lower()
    for entry in _read()["seen"]:
        if str(entry.get("identifier", "")).strip().lower() == key:
            return entry.get("claims", {}) or {}
    return {}


def set_grant(
    identifier: str,
    role: str,
    display_name: str | None = None,
    platforms: list[str] | None = None,
) -> dict:
    """Grant or change one person's role. Returns the updated listing."""
    key = (identifier or "").strip().lower()
    if not key:
        raise ValueError("An identifier is required.")
    if role not in ROLES:
        raise ValueError(f"Unknown role: {role}")
    if key in seeded_owners():
        raise ValueError(
            "That identity is configured as a permanent owner in the deployment "
            "and cannot be changed from here."
        )

    data = _read()
    # Carry forward the display name from a previous sign-in when the caller
    # did not supply one, so the list stays readable.
    if not display_name:
        for s in data["seen"]:
            if str(s.get("identifier", "")).strip().lower() == key:
                display_name = s.get("displayName")
                break

    data["grants"] = [g for g in data["grants"] if _key(g) != key]
    # Granting `user` is the same as having no grant at all — storing it would
    # imply a revocation that outranks nothing, and leave rows that do nothing.
    if role != USER:
        # Unknown platform names are dropped rather than stored: a typo that
        # silently grants nothing is better than one that is carried around
        # forever looking like it means something.
        scope = [p for p in (platforms or []) if p in PLATFORMS]
        data["grants"].append({
            "identifier": key,
            "displayName": display_name,
            "role": role,
            # An owner's scope is implicit, so storing one would be a second
            # source of truth that could drift out of agreement with the first.
            "platforms": [] if role == OWNER else scope,
            "grantedAt": int(time.time()),
        })
    _write(data)
    return list_grants()


def remove_grant(identifier: str) -> dict:
    key = (identifier or "").strip().lower()
    if key in seeded_owners():
        raise ValueError(
            "That identity is configured as a permanent owner in the deployment "
            "and cannot be removed from here."
        )
    data = _read()
    data["grants"] = [g for g in data["grants"] if _key(g) != key]
    _write(data)
    return list_grants()
