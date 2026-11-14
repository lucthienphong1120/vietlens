"""Cost-aware long-only portfolio simulator and its metrics (plan A9-A11).

Pure numpy and dataclasses, no DB. A decision at the close of t sizes targets on t's forward-filled close and
executes at the close of t+1. Fills are whole lots with a sell lock; costs and limits follow docs/10 §11.
"""

import math
from collections.abc import Sequence
from dataclasses import dataclass, replace

import numpy as np

from .breadth import PRICE_BAND
from .pf_construct import EQUAL_WEIGHT, Construction, target_weights, validate
from .pf_params import PARAMS, Params

BLOCK_REASONS = ("buy_no_bar", "buy_ceiling", "buy_cash", "sell_no_bar", "sell_floor", "sell_locked")
_NAN = float("nan")
_NAN_ACTIVE = dict.fromkeys(("information_ratio", "tracking_error", "excess_return"), _NAN)


def adv(value: np.ndarray, p: Params = PARAMS) -> np.ndarray:
    """Mean of finite values over the last `adv_sessions` positions (t included); NaN under `adv_min_obs`."""
    value = np.asarray(value, dtype=float)
    total = np.zeros(value.shape)
    count = np.zeros(value.shape)
    finite = np.isfinite(value)
    filled = np.where(finite, value, 0.0)
    for k in range(min(p.adv_sessions, value.shape[1])):
        total[:, k:] += filled[:, : value.shape[1] - k]
        count[:, k:] += finite[:, : value.shape[1] - k]
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(count >= p.adv_min_obs, total / count, np.nan)


def _tick(price: np.ndarray, hose: np.ndarray) -> np.ndarray:
    """Vectorised `_math.tick_size`: HOSE 10/50/100 by price, every other exchange 100."""
    hose_tick = np.where(price < 10_000, 10.0, np.where(price < 50_000, 50.0, 100.0))
    return np.where(hose, hose_tick, 100.0)


def limit_flags(
    close: np.ndarray, exchange: Sequence[str], p: Params = PARAMS
) -> tuple[np.ndarray, np.ndarray]:
    """(at_ceiling, at_floor) bool (S, T): close within `limit_tol` of the inferred limit."""
    close = np.asarray(close, dtype=float)
    bad = sorted({e for e in exchange if e not in PRICE_BAND})
    if bad:
        raise ValueError(f"no price band for exchange {bad}")
    s, t = close.shape
    band = np.array([PRICE_BAND[e] for e in exchange])[:, None]
    hose = np.array([e == "HOSE" for e in exchange])[:, None]
    last = np.maximum.accumulate(np.where(np.isfinite(close), np.arange(t), 0), axis=1)
    ff = np.take_along_axis(close, last, axis=1)
    prev = np.full(close.shape, np.nan)
    prev[:, 1:] = ff[:, :-1]  # last finite close strictly before t
    with np.errstate(invalid="ignore"):
        up = prev * (1 + band)
        down = prev * (1 - band)
        ceil = np.floor(np.round(up / _tick(up, hose), 9)) * _tick(up, hose)
        floor = np.ceil(np.round(down / _tick(down, hose), 9)) * _tick(down, hose)
        known = np.isfinite(close) & np.isfinite(prev)
        tol = p.limit_tol * prev
        return known & (close >= ceil - tol), known & (close <= floor + tol)


@dataclass(frozen=True)
class SimInput:
    dates: np.ndarray
    symbols: tuple[str, ...]
    close: np.ndarray
    close_ff: np.ndarray
    volume: np.ndarray
    adv: np.ndarray
    ceiling: np.ndarray  # bool (S, T): close at the inferred ceiling
    floor: np.ndarray  # bool (S, T): close at the inferred floor
    score: np.ndarray
    exposure: np.ndarray  # (T,) percent, NaN = unknown
    start: int  # positions, inclusive; start = first decision
    end: int


@dataclass(frozen=True)
class Fill:
    pos: int
    symbol: str
    side: str
    shares: int
    price: float  # raw close
    cost: float  # total friction in dong (fees + tax + slippage)


