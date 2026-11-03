"""Sign-in, sign-out, who-am-I, and who-may-do-what.

    GET  /api/flightdebrief/auth/status    is SSO on, and who am I right now
    GET  /api/flightdebrief/auth/login     start the sign-in (browser redirect)
    GET  /api/flightdebrief/auth/callback  the IdP sends the browser back here
    POST /api/flightdebrief/auth/logout    drop the session
    POST /api/flightdebrief/auth/password-login   sign in with a password account
    GET  /api/flightdebrief/auth/grants    list access         (owner only)
    PUT  /api/flightdebrief/auth/grants    grant/change access (owner only)
    DELETE .../auth/grants/{identifier}    revoke access       (owner only)
    PUT  /api/flightdebrief/auth/names     rename a person     (owner only)
    GET/POST .../auth/local-accounts       password accounts   (owner only)
    PUT  .../auth/local-accounts/{u}/password, DELETE .../auth/local-accounts/{u}
    POST /api/flightdebrief/access/enter   log a module entry, answer granted/denied
    GET  /api/flightdebrief/access/manage  an admin's people for a module
    PUT  /api/flightdebrief/access/user    an admin grants/removes user rights
    GET  /api/flightdebrief/access/log     the entry log          (owner only)
    GET  /api/flightdebrief/access/stats   entry KPIs and series  (owner only)

Everything lives under /api/flightdebrief/ because the cluster's nginx
ConfigMap proxies only that prefix — a route outside it falls through to the
SPA's catch-all and returns HTML with a 200, which looks like a frontend bug
and is miserable to diagnose.
"""

from __future__ import annotations

import base64
import hashlib
import secrets
import time

from fastapi import APIRouter, Body, Depends, Request
from fastapi.responses import JSONResponse, RedirectResponse

from app.lib import access_store, entry_log, local_accounts, oidc, sessions
from app.lib.applog import log
from app.lib.auth import Identity, dev_open, identity_of, require_administrator, require_owner
from app.lib.http_error import HttpError

router = APIRouter()


def _public_base(request: Request) -> str:
    """The URL the browser actually reached us on.

    Behind an OpenShift route and nginx, request.url is the pod-internal one —
    http, and often the wrong host. The forwarded headers are what carry the
    public origin, and getting this wrong produces a redirect_uri the IdP
    rejects, so it is worth reading them explicitly.
    """
    forwarded_proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip()
    forwarded_host = request.headers.get("x-forwarded-host", "").split(",")[0].strip()
    host = forwarded_host or request.headers.get("host") or request.url.netloc

    if forwarded_proto:
        proto = forwarded_proto
    elif forwarded_host:
        # Forwarded host but no protocol header: we are behind a proxy that did
        # not say. Assume https rather than echoing the scheme of the plaintext
        # hop we received, because TLS terminating at a route is the normal
        # arrangement and guessing "http" produces a redirect_uri the identity
        # provider rejects - with an error that points at the IdP rather than
        # at the proxy header that actually caused it.
        proto = "https"
    else:
        proto = request.url.scheme
    return f"{proto}://{host.split(',')[0].strip()}"


def _is_secure(request: Request) -> bool:
    return _public_base(request).startswith("https://")


