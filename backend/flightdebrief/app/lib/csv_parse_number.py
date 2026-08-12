"""
Parse numeric cells from CSV / Excel->CSV, ported from src/lib/csv/parseNumber.ts:
- US / EU groupings: 1,234.56  and 1.234,56
- Comma decimals: 32,11
- Degree annotations: 12,3deg  12.3 deg  (deg)  {deg}
- DMS: 32deg7'8.2"N  32,07deg7'8,2"
- Compass suffix: 32,5N  45.0W (E/N positive, S/W negative for lat/lon)
- Strips mojibake (U+FFFD) and stray `?` in corrupted exports
"""

from __future__ import annotations

import math
import re

_MOJIBAKE_RE = re.compile("[�?]+")
_DEG_GLYPHS_RE = re.compile("[°º˚∘]")
_WHITESPACE_RE = re.compile("[\\s    ]")
_NEG_PARENS_RE = re.compile(r"^\((.*)\)$")
_SCI_RE = re.compile(r"^[+-]?(?:\d+\.?\d*|\d*\.?\d+)[eE][+-]?\d+$")
_DMS_RE = re.compile(
    "^([+-]?\\d{1,3}(?:[.,]\\d+)?)\\s*°\\s*(\\d{1,2}(?:[.,]\\d+)?)"
    "(?:\\s*['’′]\\s*(\\d{1,2}(?:[.,]\\d+)?))?"
    "(?:\\s*[\"”″]?\\s*)?"
    "([NSEWnsew])?$"
)
_HEMI_RE = re.compile("^(.*\\d)\\s*°?\\s*([NSEWnsew])$", re.IGNORECASE)
_DEG_PAREN_RE = re.compile(r"\(deg(rees?)?\)", re.IGNORECASE)
_DEG_BRACE_RE = re.compile(r"\{deg(rees?)?\}", re.IGNORECASE)
_DEG_WORD_RE = re.compile(r"\bdeg(rees?)?\b", re.IGNORECASE)


def _is_finite(n: float) -> bool:
    return math.isfinite(n)


def _strip_all_whitespace(s: str) -> str:
    return _WHITESPACE_RE.sub("", s)


def _apply_locale_number_rules(s0: str) -> float:
    s = s0
    if s == "" or s.startswith("#"):
        return math.nan
    if s.lower() == "nan" or s == "-" or s == ",":
        return math.nan

    neg_parens = _NEG_PARENS_RE.match(s)
    if neg_parens:
        s = f"-{neg_parens.group(1)}"

    if _SCI_RE.match(s):
        try:
            n = float(s)
        except ValueError:
            return math.nan
        return n if _is_finite(n) else math.nan

    comma_i = s.find(",")
    dot_i = s.find(".")

    if comma_i >= 0 and dot_i >= 0:
        if comma_i > dot_i:
            s = s.replace(".", "").replace(",", ".", 1)
        else:
            s = s.replace(",", "")
    elif comma_i >= 0:
        parts = s.split(",")
        if len(parts) > 2:
            s = s.replace(",", "")
        elif len(parts) == 2:
            a, b = parts
            if not a.isdigit() or not b.isdigit():
                s = f"{a}.{b}"
            elif len(b) == 3 and 1 <= len(a) <= 3:
                if len(a) == 1 and a != "0":
                    s = a + b
                else:
                    s = f"{a}.{b}"
            else:
                s = f"{a}.{b}"
    elif dot_i >= 0:
        parts = s.split(".")
        if len(parts) > 2:
            s = "".join(parts[:-1]) + "." + parts[-1]

    try:
        n = float(s)
    except ValueError:
        return math.nan
    return n if _is_finite(n) else math.nan


def _try_parse_dms_to_decimal(s0: str) -> float | None:
    t = re.sub("[\\s  ]+", " ", s0).strip()
    if "°" not in t:
        return None
    m = _DMS_RE.match(t)
    if not m:
        return None

    d_tok = m.group(1) or ""
    min_tok = m.group(2) or "0"
    sec_tok = m.group(3) or ""
    d = _apply_locale_number_rules(_strip_all_whitespace(_MOJIBAKE_RE.sub("", d_tok)))
    minutes = _apply_locale_number_rules(_strip_all_whitespace(_MOJIBAKE_RE.sub("", min_tok)))
    sec = (
        _apply_locale_number_rules(_strip_all_whitespace(_MOJIBAKE_RE.sub("", sec_tok)))
        if sec_tok != ""
        else 0.0
    )
    if not (_is_finite(d) and _is_finite(minutes) and _is_finite(sec)):
        return None
    if minutes >= 60 or sec >= 60:
        return None

    v = abs(d) + minutes / 60 + sec / 3600
    if d < 0:
        v = -v
    letter = m.group(4)
    if letter:
        u = letter.upper()
        if u in ("S", "W"):
            v = -abs(v)
    return v


def _extract_hemisphere_sign(s0: str) -> tuple[str, int]:
    s = re.sub("[\\s ]+", " ", s0.strip())
    m = _HEMI_RE.match(s)
    if not m:
        return s0.strip(), 1
    ch = m.group(2).upper()
    before = m.group(1).strip()
    if before == "":
        return s0.strip(), 1
    if ch in ("S", "W"):
        return before, -1
    return before, 1


def parse_numeric_cell(raw: str) -> float:
    s0 = str(raw).strip()
    if s0 == "" or s0.startswith("#"):
        return math.nan

    # Fast path for cells that are already plain numbers — which is nearly all
    # of them in a real export. The locale/DMS/hemisphere handling below runs
    # around nine regex passes per cell, and profiling a 15k-row import showed
    # it accounting for 93% of the entire parse (24.4s of 26.7s across 1.27M
    # calls), which is what made a large flight look like the app had frozen.
    #
    # `float()` accepts exactly the unambiguous forms — "3.14", "-2", "1e5" —
    # and rejects everything the slow path exists for ("1.234,56", "32,5N",
    # "12,3deg"), so those still fall through to it. Non-finite results are
    # excluded too, matching the `_is_finite` guards below: "inf" is not a
    # reading, and letting it through here would change behaviour.
    try:
        fast = float(s0)
        if math.isfinite(fast):
            return fast
    except ValueError:
        pass

    dms = _try_parse_dms_to_decimal(s0)
    if dms is not None and _is_finite(dms):
        return dms

    work_in = _MOJIBAKE_RE.sub("", s0)
    no_hemi, hem = _extract_hemisphere_sign(work_in)
    work = _strip_all_whitespace(
        _DEG_WORD_RE.sub(
            "",
            _DEG_BRACE_RE.sub(
                "",
                _DEG_PAREN_RE.sub("", _DEG_GLYPHS_RE.sub("", _MOJIBAKE_RE.sub("", no_hemi))),
            ),
        )
    )

    n = _apply_locale_number_rules(work)
    if not _is_finite(n):
        return math.nan
    return n * hem