@dataclass(frozen=True)
class Period:
    start: int  # execution session -> next execution session; indices into the result arrays
    end: int
    holdings: dict[str, int]


@dataclass(frozen=True)
class SimResult:
    dates: np.ndarray
    nav: np.ndarray
    cash: np.ndarray
    gross: np.ndarray
    n_names: np.ndarray
    traded: np.ndarray  # per session one-side traded value (buys + sells) / 2
    costs: np.ndarray
    fills: tuple[Fill, ...]
    periods: tuple[Period, ...]
    blocked: dict[str, int]
    stuck: int
    final_targets: dict[str, int] | None = None  # decision at the close of `end`, if it is one


def _validate(inp: SimInput, c: Construction, rebalance_every: int, gross_cap: float) -> None:
    validate(c)
    if rebalance_every < 1:
        raise ValueError("rebalance_every must be at least 1")
    if not 0 < gross_cap <= 1:
        raise ValueError("max_gross must be in (0, 1]")
    s, t = inp.close.shape
    grids = (inp.close_ff, inp.volume, inp.adv, inp.ceiling, inp.floor, inp.score)
    if any(g.shape != (s, t) for g in grids) or len(inp.symbols) != s:
        raise ValueError("SimInput grids must all have shape (symbols, dates)")
    if len(inp.dates) != t or inp.exposure.shape != (t,):
        raise ValueError("dates and exposure must have one entry per session")
    if not 0 <= inp.start <= inp.end < t:
        raise ValueError("need 0 <= start <= end < number of sessions")