@router.get("/api/flightdebrief/auth/status")
async def auth_status(request: Request) -> dict[str, object]:
    """Always answers, signed in or not — the frontend calls this on boot.

    Never 401s: "nobody is signed in" is a perfectly good answer and the normal
    one, since the app is open to anonymous use.
    """
    identity = identity_of(request)
    configured = oidc.is_configured()
    return {
        "ssoConfigured": configured,
        "identityClaim": oidc.IDENTITY_CLAIM or None,
        # Surfaced so the admin screen can warn about it: with a per-process
        # key, sessions silently die on restart and across replicas.
        "sessionSecretConfigured": sessions.has_configured_secret(),
        "authenticated": identity.authenticated,
        # Whether the sign-in pane offers username + password at all, and
        # whether the current session is one.
        "passwordLogin": bool(local_accounts.list_accounts()),
        "localAccount": local_accounts.is_local(identity.identifier),
        "devOpen": dev_open(),
        "role": identity.role,
        "identifier": identity.identifier,
        "name": identity.name,
        "canAdminister": identity.is_owner,
        "adminScopes": sorted(identity.access.admin, key=access_store.ALL_SCOPES.index),
        "userScopes": sorted(identity.access.user, key=access_store.ALL_SCOPES.index),
        "allScopes": list(access_store.ALL_SCOPES),
        # Which platforms' dictionaries this person may edit. The settings
        # button is hidden entirely when this is empty - offering a door to a
        # room you may not enter is worse than no door.
        "platforms": list(identity.platforms),
        "allPlatforms": list(access_store.PLATFORMS),
        "seededOwnerCount": len(access_store.seeded_owners()),
    }


@router.get("/api/flightdebrief/auth/login")
async def auth_login(request: Request, next: str = "/", prompt: str = ""):
    if not oidc.is_configured():
        raise HttpError(
            503, "SSO_NOT_CONFIGURED",
            "Single sign-on is not configured on this deployment.",
        )

    state = secrets.token_urlsafe(24)
    nonce = secrets.token_urlsafe(24)
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(
        hashlib.sha256(verifier.encode("ascii")).digest()
    ).decode("ascii").rstrip("=")

    redirect = oidc.redirect_uri(_public_base(request))

    # `next` is where to land afterwards. Only a same-site path is accepted:
    # echoing an absolute URL back into a redirect is an open redirect, which
    # turns this endpoint into a credible phishing hop.
    safe_next = next if next.startswith("/") and not next.startswith("//") else "/"

    # Only "none" is accepted. It is the one value with a defined meaning here
    # - try silently, do not show anything - and passing an arbitrary string
    # through to the provider would let a link decide what a user is prompted
    # with on their own identity provider.
    silent = prompt == "none"

    response = RedirectResponse(
        oidc.authorization_url(redirect, state, nonce, challenge, prompt="none" if silent else None),
        status_code=302,
    )
    response.set_cookie(
        sessions.LOGIN_COOKIE,
        sessions.sign(
            {"state": state, "nonce": nonce, "verifier": verifier,
             "next": safe_next, "silent": silent},
            sessions.LOGIN_TTL_SEC,
        ),
        **sessions.cookie_kwargs(_is_secure(request), sessions.LOGIN_TTL_SEC),
    )
    return response


def _complete_sign_in(request: Request, code: str, state: str) -> tuple[str, dict]:
    """Turns an authorization code into a session cookie value.

    Shared by both ways a code can reach us - the direct redirect to
    /auth/callback, and the page-delivered exchange below. Everything
    security-relevant lives here precisely so there is exactly one copy of it:
    the state check, the code exchange, and the ID-token validation.

    Returns (cookie value, pending) - the caller decides what to do with the
    response, which is the only thing the two routes disagree about.
    """
    pending = sessions.unsign(request.cookies.get(sessions.LOGIN_COOKIE))
    if not pending:
        raise HttpError(
            400, "SSO_EXPIRED",
            "That sign-in took too long or was started in another browser. Try again.",
        )
    # Constant-time, and against the value WE issued - this is the CSRF check
    # for the callback, and the reason the state was in a signed cookie at all.
    if not secrets.compare_digest(str(pending.get("state", "")), state):
        raise HttpError(400, "SSO_STATE_MISMATCH", "The sign-in response did not match this browser's request.")

    redirect = oidc.redirect_uri(_public_base(request))
    tokens = oidc.exchange_code(code, redirect, str(pending.get("verifier", "")))
    id_token = tokens.get("id_token")
    if not id_token:
        raise HttpError(502, "SSO_NO_ID_TOKEN", "The identity provider returned no ID token.")

    claims = oidc.validate_id_token(id_token, str(pending.get("nonce", "")))

    identifier, display_name, shown_claims = oidc.identity_from_claims(claims)
    sub = str(claims.get("sub", ""))
    # Every claim that could name this person, so FLYTICS_OWNERS matches
    # whichever one the operator knew to write down.
    alts = sorted({
        str(claims.get(c, "") or "").strip().lower()
        for c in oidc.CANDIDATE_CLAIMS
        if str(claims.get(c, "") or "").strip()
    })

    if not identifier:
        raise HttpError(
            401, "SSO_NO_IDENTIFIER",
            "The identity provider returned no claim that identifies you. Set "
            "FLYTICS_OIDC_IDENTITY_CLAIM to the claim it does send.",
            {"claimsSeen": sorted(shown_claims)},
        )

    # Recorded so an owner can grant access by picking a person instead of
    # typing an identifier, and so the claim layout is inspectable.
    access_store.record_seen(identifier, display_name, shown_claims)

    role = access_store.role_for(identifier, set(alts))
    log("auth", f"sign-in: {identifier} sub={sub[:12]} role={role}")

    # Identity only. The role is resolved per request, so a revocation takes
    # effect immediately rather than when this cookie expires.
    return sessions.sign(
        {"sub": sub, "id": identifier, "alts": alts, "name": display_name},
        sessions.SESSION_TTL_SEC,
    ), pending


