"""Thrown by the parse pipeline, caught centrally by the FastAPI exception handler and mapped to an HTTP response."""

from __future__ import annotations

from typing import Any


class HttpError(Exception):
    def __init__(self, status: int, code: str, message: str, extra: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.extra = extra