def simulate(
    inp: SimInput,
    construction: Construction | int,
    rebalance_every: int,
    *,
    use_regime: bool = True,
    max_gross: float | None = None,
    max_weight: float | None = None,
    p: Params = PARAMS,
) -> SimResult:
    """An int `construction` means topk with that k. Default cap: 1/k for topk, else broad_max_weight."""
    c = Construction("topk", k=construction) if isinstance(construction, int) else construction
    gross_cap = p.max_gross if max_gross is None else max_gross
    _validate(inp, c, rebalance_every, gross_cap)
    weight_cap = (
        max_weight if max_weight is not None else 1.0 / c.k if c.method == "topk" else p.broad_max_weight
    )
    start, end = inp.start, inp.end
    n_sym = len(inp.symbols)
    length = end - start + 1
    close, ff = inp.close, inp.close_ff
    bar = np.isfinite(close) & (inp.volume > 0)
    buy_rate = p.buy_fee + p.slippage
    sell_rate = p.sell_fee + p.sell_tax + p.slippage
    next_decision = start  # an empty book with nothing to rank keeps the decision pending (retried)

    nav, cash_a, gross, n_names = (np.zeros(length) for _ in range(4))
    traded, costs = np.zeros(length), np.zeros(length)
    shares = np.zeros(n_sym, dtype=np.int64)
    lots: dict[int, list[list[int]]] = {}  # name -> [[buy pos, shares]] oldest first
    cash = float(p.nav0)
    pending: dict[int, int] = {}  # name -> shares still to sell
    plan: tuple[dict[int, int], list[int], dict[int, float], float] | None = None
    fills: list[Fill] = []
    exec_at: list[int] = []
    snapshots: list[dict[str, int]] = []
    blocked = dict.fromkeys(BLOCK_REASONS, 0)
    final_targets: dict[str, int] | None = None

    for pos in range(start, end + 1):
        j = pos - start
        buys: list[int] = []
        targets: dict[int, int] = {}
        caps: dict[int, float] = {}
        beta = 0.0
        if plan is not None:  # execution session of the decision taken at pos - 1
            targets, buys, caps, beta = plan
            plan = None
            pending = {
                int(i): int(shares[i]) - targets.get(int(i), 0)
                for i in np.flatnonzero(shares)
                if shares[i] > targets.get(int(i), 0)
            }
            exec_at.append(j)
        bought = sold = fee = 0.0

        for i in sorted(pending):  # sells run first and are retried every session until replaced
            if not bar[i, pos]:
                blocked["sell_no_bar"] += 1
                continue
            if inp.floor[i, pos]:
                blocked["sell_floor"] += 1
                continue
            free = sum(n for lot_pos, n in lots[i] if lot_pos <= pos - p.sell_lock)
            qty = min(pending[i], free)
            if qty < pending[i]:
                blocked["sell_locked"] += 1
            if qty <= 0:
                continue
            price = float(close[i, pos])
            value = qty * price
            cost = value * sell_rate
            cash += value - cost
            sold += value
            fee += cost
            shares[i] -= qty
            left = qty
            while left:  # FIFO
                lot = lots[i][0]
                take = min(left, lot[1])
                lot[1] -= take
                left -= take
                if lot[1] == 0:
                    lots[i].pop(0)
            pending[i] -= qty
            if pending[i] == 0:
                del pending[i]
            fills.append(Fill(pos, inp.symbols[i], "sell", qty, price, cost))

        if buys:
            held = np.flatnonzero(shares)
            hold = float(shares[held] @ ff[held, pos])
            for i in buys:
                want = targets[i] - int(shares[i])
                if want <= 0:
                    continue
                qty = int(min(want, caps[i]))
                if qty <= 0:
                    continue
                if not bar[i, pos]:
                    blocked["buy_no_bar"] += 1
                    continue
                if inp.ceiling[i, pos]:
                    blocked["buy_ceiling"] += 1
                    continue
                price = float(close[i, pos])
                room = beta * (cash + hold) - hold
                affordable = min(cash / (price * (1 + buy_rate)), room / price)
                qty = int(min(qty, math.floor(max(affordable, 0.0) / p.lot) * p.lot))
                if qty <= 0:
                    blocked["buy_cash"] += 1
                    continue
                value = qty * price
                cost = value * buy_rate
                cash -= value + cost
                hold += value
                bought += value
                fee += cost
                shares[i] += qty
                lots.setdefault(i, []).append([pos, qty])
                fills.append(Fill(pos, inp.symbols[i], "buy", qty, price, cost))

        held = np.flatnonzero(shares)
        value_held = float(shares[held] @ ff[held, pos])
        cash_a[j] = cash
        nav[j] = cash + value_held
        gross[j] = value_held / nav[j]
        n_names[j] = held.size
        traded[j] = (bought + sold) / 2
        costs[j] = fee
        if exec_at and exec_at[-1] == j:
            snapshots.append({inp.symbols[i]: int(shares[i]) for i in held})

        if pos == next_decision:
            made = _plan(inp, pos, float(nav[j]), c, weight_cap, gross_cap, use_regime, shares > 0, p)
            if pos < end:
                plan = made
                retry = plan is None and not shares.any()
                next_decision = pos + (1 if retry else rebalance_every)
            elif made is not None:
                final_targets = {inp.symbols[i]: n for i, n in made[0].items()}

    ends = [*exec_at[1:], length - 1] if exec_at else []  # no decision ever executed: no period
    periods = tuple(Period(a, b, h) for a, b, h in zip(exec_at, ends, snapshots, strict=True))
    stuck = int(sum(1 for i in np.flatnonzero(shares) if not bar[i, end]))
    return SimResult(
        dates=inp.dates[start : end + 1], nav=nav, cash=cash_a, gross=gross, n_names=n_names,
        traded=traded, costs=costs, fills=tuple(fills), periods=periods,
        blocked={k: v for k, v in blocked.items() if v}, stuck=stuck, final_targets=final_targets,
    )  # fmt: skip