@router.get("/api/flightdebrief/auth/callback")
async def auth_callback(request: Request, code: str = "", state: str = "", error: str = ""):
    """The identity provider redirected the browser straight here.

    Used when the registered redirect URI points at this endpoint.
    """
    if error:
        # A silent attempt that the provider declined is the expected outcome
        # for anyone without a provider session, not a failure: it means
        # "nobody is signed in here", which is exactly what the app assumed
        # before it asked. Sending them back to where they were, still
        # anonymous, is the whole point - raising would turn an ordinary
        # anonymous visit into an error page nobody asked for.
        pending = sessions.unsign(request.cookies.get(sessions.LOGIN_COOKIE)) or {}
        if pending.get("silent"):
            target = str(pending.get("next", "/")) or "/"
            log("auth", f"silent sign-in declined ({error}) -> {target}")
            response = RedirectResponse(target, status_code=302)
            response.delete_cookie(sessions.LOGIN_COOKIE, path="/")
            return response
        raise HttpError(401, "SSO_REJECTED", f"The identity provider refused the sign-in: {error}")
    if not code or not state:
        raise HttpError(400, "SSO_BAD_CALLBACK", "The sign-in response was incomplete.")

    session_value, pending = _complete_sign_in(request, code, state)
    target = str(pending.get("next", "/")) or "/"
    response = RedirectResponse(target, status_code=302)
    response.set_cookie(
        sessions.SESSION_COOKIE, session_value,
        **sessions.cookie_kwargs(_is_secure(request), sessions.SESSION_TTL_SEC),
    )
    response.delete_cookie(sessions.LOGIN_COOKIE, path="/")
    return response


@router.post("/api/flightdebrief/auth/exchange")
async def auth_exchange(request: Request, body: dict = Body(...)) -> JSONResponse:
    """The browser landed on a page carrying the code, and handed it here.

    Some identity providers are provisioned with the application's root URL as
    the only permitted redirect target - that is what this exists for. The code
    then arrives at a page the SPA renders rather than at an endpoint, so the
    page posts it here instead.

    Security is unchanged, because every check that matters is in
    _complete_sign_in above and is shared with the direct callback: the state
    is still verified against the signed cookie this server issued, the code is
    still exchanged back-channel with the client secret (which never reaches
    the browser), and the ID token is still validated against the provider's
    JWKS. What differs is only the transport of the code over one hop that was
    already a browser redirect.
    """
    code = str(body.get("code") or "").strip()
    state = str(body.get("state") or "").strip()
    if not code or not state:
        raise HttpError(400, "SSO_BAD_CALLBACK", "The sign-in response was incomplete.")

    session_value, pending = _complete_sign_in(request, code, state)
    response = JSONResponse({"ok": True, "next": str(pending.get("next", "/")) or "/"})
    response.set_cookie(
        sessions.SESSION_COOKIE, session_value,
        **sessions.cookie_kwargs(_is_secure(request), sessions.SESSION_TTL_SEC),
    )
    response.delete_cookie(sessions.LOGIN_COOKIE, path="/")
    return response


