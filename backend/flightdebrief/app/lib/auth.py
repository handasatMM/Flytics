"""The one place access is decided. Every protected route goes through here.

Deliberately one narrow surface — `identity_of(request)` and
`require_role(...)` — rather than checks scattered through the routes. Two
reasons: a reader can see the entire access-control policy in one file, and
when the mechanism changes (a different IdP, group claims instead of an email
list, a sidecar putting identity in a header) exactly one file changes and no
call site does.

The frontend has a matching `useAuth()` hook, and it is worth being blunt about
what that is for: the frontend hides things people cannot use, which is
courtesy, not security. A client-side route guard is a suggestion to a browser.
**This file is the security boundary.** Anything not enforced here is not
enforced.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field

from fastapi import Request

from app.lib import access_store, local_accounts, oidc, sessions
from app.lib.http_error import HttpError


@dataclass(frozen=True)
class Identity:
    """Who is calling, and what they may do."""

    authenticated: bool
    role: str
    # Whatever claim names this person at this IdP - an email, a UPN, an
    # employee number, or a certificate subject. Not assumed to be an address.
    identifier: str | None = None
    name: str | None = None
    sub: str | None = None
    # Which Flight Debrief platforms' dictionaries this person may edit — the
    # ones they administer; every one for an owner.
    platforms: tuple[str, ...] = ()
    access: access_store.Access = field(default=access_store.NO_ACCESS, compare=False)

    @property
    def is_owner(self) -> bool:
        return self.access.owner

    def may_edit_dictionary(self, platform: str) -> bool:
        return platform in self.platforms

    def can_enter(self, module: str) -> bool:
        return self.access.can_enter(module)

    def may_use_platform(self, platform: str) -> bool:
        return f"flightdebrief:{platform}" in self.access.user


ANONYMOUS = Identity(authenticated=False, role=access_store.NONE)


def dev_open() -> bool:
    """FLYTICS_DEV_OPEN=1 opens every module to everyone, as owner. For a
    developer laptop with no identity provider — never set it on a cluster."""
    return os.environ.get("FLYTICS_DEV_OPEN", "").strip() == "1"


_DEV_OWNER = Identity(
    authenticated=True, role=access_store.OWNER, identifier="dev", name="Developer (FLYTICS_DEV_OPEN)",
    platforms=access_store.FD_PLATFORMS, access=access_store.Access(True, frozenset(), frozenset()),
)


def identity_of(request: Request) -> Identity:
    """Resolve the caller from their session cookie.

    No cookie, an expired one, a forged one, or OIDC not configured at all: the
    caller is anonymous and holds no access — every module is locked to them.

    Access is looked up fresh on every request rather than read from the
    cookie, so a grant or a revocation takes effect on the person's very next
    call instead of whenever their session happens to expire.
    """
    if dev_open():
        return _DEV_OWNER

    payload = sessions.unsign(request.cookies.get(sessions.SESSION_COOKIE))
    if not payload:
        return ANONYMOUS

    identifier = payload.get("id")
    if payload.get("method") == "password":
        # Valid only while the account exists under the password it was signed
        # in with: deleting the account or resetting its password ends the
        # session on the next request, not when the cookie expires.
        username = str(identifier or "")[len(local_accounts.PREFIX):]
        if not local_accounts.is_local(identifier) or \
                local_accounts.version_of(username) != payload.get("ver"):
            return ANONYMOUS
        values: set[str] = set()
    elif not oidc.is_configured():
        return ANONYMOUS
    else:
        # Every identifying claim the token carried, so a seeded owner matches
        # whichever one the operator happened to put in FLYTICS_OWNERS.
        values = set(payload.get("alts") or [])
    acc = access_store.access_for(identifier, values)
    return Identity(
        authenticated=True,
        role=acc.role,
        identifier=identifier,
        name=access_store.custom_name(identifier) or payload.get("name"),
        sub=payload.get("sub"),
        platforms=tuple(p for p in access_store.FD_PLATFORMS if f"flightdebrief:{p}" in acc.admin),
        access=acc,
    )


def _signed_in(request: Request) -> Identity:
    identity = identity_of(request)
    if identity.authenticated:
        return identity
    if not oidc.is_configured() and not local_accounts.list_accounts():
        raise HttpError(
            503, "SSO_NOT_CONFIGURED",
            "This action needs a signed-in user, but single sign-on is not configured "
            "on this deployment. Set FLYTICS_OIDC_CLIENT_ID, FLYTICS_OIDC_CLIENT_SECRET, "
            "FLYTICS_OIDC_WELL_KNOWN and FLYTICS_OWNERS, then restart the pod.",
        )
    raise HttpError(401, "NOT_SIGNED_IN", "Sign in to do this.")


def require_role(*allowed: str):
    """FastAPI dependency: refuse anyone whose role is not in `allowed`.

    The two refusals are different on purpose, because the fix is different:

      401  nobody is signed in. The UI should offer a sign-in.
      403  someone is signed in and still may not do this. Signing in again
           will not help; someone has to grant them access.

    When OIDC is not configured at all, protected routes refuse with a 503 that
    says so, rather than letting everyone through.
    """

    def dependency(request: Request) -> Identity:
        identity = _signed_in(request)
        if identity.role not in allowed:
            raise HttpError(
                403, "FORBIDDEN",
                "Your account does not have access to this. An owner can grant it "
                "in the administration screen.",
                {"role": identity.role, "required": list(allowed)},
            )
        return identity

    return dependency


# The common case, named so routes read as policy rather than plumbing.
require_owner = require_role(access_store.OWNER)
require_administrator = require_role(access_store.OWNER, access_store.ADMINISTRATOR)
require_signed_in = _signed_in


def require_module(module: str):
    """FastAPI dependency: refuse anyone who may not enter `module`."""

    def dependency(request: Request) -> Identity:
        identity = _signed_in(request)
        if not identity.can_enter(module):
            raise HttpError(
                403, "FORBIDDEN_MODULE",
                "מצטערים, אין לכם הרשאות",
                {"module": module},
            )
        return identity

    return dependency


def require_platform_access(identity: Identity, platform: str) -> None:
    """Refuse unless this person may use THIS Flight Debrief platform.
    Called inside routes, since the platform is a request parameter."""
    if identity.may_use_platform(platform):
        return
    raise HttpError(
        403, "FORBIDDEN_PLATFORM",
        "מצטערים, אין לכם הרשאות לפלטפורמה זו",
        {"platform": platform},
    )


def require_dictionary_access(identity: Identity, platform: str) -> None:
    """Refuse unless this person administers THIS platform (owners administer
    every platform). Only a platform's admins edit its dictionaries."""
    if identity.may_edit_dictionary(platform):
        return
    raise HttpError(
        403, "FORBIDDEN_PLATFORM",
        "Your account does not have access to this platform's dictionaries. "
        "An owner can grant it in the administration screen.",
        {"platform": platform, "allowed": list(identity.platforms)},
    )


# Anyone who may reach the dictionaries at all. The per-platform check above
# is what actually decides; this only keeps everyone else out of the door.
require_dictionary_role = require_role(access_store.OWNER, access_store.ADMINISTRATOR)