def _plan(
    inp: SimInput,
    pos: int,
    nav: float,
    c: Construction,
    weight_cap: float,
    gross_cap: float,
    use_regime: bool,
    held: np.ndarray,
    p: Params,
) -> tuple[dict[int, int], list[int], dict[int, float], float] | None:
    """Decision at the close of `pos`: (target shares, buy order, buy caps, beta); None = nothing eligible."""
    score, a, price = inp.score[:, pos], inp.adv[:, pos], inp.close_ff[:, pos]
    eligible = np.isfinite(score) & np.isfinite(a) & np.isfinite(price) & (price > 0)
    if not eligible.any():
        return None
    exposure = inp.exposure[pos]
    beta = gross_cap
    if use_regime:
        beta = 0.0 if math.isnan(exposure) else min(gross_cap, max(exposure, 0.0) / 100)
    w = target_weights(score, eligible, held, c, beta, weight_cap)
    book = np.flatnonzero(w > 0)
    order = [int(i) for i in book[np.argsort(-score[book], kind="stable")]]
    targets = {i: int(math.floor(w[i] * nav / price[i] / p.lot) * p.lot) for i in order}
    caps = {i: float(np.floor(p.max_adv * a[i] / price[i] / p.lot) * p.lot) for i in order}
    return targets, order, caps, beta


def ew_benchmark(
    inp: SimInput, universe: np.ndarray, rebalance_every: int, *, use_regime: bool = False, p: Params = PARAMS
) -> SimResult:
    """Equal weight over every eligible universe name (EQUAL_WEIGHT), same frictions; regime on request."""
    flat = replace(inp, score=np.where(universe, 0.0, np.nan))
    return simulate(
        flat, EQUAL_WEIGHT, rebalance_every, use_regime=use_regime, max_gross=1.0, max_weight=1.0, p=p
    )


def check_invariants(res: SimResult, inp: SimInput, p: Params = PARAMS) -> list[str]:
    """Rebuild shares and cash from the fills and return every rule the result breaks (empty = clean)."""
    bad: list[str] = []
    ix = {s: i for i, s in enumerate(inp.symbols)}
    length = len(res.dates)
    if not np.array_equal(res.dates, inp.dates[inp.start : inp.end + 1]):
        bad.append("dates differ from the input window")
    shares = np.zeros((len(inp.symbols), length))
    cash = np.full(length, float(p.nav0))
    for f in res.fills:
        j = f.pos - inp.start
        sign = 1 if f.side == "buy" else -1
        shares[ix[f.symbol], j:] += sign * f.shares
        cash[j:] -= sign * f.shares * f.price + f.cost
    if np.any(shares < 0):
        bad.append("negative shares (sold more than held)")
    if np.any(shares % p.lot != 0):
        bad.append("shares are not whole lots")
    if not np.allclose(cash, res.cash, rtol=1e-12, atol=1e-3):
        bad.append("cash differs from the fills")
    if np.any(res.cash < -1e-6 * p.nav0):
        bad.append("negative cash")
    ff = inp.close_ff[:, inp.start : inp.end + 1]
    held = np.where(shares > 0, shares * ff, 0.0).sum(axis=0)
    if not np.allclose(res.nav, res.cash + held, rtol=1e-9, atol=1e-3):
        bad.append("nav != cash + shares * close_ff")
    by_symbol: dict[str, list[Fill]] = {}
    for f in res.fills:
        by_symbol.setdefault(f.symbol, []).append(f)
        i = ix[f.symbol]
        if not (np.isfinite(inp.close[i, f.pos]) and inp.volume[i, f.pos] > 0):
            bad.append(f"fill without a bar: {f.symbol} at {f.pos}")
        elif f.side == "buy" and inp.ceiling[i, f.pos]:
            bad.append(f"buy at a ceiling: {f.symbol} at {f.pos}")
    for sym, fs in by_symbol.items():
        for f in fs:
            if f.side != "sell":
                continue
            sold = sum(g.shares for g in fs if g.side == "sell" and g.pos <= f.pos)
            free = sum(g.shares for g in fs if g.side == "buy" and g.pos <= f.pos - p.sell_lock)
            if sold > free:
                bad.append(f"sale inside the sell lock: {sym} at {f.pos}")
    cap = p.max_gross * (1 + 1e-9 if p.max_gross == 1.0 else 1.003)  # buy budget ignores fees below 1.0
    for j in sorted({f.pos - inp.start for f in res.fills if f.side == "buy"}):
        if held[j] > cap * res.nav[j]:
            bad.append(f"gross {held[j] / res.nav[j]:.4f} above the cap after a buy at {j + inp.start}")
    return bad


