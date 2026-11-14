"""Job registry: every batch job declares its schedule and sources once."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import datetime

from .schedule import Schedule


@dataclass(slots=True)
class JobContext:
    job: str
    started_at: datetime
    dry_run: bool = False
    symbols: tuple[str, ...] = ()
    full: bool = False  # ignore incremental state (refetch history)


@dataclass(slots=True)
class JobResult:
    rows: int = 0
    notes: list[str] = field(default_factory=list)
    failed: bool = False


Handler = Callable[[JobContext], Awaitable[JobResult]]


@dataclass(frozen=True, slots=True)
class Job:
    name: str
    schedule: Schedule
    sources: tuple[str, ...]
    handler: Handler
    description: str = ""


REGISTRY: dict[str, Job] = {}

# `hm-ingest run all|daily`: dependency order (symbols before bars, bars before the calendar).
GROUPS: dict[str, tuple[str, ...]] = {
    "all": (
        "symbols",
        "eod_bars",
        "trading_calendar",
        "flows_daily",
        "company",
        "financials",
        "corporate_actions",
        "news_crawl",
        "macro_scrape",
    ),
    "daily": (
        "eod_bars",
        "trading_calendar",
        "flows_daily",
        "corporate_actions",
        "financials",
        "news_crawl",
        "macro_scrape",
    ),
}


def job(
    name: str, schedule: Schedule, sources: tuple[str, ...], description: str = ""
) -> Callable[[Handler], Handler]:
    """Register an async handler as a scheduled job."""

    def register(fn: Handler) -> Handler:
        if name in REGISTRY:
            raise ValueError(f"duplicate job {name!r}")
        REGISTRY[name] = Job(name, schedule, sources, fn, description or (fn.__doc__ or "").strip())
        return fn

    return register


def load_jobs() -> dict[str, Job]:
    """Import job modules so their decorators run; returns the registry."""
    from .jobs import actions, calendar, company, eod, financials, flows, intraday, macro, news, symbols  # noqa: F401

    return REGISTRY
