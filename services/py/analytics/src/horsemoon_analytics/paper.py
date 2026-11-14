"""Paper book: the frozen fold's picks scored and traded exactly as the walk-forward scores its test window,
extended forward; plus the feedback rule flagging members whose recent realized RankIC turned negative.

DB-free. No second simulator: scoring is `factor_ensemble.scores`, trading is `pf_sim.simulate`.
"""

import datetime as dt
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from types import SimpleNamespace

import numpy as np

from . import pf_sim
from .factor_ensemble import scores, suitability
from .pf_params import PARAMS, Params
from .pf_walkforward import Config, Context, _bench, _sim_input

FEEDBACK_SESSIONS = 60  # PROVISIONAL


def ensemble_score(
    panel, factors, series, picks: Sequence[tuple[str, int]], horizon: int, lo: int, hi: int,
    p: Params = PARAMS,
) -> tuple[np.ndarray, list[str]]:  # fmt: skip
    """(S, T) ensemble score of the frozen `picks` for sessions lo..hi (NaN elsewhere) and the skipped names.

    A pick missing from `factors` is left out and named."""
    skipped = [n for n, _ in picks if n not in factors]
    sel = SimpleNamespace(
        horizon=horizon, picks=tuple(SimpleNamespace(name=n, direction=d) for n, d in picks if n in factors)
    )
    win = p.suitability_sessions
    full = scores(panel, sel, series, factors, (win,), p)[win][0]
    out = np.full(full.shape, np.nan)
    out[:, lo : hi + 1] = full[:, lo : hi + 1]
    return out, skipped


@dataclass(frozen=True)
class Book:
    dates: np.ndarray
    nav: np.ndarray
    ew_nav: np.ndarray
    bench_nav: np.ndarray
    violations: list[str]
    rows: list[dict]


def run_book(
    ctx: Context, score: np.ndarray, lo: int, hi: int, choice: Config | None, use_regime: bool,
    p: Params = PARAMS,
) -> Book:  # fmt: skip
    """Replay sessions lo..hi: the chosen config on `score`, or the equal-weight book if `choice` is None."""
    inp = _sim_input(ctx, score, lo, hi)
    flat = _sim_input(ctx, np.full(ctx.panel.universe.shape, np.nan), lo, hi)
    ew = pf_sim.ew_benchmark(flat, ctx.panel.universe, p.ew_rebalance, use_regime=use_regime, p=p)
    if choice is None:
        res, inp = ew, flat
    else:
        res = pf_sim.simulate(inp, choice.construction, choice.rebalance_every, use_regime=use_regime, p=p)
    violations = pf_sim.check_invariants(res, inp, p)
    if choice is not None:
        violations += pf_sim.check_invariants(ew, flat, p)
    bench_nav = _bench(ctx, lo, hi, p)[0]

    fills: dict[int, list] = {}
    for f in res.fills:
        fills.setdefault(f.pos, []).append(f)
    held: dict[str, int] = {}
    rows = []
    for k, d in enumerate(res.dates):
        orders = []
        for f in fills.get(lo + k, []):
            orders.append({"symbol": f.symbol, "side": f.side, "shares": f.shares, "price": f.price})
            held[f.symbol] = held.get(f.symbol, 0) + (f.shares if f.side == "buy" else -f.shares)
            if not held[f.symbol]:
                del held[f.symbol]
        last = k == len(res.dates) - 1
        rows.append({
            "d": d.astype("datetime64[D]").item(), "nav": float(res.nav[k]), "ew_nav": float(ew.nav[k]),
            "bench_nav": float(bench_nav[k]), "cash": float(res.cash[k]), "gross": float(res.gross[k]),
            "n_names": int(res.n_names[k]), "holdings": dict(held), "orders": orders,
            "targets": dict(res.final_targets) if last and res.final_targets else None,
        })  # fmt: skip
    return Book(res.dates, res.nav, ew.nav, bench_nav, violations, rows)


def feedback(
    series: Mapping, members_today: Sequence[tuple[str, int, int]], dates: np.ndarray, pos: int,
    last_validated: Mapping[str, dt.date | None], n: int = FEEDBACK_SESSIONS,
) -> list[dict]:  # fmt: skip
    """Per member: realized = lagged suitability over `n` sessions x direction; flagged when negative and the
    factor was not validated within the last `n` sessions."""
    cutoff = dates[max(pos - n, 0)].astype("datetime64[D]").item()
    out = []
    for name, h, direction in members_today:
        realized = float(suitability(series[name].rank_ic[h], h, n)[pos]) * direction
        validated = last_validated.get(name)
        flagged = bool(realized < 0 and (validated is None or validated < cutoff))
        out.append({
            "factor": name, "horizon": h, "direction": direction, "realized": realized, "flagged": flagged,
        })  # fmt: skip
    return out
