"""OpenID Connect: configuration, discovery, and ID-token validation.

The app is NOT behind a login wall. Anyone can open it and use it exactly as
before, anonymously, and that is deliberate — signing in is how someone proves
they are allowed to *change* things, not how they are allowed to look at them.
So everything here is optional: with no OIDC environment set, `is_configured()`
is False, no login is offered, and every caller is an anonymous `user`.

Configuration comes from the environment, which on the cluster means the
OpenShift secret:

    FLYTICS_OIDC_CLIENT_ID        the client id registered with the IdP
    FLYTICS_OIDC_CLIENT_SECRET    its secret
    FLYTICS_OIDC_WELL_KNOWN       the discovery URL (.../.well-known/openid-configuration)
    FLYTICS_OIDC_REDIRECT_URL     optional; where the IdP sends the browser back.
                                  Derived from the incoming request when unset,
                                  but set it explicitly if the IdP is strict
                                  about exact matches.
    FLYTICS_SESSION_SECRET        signing key for the session cookie. REQUIRED
                                  when OIDC is on — see sessions.py for why a
                                  generated one is not good enough.
    FLYTICS_OWNERS                comma-separated emails who are always owners.
                                  This is the bootstrap: see access_store.py.

Tokens are validated, never trusted. The ID token's signature is checked
against the IdP's published JWKS, and issuer, audience, expiry and nonce are
all verified. Decoding a JWT without verifying it is the single most common way
this kind of integration is got wrong — the payload is base64, not proof.
"""

from __future__ import annotations

import json
import os
import ssl
import threading
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass

import jwt
from jwt import PyJWKClient

from app.lib.http_error import HttpError

CLIENT_ID = os.environ.get("FLYTICS_OIDC_CLIENT_ID", "").strip()
CLIENT_SECRET = os.environ.get("FLYTICS_OIDC_CLIENT_SECRET", "").strip()
WELL_KNOWN = os.environ.get("FLYTICS_OIDC_WELL_KNOWN", "").strip()
CONFIGURED_REDIRECT = os.environ.get("FLYTICS_OIDC_REDIRECT_URL", "").strip()

# Where to find the CA that signed the identity provider's certificate.
#
# An enterprise IdP on a closed network is normally behind the organisation's
# own CA, which is not in any public trust store - so Python rejects it with
# "self-signed certificate in certificate chain" even though nothing is wrong.
# Point this at the CA bundle (the same one the database connection uses, if
# it is the same authority) and every TLS call this module makes will trust it:
# discovery, the token exchange, and the JWKS fetch.
#
# Deliberately a path to a CA, not a switch to turn verification off. An
# unverified token endpoint is a token endpoint anyone on the network can
# impersonate, which would make the whole sign-in theatre.
CA_CERT_PATH = os.environ.get("FLYTICS_OIDC_CA_CERT_PATH", "").strip()

# Which claim identifies a person.
#
# Email is NOT assumed. Where sign-in is by smart card, the identity provider
# often issues no email claim at all - the person arrives as a UPN, a personal
# or employee number, or a certificate subject DN, and `sub` may be a bare
# GUID. Guessing wrong here means FLYTICS_OWNERS matches nobody and the admin
# screen is unreachable, so the claim is configurable and, failing that,
# resolved by trying the usual candidates in order.
#
# `sub` is last because it is the only one OIDC guarantees to exist, so it is
# the fallback that always works - and the only one a human cannot read off a
# badge, which is why the admin screen grants from a list of people who have
# actually signed in rather than from a text box.
IDENTITY_CLAIM = os.environ.get("FLYTICS_OIDC_IDENTITY_CLAIM", "").strip()
CANDIDATE_CLAIMS = ("email", "preferred_username", "upn", "unique_name", "samaccountname", "sub")

# Claims never worth showing or storing: large, noisy, or token plumbing.
_BORING_CLAIMS = frozenset({
    "aud", "exp", "iat", "nbf", "jti", "at_hash", "c_hash", "s_hash",
    "nonce", "azp", "auth_time", "sid", "typ", "session_state", "acr", "amr",
})

CALLBACK_PATH = "/api/flightdebrief/auth/callback"

# How long a discovery document is reused before being re-fetched. The IdP's
# endpoints and signing keys do rotate; an hour is short enough to pick that up
# without hitting the IdP on every sign-in.
_DISCOVERY_TTL_SEC = 3600.0
_HTTP_TIMEOUT_SEC = 10.0


