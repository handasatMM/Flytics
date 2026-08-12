"""
CSV text encodings common for Excel regional exports (e.g. Hebrew / EU Windows).
Ported from src/lib/csv/encoding.ts — must stay behaviorally identical, including
the (deliberately unfixed) UTF-16 BOM quirk noted below.
"""

from __future__ import annotations

import re

CsvTextEncoding = str  # 'auto' | 'utf-8' | 'windows-1255' | 'windows-1252' | 'iso-8859-8'

CANDIDATES: list[str] = ["utf-8", "windows-1255", "windows-1252", "iso-8859-8"]

# Label -> Python codec name.
_PYTHON_CODEC = {
    "utf-8": "utf-8",
    "windows-1255": "cp1255",
    "windows-1252": "cp1252",
    "iso-8859-8": "iso8859_8",
}

_NON_PRINTABLE_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")

# Leading bytes of binary spreadsheet containers, mapped to what they are.
# This backend only reads delimited text; handed a workbook it used to decode
# the container bytes as text and report a plausible-looking one-column file
# (a ZIP's local-file header becomes a "column name"), which is far worse than
# refusing. The browser converts Excel to CSV before upload — see
# src/flightdebrief/lib/excelToCsv.ts — so reaching this check means something
# posted a workbook directly.
_BINARY_SIGNATURES: list[tuple[bytes, str]] = [
    (b"PK\x03\x04", "an Excel .xlsx/.xlsm workbook (or another zip archive)"),
    (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", "a legacy Excel .xls workbook"),
    (b"%PDF-", "a PDF"),
]


def detect_binary_upload(data: bytes) -> str | None:
    """What kind of binary file this is, or None if it looks like text."""
    for signature, description in _BINARY_SIGNATURES:
        if data.startswith(signature):
            return description
    return None


def _count_replacement(s: str) -> int:
    return s.count("�")


def detect_csv_encoding(sample_bytes: bytes) -> str:
    """Heuristic: pick the label that decodes a sample with the fewest U+FFFD.
    Ties lean toward utf-8, then windows-1252, then iso-8859-8, then windows-1255."""
    if len(sample_bytes) >= 3 and sample_bytes[0] == 0xEF and sample_bytes[1] == 0xBB and sample_bytes[2] == 0xBF:
        return "utf-8"
    if len(sample_bytes) >= 2 and sample_bytes[0] == 0xFF and sample_bytes[1] == 0xFE:
        # Matches the original TS: a UTF-16LE BOM is detected but NOT actually
        # decoded as UTF-16 — it's bug-compatible, not "fixed" here.
        return "utf-8"
    if len(sample_bytes) >= 2 and sample_bytes[0] == 0xFE and sample_bytes[1] == 0xFF:
        return "utf-8"

    preference = {"utf-8": 0, "windows-1255": 3, "windows-1252": 1, "iso-8859-8": 2}

    best = "utf-8"
    best_score = float("inf")

    for label in CANDIDATES:
        try:
            text = sample_bytes.decode(_PYTHON_CODEC[label], errors="replace")
        except LookupError:
            continue
        rep = _count_replacement(text)
        non_print = len(_NON_PRINTABLE_RE.findall(text))
        score = rep * 1000 + non_print * 2 - preference[label] * 0.01
        if score < best_score:
            best_score = score
            best = label
    return best


def decode_csv_to_string(data: bytes, encoding: str) -> tuple[str, str]:
    """`encoding == 'auto'` -> detect from the first 64k of the buffer, then decode all bytes.
    Strips a leading BOM char from the resulting string if present."""
    sample = data[:65536] if len(data) > 65536 else data
    enc = detect_csv_encoding(sample) if encoding == "auto" else encoding

    text = data.decode(_PYTHON_CODEC[enc], errors="replace")
    if text and ord(text[0]) == 0xFEFF:
        text = text[1:]
    return text, enc
