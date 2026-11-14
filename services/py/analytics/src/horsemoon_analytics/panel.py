"""Point-in-time panel for the factor library (docs/10 §15).

Raw `mkt` tables -> aligned (symbols x sessions) float grids, built only from data known at each date:
quarterly ratios become usable on the first session strictly after their availability date and are
forward-filled; delisted names stay in for the dates they traded. Pure numpy: `build` takes loaded
inputs, `load` holds all the SQL. Never reads scores_daily / indicators_daily.
"""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np

from .indicators import sma
from .pipeline import INDEX_CODE, Bars, Flows, SymbolInfo, eligible

FIELDS = ("open", "high", "low", "close", "volume", "value", "vwap", "fnet", "pe", "pb", "roe", "roa",
          "eps_yoy", "rev_yoy", "debt_equity")  # fmt: skip
RATIO_FIELDS = ("pe", "pb", "roe", "roa", "eps_yoy", "rev_yoy", "debt_equity")
LAG_DAYS = {1: 45, 2: 45, 3: 45, 4: 90}  # quarter end -> assumed availability when published_at is unusable
MIN_SESSION_BARS = 100  # a date is a session when at least this many stocks have a bar
MIN_VALUE20 = 5e9  # đồng, 20-bar mean traded value
MIN_CLOSE = 5000.0
_PERIOD = re.compile(r"(\d{4})Q([1-4])")


@dataclass(frozen=True)
class PitRatio:
    period: str
    published_at: date | None
    pe: float | None
    pb: float | None
    roe: float | None
    roa: float | None
    eps_yoy: float | None
    rev_yoy: float | None
    debt_equity: float | None


@dataclass(frozen=True)
class Panel:
    symbols: tuple
    dates: np.ndarray  # datetime64[D], the sessions
    fields: Mapping[str, np.ndarray]  # FIELDS -> (S, T) float64, NaN = missing
    universe: np.ndarray  # (S, T) bool
    bench: np.ndarray  # (T,) VNINDEX close, NaN where it has no bar
    bench_value: np.ndarray | None = None  # (T,) VNINDEX traded value, NaN where missing

    def field(self, name: str) -> np.ndarray:
        if name not in self.fields:
            raise ValueError(f"unknown field {name!r}; fields: {', '.join(FIELDS)}")
        return self.fields[name]


def _parse_period(period: str) -> tuple[int, int]:
    m = _PERIOD.fullmatch(period)
    if not m:
        raise ValueError(f"bad period {period!r}: expected YYYYQn")
    return int(m[1]), int(m[2])


def quarter_end(period: str) -> date:
    year, q = _parse_period(period)
    return date(year, 3 * q, 31 if q in (1, 4) else 30)


def available_on(period: str, published_at: date | None) -> date:
    """Last day the quarter's ratios are NOT yet usable; usable from the next session (rule A1)."""
    end = quarter_end(period)
    if published_at is not None and published_at >= end and published_at.year > 1970:
        return published_at
    return end + timedelta(days=LAG_DAYS[_parse_period(period)[1]])


def ratio_grid(rows: Sequence[PitRatio], dates: np.ndarray) -> dict[str, np.ndarray]:
    """Ratio fields on `dates`: the highest period available strictly before each date (rule A2)."""
    out = {f: np.full(len(dates), np.nan) for f in RATIO_FIELDS}
    if not rows:
        return out
    avail = [(np.datetime64(available_on(r.period, r.published_at), "D"), r) for r in rows]
    avail.sort(key=lambda x: x[0])
    best, top = [], 0  # per sorted row: index of the highest-period row seen so far
    for i, (_, r) in enumerate(avail):
        key = _parse_period(r.period)
        if i == 0 or key > _parse_period(avail[top][1].period):
            top = i
        best.append(top)
    pos = np.searchsorted(np.array([a for a, _ in avail], dtype="datetime64[D]"), dates, side="left") - 1
    ok = pos >= 0
    pick = np.array(best)[np.where(ok, pos, 0)]
    for f in RATIO_FIELDS:
        vals = np.array([np.nan if getattr(r, f) is None else getattr(r, f) for _, r in avail], dtype=float)
        out[f] = np.where(ok, vals[pick], np.nan)
    return out


def sessions(stock_bars: Mapping[str, Bars], min_bars: int = MIN_SESSION_BARS) -> np.ndarray:
    """Dates on which at least `min_bars` stocks have a bar (the VNINDEX is not the calendar)."""
    if not stock_bars:
        return np.array([], dtype="datetime64[D]")
    days, counts = np.unique(np.concatenate([b.d for b in stock_bars.values()]), return_counts=True)
    return days[counts >= min_bars].astype("datetime64[D]")


