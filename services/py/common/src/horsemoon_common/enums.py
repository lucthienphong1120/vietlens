"""Canonical label enums (docs/10-analytics-methodology.md §1).

Mirrors packages/contracts/canonical/labels.schema.json and the Go package
services/gateway/internal/domain. Code compares keys; only the UI shows `label`.
Stdlib only, so analytics math can import it without pydantic.
"""

from __future__ import annotations

from enum import StrEnum
from typing import Self


class LabeledEnum(StrEnum):
    """StrEnum whose value is the key, carrying a Vietnamese label, tone and rank."""

    label: str
    tone: str | None
    rank: int | None

    def __new__(cls, key: str, label: str, tone: str | None = None, rank: int | None = None) -> Self:
        obj = str.__new__(cls, key)
        obj._value_ = key
        obj.label = label
        obj.tone = tone
        obj.rank = rank
        return obj

    @classmethod
    def from_label(cls, label: str) -> Self:
        for member in cls:
            if member.label == label:
                return member
        raise ValueError(f"unknown {cls.__name__} label: {label!r}")


class SectorPhase(LabeledEnum):
    IMPROVING = ("improving", "Khởi sóng", "gold")
    LEADING = ("leading", "Sóng mạnh", "lime")
    WEAKENING = ("weakening", "Cuối sóng", "sky")
    LAGGING = ("lagging", "Ngoài sóng", "coral")


class Verdict(LabeledEnum):
    EARLY = ("early", "Mua sớm", "lime", 5)
    ENTRY = ("entry", "Chờ điểm mua", "mint", 4)
    PULLBACK = ("pullback", "Chờ nhịp chỉnh", "gold", 3)
    WATCH = ("watch", "Quan sát", "sky", 2)
    OUT = ("out", "Đứng ngoài", "coral", 1)


class Stage(LabeledEnum):
    BASE_EARLY = ("base_early", "Khởi sóng sớm", "gold")
    NEAR_PIVOT = ("near_pivot", "Sát điểm mua", "mint")
    BREAKOUT = ("breakout", "Vừa breakout", "lime")
    EXTENDED = ("extended", "Đã chạy xa", "sky")
    SIDEWAYS = ("sideways", "Đi ngang", "muted")
    WEAKENING = ("weakening", "Suy yếu", "coral")
    DOWNTREND = ("downtrend", "Xu hướng giảm", "coral")


class Regime(LabeledEnum):
    CONFIRMED_UPTREND = ("confirmed_uptrend", "Uptrend xác nhận")
    UPTREND_PRESSURE = ("uptrend_pressure", "Uptrend chịu áp lực")
    CORRECTION = ("correction", "Điều chỉnh")
    DOWNTREND = ("downtrend", "Downtrend")


class Analyst(LabeledEnum):
    """The six roles, in the order of the `scores` array."""

    TECH = ("tech", "Kỹ thuật")
    FUND = ("fund", "Cơ bản & Định giá")
    FLOW = ("flow", "Dòng tiền")
    MACRO = ("macro", "Vĩ mô & Ngành")
    NEWS = ("news", "Tin tức")
    RISK = ("risk", "Rủi ro")


class Flag(StrEnum):
    ILLIQUID = "illiquid"
    RESTRICTED = "restricted"
    FAILED_BREAKOUT = "failed_breakout"
    UNCONFIRMED_BREAKOUT = "unconfirmed_breakout"
    SHORT_HISTORY = "short_history"
    PARTIAL_ANALYSTS = "partial_analysts"


class Exchange(StrEnum):
    HOSE = "HOSE"
    HNX = "HNX"
    UPCOM = "UPCOM"


class Freshness(StrEnum):
    REALTIME = "realtime"
    DELAYED = "delayed"
    DELAYED15 = "delayed15"
    CLOSED = "closed"
    DOWN = "down"


class Tier(StrEnum):
    FREE = "free"
    PRO = "pro"
    MAX = "max"
    TEAM = "team"