def is_configured() -> bool:
    """True only when every piece needed to complete a sign-in is present.

    Partial configuration is treated as unconfigured on purpose: offering a
    login button that cannot possibly work is worse than offering none.
    """
    return bool(CLIENT_ID and CLIENT_SECRET and WELL_KNOWN)


@dataclass
class Discovery:
    authorization_endpoint: str
    token_endpoint: str
    jwks_uri: str
    issuer: str
    end_session_endpoint: str | None


def _ssl_context() -> ssl.SSLContext | None:
    """The TLS context for every call to the IdP, or None for system defaults.

    Built once per call rather than cached: it is cheap next to the network
    round trip it guards, and it means dropping a corrected CA file into the
    mount takes effect on the next sign-in instead of needing a restart.
    """
    if not CA_CERT_PATH:
        return None
    try:
        return ssl.create_default_context(cafile=CA_CERT_PATH)
    except (OSError, ssl.SSLError) as exc:
        raise HttpError(
            500, "OIDC_CA_UNREADABLE",
            f"FLYTICS_OIDC_CA_CERT_PATH points at {CA_CERT_PATH}, which could not be "
            f"read as a CA bundle ({type(exc).__name__}: {exc}).",
        ) from exc


_discovery: Discovery | None = None
_discovery_at: float = 0.0
_discovery_lock = threading.Lock()
_jwk_client: PyJWKClient | None = None


def _get_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=_HTTP_TIMEOUT_SEC, context=_ssl_context()) as resp:
        return json.loads(resp.read().decode("utf-8"))


def discovery(force: bool = False) -> Discovery:
    """The IdP's published endpoints, cached.

    Any failure here is reported as a 502 naming the discovery URL rather than
    a bare stack trace: on site, a wrong or unreachable well-known URL is by
    far the most likely cause, and the operator is the one who can fix it.
    """
    global _discovery, _discovery_at, _jwk_client
    with _discovery_lock:
        fresh = _discovery is not None and (time.monotonic() - _discovery_at) < _DISCOVERY_TTL_SEC
        if fresh and not force:
            return _discovery  # type: ignore[return-value]
        try:
            doc = _get_json(WELL_KNOWN)
        except Exception as exc:
            raise HttpError(
                502, "OIDC_DISCOVERY_FAILED",
                f"Could not read the identity provider's configuration from {WELL_KNOWN} "
                f"({type(exc).__name__}: {exc}). "
                + (
                    "This looks like a TLS trust problem: the identity provider's certificate "
                    "is signed by a CA this pod does not trust. Set FLYTICS_OIDC_CA_CERT_PATH "
                    "to that CA's bundle - the same authority the database connection uses, if "
                    "it is the same one."
                    if "CERTIFICATE_VERIFY_FAILED" in str(exc)
                    else "Check FLYTICS_OIDC_WELL_KNOWN and that the pod can reach the identity provider."
                ),
            ) from exc

        missing = [k for k in ("authorization_endpoint", "token_endpoint", "jwks_uri", "issuer") if not doc.get(k)]
        if missing:
            raise HttpError(
                502, "OIDC_DISCOVERY_INCOMPLETE",
                f"The identity provider's configuration is missing: {', '.join(missing)}.",
            )

        _discovery = Discovery(
            authorization_endpoint=doc["authorization_endpoint"],
            token_endpoint=doc["token_endpoint"],
            jwks_uri=doc["jwks_uri"],
            issuer=doc["issuer"],
            end_session_endpoint=doc.get("end_session_endpoint"),
        )
        _discovery_at = time.monotonic()
        # Rebuilt alongside discovery so a key rotation is picked up with it.
        _jwk_client = PyJWKClient(_discovery.jwks_uri, cache_keys=True, ssl_context=_ssl_context())
        return _discovery


def redirect_uri(request_base: str) -> str:
    """Where the IdP sends the browser back.

    An explicitly configured value always wins. IdPs match redirect URIs
    exactly, and behind a route + nginx the app cannot always reconstruct the
    public URL it was reached on — so when the derived value is wrong, this is
    the setting that fixes it without a rebuild.
    """
    if CONFIGURED_REDIRECT:
        return CONFIGURED_REDIRECT
    return request_base.rstrip("/") + CALLBACK_PATH