def build(
    calendar: np.ndarray,
    stocks: Sequence[str],
    bars: Mapping[str, Bars],
    flows: Mapping[str, Flows],
    ratios: Mapping[str, Sequence[PitRatio]],
) -> Panel:
    calendar = np.asarray(calendar, dtype="datetime64[D]")
    shape = (len(stocks), len(calendar))
    grids = {f: np.full(shape, np.nan) for f in FIELDS}
    universe = np.zeros(shape, dtype=bool)

    def slots(d: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """(grid column, bar index) of each bar that falls on a session."""
        j = np.minimum(np.searchsorted(calendar, d), max(len(calendar) - 1, 0))
        keep = (calendar[j] == d) if len(calendar) else np.zeros(len(d), dtype=bool)
        return j[keep], np.flatnonzero(keep)

    for i, sym in enumerate(stocks):
        b = bars.get(sym)
        if b is not None and len(b.d):
            col, k = slots(b.d)
            value = np.where(np.isnan(b.value), b.c * b.v, b.value)
            value20 = sma(value, 20)  # over the symbol's own bars, as indicators.value20
            for name, x in (("open", b.o), ("high", b.h), ("low", b.l), ("close", b.c), ("volume", b.v),
                            ("value", value), ("vwap", (b.h + b.l + b.c) / 3)):  # fmt: skip
                grids[name][i, col] = x[k]
            with np.errstate(invalid="ignore"):
                universe[i, col] = (b.v[k] > 0) & (value20[k] >= MIN_VALUE20) & (b.c[k] >= MIN_CLOSE)
        f = flows.get(sym)
        if f is not None and len(f.d):
            col, k = slots(f.d)
            grids["fnet"][i, col] = f.foreign[k]
        for name, x in ratio_grid(ratios.get(sym, ()), calendar).items():
            grids[name][i] = x

    bench = np.full(len(calendar), np.nan)
    bench_value = np.full(len(calendar), np.nan)
    if INDEX_CODE in bars and len(bars[INDEX_CODE].d):
        col, k = slots(bars[INDEX_CODE].d)
        bench[col] = bars[INDEX_CODE].c[k]
        bench_value[col] = bars[INDEX_CODE].value[k]
    return Panel(tuple(stocks), calendar, grids, universe, bench, bench_value)


def load(conn, *, start: date, end: date) -> Panel:
    """All SQL (read-only SELECTs). Callers add their own warm-up before `start` (value20 needs 20 bars)."""
    from .db import _arr, _dates

    conn.execute("SET max_parallel_workers_per_gather = 0")  # the dev container's /dev/shm is too small
    stocks = sorted(
        r[0]
        for r in conn.execute("SELECT symbol, name FROM mkt.symbols ORDER BY symbol")  # no status filter
        if eligible(SymbolInfo(r[0], r[1], "", None, None, None, None, "", None, None))
    )
    bars = {
        r[0]: Bars(_dates(r[1]), *(_arr(x) for x in r[2:]))
        for r in conn.execute(
            "SELECT symbol, array_agg(d ORDER BY d), array_agg(o ORDER BY d), array_agg(h ORDER BY d),"
            " array_agg(l ORDER BY d), array_agg(c ORDER BY d), array_agg(v ORDER BY d),"
            " array_agg(value ORDER BY d) FROM mkt.ohlcv_daily WHERE d BETWEEN %s AND %s"
            " AND symbol = ANY(%s) GROUP BY symbol",
            (start, end, [*stocks, INDEX_CODE]),
        )
    }
    flows = {
        r[0]: Flows(_dates(r[1]), _arr(r[2]), _arr(r[3]))
        for r in conn.execute(
            "SELECT symbol, array_agg(d ORDER BY d), array_agg(foreign_net_val ORDER BY d),"
            " array_agg(prop_net_val ORDER BY d) FROM mkt.flows_daily WHERE d BETWEEN %s AND %s"
            " AND symbol = ANY(%s) GROUP BY symbol",
            (start, end, stocks),
        )
    }
    ratios: dict[str, list[PitRatio]] = {}
    for r in conn.execute(  # every quarter up to `end`: a ratio published long before `start` still applies
        "SELECT symbol, period, published_at, pe, pb, roe, roa, eps_yoy, rev_yoy, debt_equity"
        " FROM mkt.ratios_quarterly WHERE symbol = ANY(%s) ORDER BY symbol, period",
        (stocks,),
    ):
        ratios.setdefault(r[0], []).append(
            PitRatio(r[1], r[2], *(None if x is None else float(x) for x in r[3:]))
        )
    stock_bars = {s: bars[s] for s in stocks if s in bars}
    cal = sessions(stock_bars)
    cal = cal[(cal >= np.datetime64(start, "D")) & (cal <= np.datetime64(end, "D"))]
    return build(cal, stocks, bars, flows, ratios)
