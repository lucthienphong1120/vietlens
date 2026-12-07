"""DNSE LightSpeed REST (docs/08 §1.2–1.3): HMAC-signed GETs. Used for market working dates."""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
import uuid
from datetime import date
from email.utils import formatdate
from typing import Any, Self

import httpx
from aiolimiter import AsyncLimiter

BASE = "https://openapi.dnse.com.vn"
VERSION = "2026-07-23"


def sign_headers(
    key: str, secret: str, method: str, path: str, *, date_str: str | None = None, nonce: str | None = None
) -> dict[str, str]:
    date_str = date_str or formatdate(usegmt=True)
    nonce = nonce or uuid.uuid4().hex
    signing = f"(request-target): {method.lower()} {path}\ndate: {date_str}\nnonce: {nonce}"
    sig = base64.b64encode(hmac.new(secret.encode(), signing.encode(), hashlib.sha256).digest()).decode()
    sig = sig.replace("+", "%2B").replace("/", "%2F").replace("=", "%3D")
    return {
        "x-api-key": key,
        "Date": date_str,
        "version": VERSION,
        "X-Signature": (
            f'Signature keyId="{key}",algorithm="hmac-sha256",headers="(request-target) date",'
            f'signature="{sig}",nonce="{nonce}"'
        ),
    }


class DnseError(RuntimeError):
    """DNSE answered, but not with what the endpoint documents."""


class DnseClient:
    def __init__(
        self,
        key: str,
        secret: str,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        max_rps: float = 1.0,
    ) -> None:
        self._key, self._secret = key, secret
        self._http = httpx.AsyncClient(base_url=BASE, transport=transport, timeout=30)
        self._limiter = AsyncLimiter(max_rps, 1)

    @classmethod
    def from_env(cls) -> DnseClient:
        key, secret = os.environ.get("DNSE_API_KEY"), os.environ.get("DNSE_API_SECRET")
        if not key or not secret:
            raise RuntimeError("DNSE_API_KEY / DNSE_API_SECRET are not set (infra/.env)")
        return cls(key, secret)

    @classmethod
    def credentials_present(cls) -> bool:
        return bool(os.environ.get("DNSE_API_KEY")) and bool(os.environ.get("DNSE_API_SECRET"))

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self._http.aclose()

    async def _get(self, path: str, **params: Any) -> Any:
        async with self._limiter:
            r = await self._http.get(
                path, params=params or None, headers=sign_headers(self._key, self._secret, "GET", path)
            )
        r.raise_for_status()
        return r.json()

    async def working_dates(self, today: date | None = None) -> list[date]:
        data = await self._get("/market/working-dates")
        dates = [date.fromisoformat(d) for d in (data or {}).get("workingDates") or []]
        if not dates or max(dates) <= (today or date.today()):
            raise DnseError(f"/market/working-dates: no future workingDates in {str(data)[:200]}")
        return dates
