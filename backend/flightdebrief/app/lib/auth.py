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

from dataclasses import dataclass

from fastapi import Request

from app.lib import access_store, oidc, sessions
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
    # Which platforms' dictionaries this person may edit. Empty for anonymous
    # and for a plain user; every platform for an owner.
    platforms: tuple[str, ...] = ()

    @property
    def is_owner(self) -> bool:
        return self.role == access_store.OWNER

    def may_edit_dictionary(self, platform: str) -> bool:
        return platform in self.platforms


ANONYMOUS = Identity(authenticated=False, role=access_store.USER)


def identity_of(request: Request) -> Identity:
    """Resolve the caller from their session cookie.

    No cookie, an expired one, a forged one, or OIDC not configured at all: the
    caller is anonymous, with the `user` role. That is not an error — the app
    is open and anonymous use is the normal case. It only becomes an error when
    a route asks for more, which is `require_role`'s job.

    The role is looked up fresh on every request rather than read from the
    cookie, so revoking someone in the admin page takes effect on their very
    next call instead of whenever their session happens to expire.
    """
    if not oidc.is_configured():
        return ANONYMOUS

    payload = sessions.unsign(request.cookies.get(sessions.SESSION_COOKIE))
    if not payload:
        return ANONYMOUS

    identifier = payload.get("id")
    # Every identifying claim the token carried, so a seeded owner matches
    # whichever one the operator happened to put in FLYTICS_OWNERS.
    values = set(payload.get("alts") or [])
    return Identity(
        authenticated=True,
        role=access_store.role_for(identifier, values),
        identifier=identifier,
        name=payload.get("name"),
        sub=payload.get("sub"),
        platforms=access_store.platforms_for(identifier, values),
    )


def require_role(*allowed: str):
    """FastAPI dependency: refuse anyone whose role is not in `allowed`.

    The two refusals are different on purpose, because the fix is different:

      401  nobody is signed in. The UI should offer a sign-in.
      403  someone is signed in and still may not do this. Signing in again
           will not help; an owner has to grant them access.

    When OIDC is not configured at all, protected routes refuse with a 503 that
    says so. The alternative — letting them through because no identity system
    exists — would mean shipping this feature leaves the admin API exactly as
    open as it was before, while looking protected.
    """

    def dependency(request: Request) -> Identity:
        if not oidc.is_configured():
            raise HttpError(
                503, "SSO_NOT_CONFIGURED",
                "This action needs a signed-in user, but single sign-on is not configured "
                "on this deployment. Set FLYTICS_OIDC_CLIENT_ID, FLYTICS_OIDC_CLIENT_SECRET, "
                "FLYTICS_OIDC_WELL_KNOWN and FLYTICS_OWNERS, then restart the pod.",
            )

        identity = identity_of(request)
        if not identity.authenticated:
            raise HttpError(401, "NOT_SIGNED_IN", "Sign in to do this.")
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


def require_dictionary_access(identity: Identity, platform: str) -> None:
    """Refuse unless this person may edit THIS platform's dictionaries.

    Called from inside the route rather than as a dependency, because the
    platform is a request parameter and not knowable when the dependency is
    declared. An owner passes for every platform; a base administrator passes
    only for the ones granted to them.
    """
    if identity.may_edit_dictionary(platform):
        return
    raise HttpError(
        403, "FORBIDDEN_PLATFORM",
        "Your account does not have access to this platform's dictionaries. "
        "An owner can grant it in the administration screen.",
        {"platform": platform, "allowed": list(identity.platforms)},
    )


# Anyone who may reach the dictionaries at all. The per-platform check above
# is what actually decides; this only keeps plain users out of the door.
require_dictionary_role = require_role(access_store.OWNER, access_store.ADMINISTRATOR)