def authorization_url(
    redirect: str,
    state: str,
    nonce: str,
    code_challenge: str,
    prompt: str | None = None,
) -> str:
    """Build the authorization request.

    `prompt="none"` asks the provider to authenticate the browser WITHOUT any
    interaction: if it already knows who this is - an existing provider
    session, or a smart card it can read - it returns a code as usual, and if
    it does not it returns `error=login_required` instead of showing a login
    screen. That is what lets the app identify someone on the way into a
    module without a visible sign-in step, and without trapping anyone who
    has no provider session in a page they did not ask for.
    """
    d = discovery()
    params = {
        "response_type": "code",
        "client_id": CLIENT_ID,
        "redirect_uri": redirect,
        "scope": "openid profile email",
        "state": state,
        "nonce": nonce,
        # PKCE. Not strictly required for a confidential client, but it closes
        # authorization-code interception regardless of how the secret is held,
        # and costs nothing.
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
    }
    if prompt:
        params["prompt"] = prompt
    return d.authorization_endpoint + "?" + urllib.parse.urlencode(params)


def exchange_code(code: str, redirect: str, code_verifier: str) -> dict:
    """Authorization code -> tokens, over a back-channel POST."""
    d = discovery()
    body = urllib.parse.urlencode({
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": redirect,
        "client_id": CLIENT_ID,
        "client_secret": CLIENT_SECRET,
        "code_verifier": code_verifier,
    }).encode("utf-8")
    req = urllib.request.Request(
        d.token_endpoint,
        data=body,
        headers={
            "Content-Type": "application/x-www-form-urlencoded",
            "Accept": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=_HTTP_TIMEOUT_SEC, context=_ssl_context()) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:400]
        raise HttpError(
            502, "OIDC_TOKEN_EXCHANGE_FAILED",
            f"The identity provider rejected the token exchange ({exc.code}). {detail}",
        ) from exc
    except Exception as exc:
        raise HttpError(
            502, "OIDC_TOKEN_EXCHANGE_FAILED",
            f"Could not reach the identity provider's token endpoint ({type(exc).__name__}: {exc}).",
        ) from exc


def validate_id_token(id_token: str, nonce: str) -> dict:
    """Verify the ID token properly, and return its claims.

    Everything here is a check that something else would otherwise have to be
    taken on faith:
      signature  the token really came from this IdP
      issuer     and not from a different one that happens to use the same keys
      audience   and was minted for THIS client, not another app in the realm
      expiry     and is still valid
      nonce      and belongs to the sign-in this browser actually started,
                 which is what stops a token being replayed into someone
                 else's session.
    """
    discovery()  # ensures _jwk_client matches current discovery
    if _jwk_client is None:
        raise HttpError(502, "OIDC_NOT_READY", "The identity provider's signing keys are unavailable.")

    try:
        signing_key = _jwk_client.get_signing_key_from_jwt(id_token)
        claims = jwt.decode(
            id_token,
            signing_key.key,
            algorithms=["RS256", "RS384", "RS512", "ES256", "ES384"],
            audience=CLIENT_ID,
            issuer=discovery().issuer,
            options={"require": ["exp", "iat", "iss", "aud", "sub"]},
        )
    except jwt.PyJWTError as exc:
        raise HttpError(401, "OIDC_INVALID_TOKEN", f"The sign-in token did not validate: {exc}") from exc

    if nonce and claims.get("nonce") != nonce:
        raise HttpError(401, "OIDC_NONCE_MISMATCH", "The sign-in response did not match this browser's request.")

    return claims


def identity_from_claims(claims: dict) -> tuple[str, str, dict]:
    """(identifier, display name, claims worth showing) from a validated token.

    The identifier is what access is granted against. It is lowercased for
    matching, because directories are inconsistent about case and nobody
    intends `A.Cohen@x` and `a.cohen@x` to be two different people.

    The third return value exists so an operator can SEE what their identity
    provider actually sent. With card-based sign-in that is not predictable
    from the outside, and the alternative to showing it is a support ticket
    that reads "it says I have no access and I do not know why".
    """
    if IDENTITY_CLAIM:
        raw = str(claims.get(IDENTITY_CLAIM, "") or "").strip()
    else:
        raw = ""
        for candidate in CANDIDATE_CLAIMS:
            value = str(claims.get(candidate, "") or "").strip()
            if value:
                raw = value
                break

    display = str(
        claims.get("name")
        or claims.get("given_name")
        or claims.get("preferred_username")
        or raw
        or ""
    ).strip()

    shown = {
        k: v for k, v in claims.items()
        if k not in _BORING_CLAIMS and isinstance(v, (str, int, float, bool))
    }
    return raw.lower(), display, shown