@router.post("/api/flightdebrief/auth/password-login")
def password_login(request: Request, body: dict = Body(...)) -> JSONResponse:
    """Sign in with a password account an owner created. Sync on purpose: the
    password hash is deliberately slow, and belongs in the thread pool."""
    username = local_accounts.normalize_username(body.get("username"))
    password = str(body.get("password") or "")
    try:
        version = local_accounts.verify(username, password) if username and password else None
    except ValueError as exc:
        raise HttpError(429, "TOO_MANY_ATTEMPTS", str(exc)) from exc
    if not version:
        log("auth", f"password sign-in refused: {username!r}")
        raise HttpError(401, "BAD_CREDENTIALS", "שם משתמש או סיסמה שגויים.")

    identifier = local_accounts.identifier_of(username)
    name = access_store.custom_name(identifier) or username
    access_store.record_seen(identifier, name, {"method": "password", "username": username})
    log("auth", f"password sign-in: {identifier} role={access_store.role_for(identifier)}")
    response = JSONResponse({"ok": True})
    response.set_cookie(
        sessions.SESSION_COOKIE,
        sessions.sign(
            {"sub": identifier, "id": identifier, "alts": [], "name": name,
             "method": "password", "ver": version},
            sessions.SESSION_TTL_SEC,
        ),
        **sessions.cookie_kwargs(_is_secure(request), sessions.SESSION_TTL_SEC),
    )
    return response


@router.post("/api/flightdebrief/auth/logout")
async def auth_logout(request: Request) -> JSONResponse:
    response = JSONResponse({"ok": True})
    response.delete_cookie(sessions.SESSION_COOKIE, path="/")
    response.delete_cookie(sessions.LOGIN_COOKIE, path="/")
    return response


@router.get("/api/flightdebrief/auth/grants")
async def list_grants(_: Identity = Depends(require_owner)) -> dict[str, object]:
    return access_store.list_grants()


@router.put("/api/flightdebrief/auth/grants")
async def put_grant(
    body: dict = Body(...),
    identity: Identity = Depends(require_owner),
) -> dict[str, object]:
    """The owner's full edit of one person: owner flag, admin scopes, user scopes."""
    target = str(body.get("identifier") or "").strip()
    admin = body.get("admin") if isinstance(body.get("admin"), list) else []
    user = body.get("user") if isinstance(body.get("user"), list) else []
    try:
        result = access_store.set_grant(
            target, bool(body.get("owner")), [str(x) for x in admin], [str(x) for x in user],
            granted_by=identity.identifier or "owner", display_name=body.get("displayName"),
        )
    except ValueError as exc:
        raise HttpError(400, "INVALID_GRANT", str(exc)) from exc
    log("auth", f"{identity.identifier} set {target} owner={bool(body.get('owner'))} admin={admin} user={user}")
    return result


@router.delete("/api/flightdebrief/auth/grants/{identifier:path}")
async def delete_grant(
    identifier: str,
    identity: Identity = Depends(require_owner),
) -> dict[str, object]:
    # `:path` because an identifier may be a certificate subject DN, which
    # contains slashes in some directories and would otherwise not survive
    # being a single URL segment.
    try:
        result = access_store.remove_grant(identifier)
    except ValueError as exc:
        raise HttpError(400, "INVALID_GRANT", str(exc)) from exc
    log("auth", f"{identity.identifier} revoked {identifier}")
    return result