def nav_metrics(nav: np.ndarray, p: Params = PARAMS) -> dict:
    nav = np.asarray(nav, dtype=float)
    if len(nav) < 2:
        nan = dict.fromkeys(("total_return", "annual_return", "volatility", "sharpe", "max_drawdown"), _NAN)
        return {"sessions": 0, **nan}
    with np.errstate(divide="ignore", invalid="ignore", over="ignore"):
        rets = nav[1:] / nav[:-1] - 1
        n = len(rets)
        ratio = nav[-1] / nav[0]
        annual = float(np.power(ratio, p.trading_days / n)) - 1 if n >= p.min_annual_sessions else _NAN
        std = float(np.std(rets, ddof=1)) if n >= 2 else _NAN
        rf_d = (1 + p.rf) ** (1 / p.trading_days) - 1
        sharpe = float(np.mean(rets - rf_d)) / std * math.sqrt(p.trading_days) if std > 1e-12 else _NAN
        return {
            "sessions": n,
            "total_return": float(ratio - 1),
            "annual_return": annual,
            "volatility": std * math.sqrt(p.trading_days) if n >= 2 else _NAN,
            "sharpe": sharpe,
            "max_drawdown": float(np.min(nav / np.maximum.accumulate(nav) - 1)),
        }


def active_metrics(nav: np.ndarray, ew_nav: np.ndarray, p: Params = PARAMS) -> dict:
    """Information ratio, tracking error and annual excess return of `nav` against the equal-weight path."""
    nav, ew_nav = np.asarray(nav, dtype=float), np.asarray(ew_nav, dtype=float)
    if nav.shape != ew_nav.shape:
        raise ValueError("nav and ew_nav must have the same length")
    keys = ("information_ratio", "tracking_error", "excess_return")
    if (
        len(nav) < 3
        or not (np.all(np.isfinite(nav)) and np.all(np.isfinite(ew_nav)))
        or nav.min() <= 0
        or ew_nav.min() <= 0
    ):
        return dict.fromkeys(keys, _NAN)
    a = nav[1:] / nav[:-1] - ew_nav[1:] / ew_nav[:-1]
    mean, std = float(np.mean(a)), float(np.std(a, ddof=1))
    root = math.sqrt(p.trading_days)
    return {
        "information_ratio": mean / std * root if std > 1e-12 else _NAN,
        "tracking_error": std * root,
        "excess_return": mean * p.trading_days,
    }


def metrics(
    res: SimResult, bench_nav: np.ndarray | None = None, p: Params = PARAMS, ew_nav: np.ndarray | None = None
) -> dict:
    """`nav_metrics` plus turnover, cost drag, average names / gross, the hit rate vs `bench_nav`, and the
    active metrics vs `ew_nav` (NaN without it)."""
    out = nav_metrics(res.nav, p)
    n = out["sessions"]
    prev = res.nav[:-1]
    ok = n > 0 and bool(np.all(prev > 0))
    with np.errstate(divide="ignore", invalid="ignore"):
        out["turnover"] = float(np.sum(res.traded[1:] / prev)) * p.trading_days / n if ok else _NAN
        out["cost_drag"] = float(np.sum(res.costs[1:] / prev)) * p.trading_days / n if ok else _NAN
    out["avg_names"] = float(np.mean(res.n_names))
    out["avg_gross"] = float(np.mean(res.gross))
    hits: list[bool] = []
    if bench_nav is not None:
        for pe in res.periods:
            b0, b1 = bench_nav[pe.start], bench_nav[pe.end]
            if np.isfinite(b0) and np.isfinite(b1) and b0 > 0 and res.nav[pe.start] > 0:
                hits.append(bool(res.nav[pe.end] / res.nav[pe.start] > b1 / b0))
    out["hit_rate"] = sum(hits) / len(hits) if hits else _NAN
    out.update(_NAN_ACTIVE if ew_nav is None else active_metrics(res.nav, ew_nav, p))
    return out
