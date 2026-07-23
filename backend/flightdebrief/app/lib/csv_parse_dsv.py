"""
Delimiter-separated values parser, ported from src/lib/csv/parseDsvText.ts
(itself ported from d3-dsv's `parseRows`, ISC licensed). RFC4180-style quoting:
`""` inside a quoted field is an escaped literal `"`.
"""

from __future__ import annotations

from typing import NamedTuple

QUOTE = '"'
NEWLINE = "\n"
RETURN = "\r"

_EOL = object()
_EOF = object()


class CsvTable(NamedTuple):
    """Columnar (structure-of-arrays) rather than one dict per row — for a
    wide, many-row CSV, materializing a Python dict per row multiplies memory
    far past the raw file size (each dict carries real hash-table overhead on
    top of the string values), which was tipping large real-world uploads
    into OOM well before naive file-size-based memory budgeting predicted."""
    columns: list[str]
    data: dict[str, list[str]]
    row_count: int


def _parse_rows_raw(text: str, delimiter: str) -> list[list[str]]:
    n = len(text)
    if n > 0 and text[n - 1] == NEWLINE:
        n -= 1
    if n > 0 and text[n - 1] == RETURN:
        n -= 1

    state = {"pos": 0, "eof": n <= 0, "eol": False}

    def token() -> object | str:
        if state["eof"]:
            return _EOF
        if state["eol"]:
            state["eol"] = False
            return _EOL

        j = state["pos"]

        if j < n and text[j] == QUOTE:
            # Scan for the real closing quote; `""` inside is an escaped literal `"`.
            scan = j + 1
            q: int | None = None
            while scan < n:
                if text[scan] == QUOTE:
                    if scan + 1 < n and text[scan + 1] == QUOTE:
                        scan += 2
                        continue
                    q = scan
                    break
                scan += 1

            if q is None:
                # Unterminated quoted field — treat the rest of the text as its content.
                content = text[j + 1 : n].replace('""', '"')
                state["pos"] = n
                state["eof"] = True
                return content

            content = text[j + 1 : q].replace('""', '"')
            i = q + 1
            if i >= n:
                state["eof"] = True
            else:
                c = text[i]
                i += 1
                if c == NEWLINE:
                    state["eol"] = True
                elif c == RETURN:
                    state["eol"] = True
                    if i < n and text[i] == NEWLINE:
                        i += 1
                # else: assumed to be the delimiter — consumed silently, same as the
                # unquoted branch returning at a delimiter without flagging eol/eof.
            state["pos"] = i
            return content

        # Unquoted field: scan until delimiter, newline, return, or end of text.
        i = j
        while i < n:
            c = text[i]
            char_pos = i
            i += 1
            if c == NEWLINE:
                state["eol"] = True
                state["pos"] = i
                return text[j:char_pos]
            if c == RETURN:
                state["eol"] = True
                if i < n and text[i] == NEWLINE:
                    i += 1
                state["pos"] = i
                return text[j:char_pos]
            if c == delimiter:
                state["pos"] = i
                return text[j:char_pos]
        state["eof"] = True
        state["pos"] = n
        return text[j:n]

    rows: list[list[str]] = []
    while True:
        t = token()
        if t is _EOF:
            break
        row: list[str] = []
        while t is not _EOL and t is not _EOF:
            row.append(t)  # type: ignore[arg-type]
            t = token()
        rows.append(row)
    return rows


def parse_dsv_to_columns(text: str, delimiter: str) -> CsvTable:
    """First row = column names. Same delimiter is used for the whole file."""
    string_rows = _parse_rows_raw(text, delimiter)
    if len(string_rows) == 0:
        return CsvTable(columns=[], data={}, row_count=0)

    columns = [c.strip() for c in string_rows[0]]
    row_count = len(string_rows) - 1
    data: dict[str, list[str]] = {col: [""] * row_count for col in columns}
    for r in range(1, len(string_rows)):
        cells = string_rows[r]
        i = r - 1
        for c, col in enumerate(columns):
            if c < len(cells):
                data[col][i] = cells[c]
    return CsvTable(columns=columns, data=data, row_count=row_count)