@router.put("/api/flightdebrief/auth/names")
def put_name(body: dict = Body(...), identity: Identity = Depends(require_owner)) -> dict[str, object]:
    """Give a person a display name (blank: back to the name SSO sends)."""
    target = str(body.get("identifier") or "")
    try:
        access_store.set_custom_name(target, body.get("name"))
    except ValueError as exc:
        raise HttpError(400, "INVALID_NAME", str(exc)) from exc
    log("auth", f"{identity.identifier} renamed {target} -> {body.get('name')!r}")
    return access_store.list_grants()


@router.get("/api/flightdebrief/auth/local-accounts")
def get_local_accounts(_: Identity = Depends(require_owner)) -> dict[str, object]:
    return {"accounts": local_accounts.list_accounts(), "minPassword": local_accounts.MIN_PASSWORD}


@router.post("/api/flightdebrief/auth/local-accounts")
def create_local_account(body: dict = Body(...), identity: Identity = Depends(require_owner)) -> dict[str, object]:
    try:
        local_accounts.create(str(body.get("username") or ""), str(body.get("password") or ""),
                              created_by=identity.identifier or "owner")
    except ValueError as exc:
        raise HttpError(400, "INVALID_ACCOUNT", str(exc)) from exc
    log("auth", f"{identity.identifier} created password account {body.get('username')!r}")
    return get_local_accounts(identity)


@router.put("/api/flightdebrief/auth/local-accounts/{username}/password")
def reset_local_password(
    username: str, body: dict = Body(...), identity: Identity = Depends(require_owner),
) -> dict[str, object]:
    try:
        local_accounts.reset_password(username, str(body.get("password") or ""))
    except ValueError as exc:
        raise HttpError(400, "INVALID_ACCOUNT", str(exc)) from exc
    log("auth", f"{identity.identifier} reset the password of {username!r}")
    return get_local_accounts(identity)


@router.delete("/api/flightdebrief/auth/local-accounts/{username}")
def delete_local_account(username: str, identity: Identity = Depends(require_owner)) -> dict[str, object]:
    local_accounts.delete(username)
    # Grants, name and "seen" go with it; the entry log keeps its history.
    access_store.forget(local_accounts.identifier_of(local_accounts.normalize_username(username)))
    log("auth", f"{identity.identifier} deleted password account {username!r}")
    return get_local_accounts(identity)


@router.get("/api/flightdebrief/auth/claims")
async def my_claims(request: Request) -> dict[str, object]:
    """What the identity provider actually said about the caller.

    Available to the signed-in person about themselves, and to nobody else.
    With card-based sign-in the claim layout cannot be predicted from outside,
    and the honest way to configure FLYTICS_OIDC_IDENTITY_CLAIM is to look at a
    real token rather than guess. Only the caller's own claims are returned, so
    this exposes nothing they did not already present.
    """
    identity = identity_of(request)
    if not identity.authenticated:
        raise HttpError(401, "NOT_SIGNED_IN", "Sign in first.")
    return {
        "identifier": identity.identifier,
        "role": identity.role,
        "claimUsed": oidc.IDENTITY_CLAIM or "(auto)",
        "candidateOrder": list(oidc.CANDIDATE_CLAIMS),
        "claims": access_store.claims_for(identity.identifier or ""),
    }


# --- Module entry, delegated administration, and the entry log ------------------

