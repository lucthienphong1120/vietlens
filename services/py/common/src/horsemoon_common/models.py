"""Canonical pydantic v2 models mirroring packages/contracts/canonical/*.schema.json.

Hand-written until `task gen` (datamodel-code-generator) replaces this file.
Python attributes are snake_case; JSON is camelCase like the contracts.
Canonical market types use đồng (int); UI view types use display units.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from .enums import Exchange, Freshness, Regime, SectorPhase, Tier


class Model(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")


class Meta(Model):
    freshness: Freshness
    as_of: datetime
    source: str
    missing: list[str] = Field(default_factory=list)


class Locked(Model):
    locked: Literal[True] = True
    upgrade: Tier | None = None


class Symbol(Model):
    symbol: str = Field(pattern=r"^[A-Z0-9]{3,10}$")
    name: str
    exchange: Exchange
    icb_l1: str | None = None
    icb_l2: str | None = None
    icb_l3: str | None = None
    is_vn30: bool = False
    status: Literal["listed", "suspended", "delisted"] = "listed"


class Level(Model):
    price: int = Field(ge=0)
    volume: int = Field(ge=0)


class Quote(Model):
    symbol: str
    exchange: Exchange
    ts: datetime
    last: int = Field(ge=0)
    ref: int = Field(ge=0)
    ceil: int = Field(ge=0)
    floor: int = Field(ge=0)
    volume: int = Field(ge=0)
    bids: list[Level] = Field(default_factory=list)
    asks: list[Level] = Field(default_factory=list)
    foreign_buy: int = 0
    foreign_sell: int = 0


class OhlcvBar(Model):
    symbol: str
    t: date | datetime
    o: int
    h: int
    l: int  # noqa: E741 - contract field name
    c: int
    v: int = Field(ge=0)
    value: int | None = None
    adj_factor: float = 1.0


class BarsColumnar(Model):
    symbol: str
    tf: Literal["1D", "1m"]
    t: list[str]
    o: list[float]
    h: list[float]
    l: list[float]  # noqa: E741
    c: list[float]
    v: list[int]


class SectorWave(Model):
    name: str
    phase: str  # SectorPhase label
    relative_strength: float
    momentum: float
    score: int = Field(ge=0, le=100)
    code: str | None = None
    phase_key: SectorPhase | None = None


class NewsItem(Model):
    slug: str
    title: str
    summary: str
    sentiment: Literal["Tích cực", "Trung tính", "Tiêu cực"]
    category: str
    impact: Literal["Tác động cao", "Tác động trung bình", "Tác động thấp"]
    time: str
    source: str
    symbols: list[str]
    paragraphs: list[str]
    url: str | None = None
    published_at: datetime | None = None


class MarketRegime(Model):
    state: Regime
    label: str
    exposure_pct: int = Field(ge=0, le=100)
    distribution_days: int = Field(ge=0)
    breadth: float = Field(ge=0, le=1)
    rationale: list[str] = Field(default_factory=list)


class StockRow(Model):
    symbol: str
    name: str
    exchange: Exchange
    sector: str
    phase: str
    price: float
    change: float
    scores: list[int] = Field(min_length=6, max_length=6)
    stage: str
    convergence: int
    verdict: str
    vn30: bool
    early_score: int
    pivot: float | None
    relative_volume: float | None
    rs: list[float] = Field(min_length=2, max_length=2)
    volume: str


class PlanItem(Model):
    label: str
    value: str


class AnalystView(Model):
    title: str
    role: str
    score: int
    summary: str
    points: list[str] | None = None
    locked: bool = False


class Lead(Model):
    title: str
    points: list[str]
    conflict: str = ""


class StockView(StockRow):
    lead: Lead
    plan: list[PlanItem] | Locked | None
    guidance: str
    analysts: list[AnalystView]
    details: list[dict]