@router.post("/api/flightdebrief/access/enter")
def enter_module(request: Request, body: dict = Body(...)) -> dict[str, object]:
    """Called on every entry into a module (and on a Flight Debrief platform
    pick that is refused). Logs the attempt with all the caller's SSO claims,
    granted or not, and answers whether they may enter."""
    module = str(body.get("module") or "")
    if module not in access_store.MODULES:
        raise HttpError(400, "INVALID_MODULE", f"Unknown module: {module}")
    platform = body.get("platform")
    platform = str(platform) if platform in access_store.FD_PLATFORMS else None

    identity = identity_of(request)
    if platform:
        granted = identity.may_use_platform(platform)
    else:
        granted = identity.can_enter(module)
    reason = None
    if not granted:
        reason = ("no-grant" if identity.authenticated
                  else "not-signed-in" if oidc.is_configured() or local_accounts.list_accounts()
                  else "sso-not-configured")
    if not dev_open():
        entry_log.append(
            module, granted, identity.identifier, identity.name,
            access_store.claims_for(identity.identifier or "") if identity.authenticated else {},
            platform=platform, reason=reason,
        )
    return {
        "granted": granted,
        "reason": reason,
        "platforms": [p for p in access_store.FD_PLATFORMS if identity.may_use_platform(p)]
        if module == "flightdebrief" else [],
    }


TRIED_WINDOW_SEC = 7 * 86400


def _admin_scopes(identity: Identity, module: str) -> list[str]:
    scopes = identity.access.admin_scopes_of(module)
    if not scopes:
        raise HttpError(403, "FORBIDDEN", "אינכם מנהלים במודול זה.", {"module": module})
    return scopes


@router.get("/api/flightdebrief/access/manage")
def manage_module(module: str, identity: Identity = Depends(require_administrator)) -> dict[str, object]:
    """An admin's permissions tab for one module: the people who tried to enter
    it (with what they tried and whether they got in), and the people holding
    rights on the admin's own scopes there."""
    scopes = _admin_scopes(identity, module)
    grantees = {g["identifier"]: g for g in access_store.grantees_in(scopes)}
    names = access_store.custom_names()
    tried = []
    # Only the last week: older attempts are history, and the full record is
    # the owner's entry log.
    for p in entry_log.attempted_by([module], since=int(time.time()) - TRIED_WINDOW_SEC):
        p["name"] = names.get(p["identifier"]) or p["name"]
        g = grantees.get(p["identifier"])
        p["holds"] = [u["scope"] for u in g["user"]] + g["admin"] if g else []
        tried.append(p)
    return {"module": module, "scopes": scopes, "tried": tried, "grantees": list(grantees.values())}


@router.put("/api/flightdebrief/access/user")
def put_user_rights(body: dict = Body(...), identity: Identity = Depends(require_administrator)) -> dict[str, object]:
    """Grant or remove *user* rights. An admin may touch only scopes they
    administer; an owner, any scope."""
    target = str(body.get("identifier") or "").strip()
    add = [str(s) for s in body.get("add") or []]
    remove = [str(s) for s in body.get("remove") or []]
    outside = [s for s in add + remove if s not in identity.access.admin]
    if outside:
        raise HttpError(403, "FORBIDDEN_SCOPE", "אין לכם הרשאת ניהול על: " + ", ".join(outside))
    try:
        access_store.set_user_scopes(target, add, remove, granted_by=identity.identifier or "?",
                                     display_name=body.get("displayName"))
    except ValueError as exc:
        raise HttpError(400, "INVALID_GRANT", str(exc)) from exc
    log("auth", f"{identity.identifier} user-rights {target} +{add} -{remove}")
    return {"ok": True}


@router.get("/api/flightdebrief/access/log")
def access_log(
    module: str | None = None, limit: int = 200, offset: int = 0, view: str = "all",
    _: Identity = Depends(require_owner),
) -> dict[str, object]:
    """`view`: "all" (every entry) or "sessions" (one row per visit)."""
    result = entry_log.entries(module or None, max(1, min(limit, 500)), max(0, offset),
                               "sessions" if view == "sessions" else "all")
    # Names the owner set apply to history too.
    names = access_store.custom_names()
    for e in result["entries"]:
        if e.get("identifier") in names:
            e["name"] = names[e["identifier"]]
    return result


@router.get("/api/flightdebrief/access/stats")
def access_stats(days: int = 30, view: str = "all", _: Identity = Depends(require_owner)) -> dict[str, object]:
    return entry_log.stats(max(1, min(days, 365)), "sessions" if view == "sessions" else "all")
