"""Walk-forward folds, the config grid and the choice by train information ratio vs equal weight.

Folds are measured in sessions. Positions are inclusive indexes into the date axis. A fold is run once per
exposure variant (full, regime-scaled); the hold-out fold runs only when asked.
"""

import math
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass

import numpy as np

from . import pf_sim
from .factor_dsl import Node
from .factor_ensemble import scores
from .factor_eval import THRESHOLDS, Thresholds
from .factor_select import FactorSeries, Selection, select
from .pf_construct import METHODS, Construction
from .pf_market import MarketInfo, bench_filled
from .pf_params import PARAMS, Params
from .pf_sim import BLOCK_REASONS, Period, SimInput, SimResult, ew_benchmark, metrics, nav_metrics, simulate


@dataclass(frozen=True, order=True)
class Config:
    construction: Construction
    rebalance_every: int
    horizon: int

    def label(self) -> str:
        return f"{self.construction.label()} R={self.rebalance_every} h={self.horizon}"


VARIANTS = (False, True)  # use_regime; False (full exposure) is the primary
VARIANT_NAMES = {False: "full exposure", True: "regime-scaled exposure"}


@dataclass(frozen=True)
class Fold:
    index: int  # -1 = hold-out
    train: tuple[int, int]
    test: tuple[int, int]


def grid(p: Params = PARAMS) -> tuple[Config, ...]:
    """Every construction under every (h, R) schedule, in schedule x construction order."""
    cons = (
        *(Construction("topk", k=k, buffer=b) for k in p.grid_top_k for b in p.grid_buffer),
        *(Construction("exclude_bottom", q=q) for q in p.grid_exclude_q),
        *(Construction("tilt", f=f, lam=p.tilt_lambda) for f in p.grid_tilt_f),
    )
    return tuple(Config(c, r, h) for h, r in p.grid_schedule for c in cons)


def folds(dates: np.ndarray, first: int, p: Params = PARAMS) -> tuple[list[Fold], Fold]:
    """Tuned folds from position `first`, and the hold-out fold on the last `holdout_sessions`.

    The test starts on the session after the train end (embargo == purge). A last partial test
    window is kept when it has at least `min_test_sessions` sessions.
    """
    n = len(dates)
    need = p.train_sessions + p.min_test_sessions + p.holdout_sessions
    if n - first < need:
        raise ValueError(f"need {need} sessions, have {n - first}")
    start = n - p.holdout_sessions
    hold = Fold(-1, (start - p.train_sessions, start - 1), (start, n - 1))
    tuned: list[Fold] = []
    while True:
        lo = first + len(tuned) * p.step_sessions
        t0 = lo + p.train_sessions
        t1 = min(t0 + p.test_sessions - 1, start - 1)
        if t1 - t0 + 1 < p.min_test_sessions:
            break
        tuned.append(Fold(len(tuned), (lo, t0 - 1), (t0, t1)))
    return tuned, hold


def _best(train: Mapping[Config, dict], floor: float) -> tuple[Config, float] | None:
    """(config, IR) with the highest finite IR above `floor`; ties go to the larger R, then Config order."""
    ok = {c: m["information_ratio"] for c, m in train.items() if math.isfinite(m["information_ratio"])}
    ok = {c: ir for c, ir in ok.items() if ir > floor}
    if not ok:
        return None
    c = min(ok, key=lambda c: (-ok[c], -c.rebalance_every, c))
    return c, ok[c]


def choose(train: Mapping[Config, dict], p: Params = PARAMS) -> Config | None:
    """The config with the highest train IR strictly above `min_train_ir`; None if there is none."""
    best = _best(train, p.min_train_ir)
    return None if best is None else best[0]


@dataclass(frozen=True)
class Context:
    panel: object  # panel.Panel
    factors: Mapping[str, Node]
    series: Mapping[str, FactorSeries]
    info: MarketInfo
    exchange: tuple[str, ...]
    adv: np.ndarray
    ceiling: np.ndarray
    floor: np.ndarray
    close_ff: np.ndarray


@dataclass(frozen=True)
class FamilyResult:
    choice: Config | None  # None: no finite train IR in the family, the test is the equal-weight book
    train_ir: float
    test: SimResult
    test_metrics: dict


@dataclass(frozen=True)
class FoldResult:
    fold: Fold
    use_regime: bool
    selections: dict[int, Selection]
    train: dict[Config, dict]
    ew_train: dict
    choice: Config | None  # None: the equal-weight book is held
    reason: str  # "chosen: ..." | "equal weight: ..." | "not evaluable"
    test: SimResult
    ew_test: SimResult
    bench_nav: np.ndarray
    test_metrics: dict
    ew_metrics: dict
    bench_metrics: dict
    families: dict[str, "FamilyResult"]
    violations: tuple[str, ...] = ()  # simulator invariants broken by any simulation of the fold (train too)


@dataclass(frozen=True)
class WalkForward:
    folds: dict[bool, list[FoldResult]]  # keyed by use_regime
    holdout: dict[bool, FoldResult]  # empty when the hold-out was not run
    oos_bench: tuple[np.ndarray, np.ndarray] | None = None  # (dates, VNINDEX NAV) over the whole tuned span


def _sim_input(ctx: Context, score: np.ndarray, lo: int, hi: int) -> SimInput:
    f = ctx.panel.fields
    return SimInput(
        dates=ctx.panel.dates, symbols=tuple(ctx.panel.symbols), close=f["close"], close_ff=ctx.close_ff,
        volume=f["volume"], adv=ctx.adv, ceiling=ctx.ceiling, floor=ctx.floor, score=score,
        exposure=ctx.info.exposure, start=lo, end=hi,
    )  # fmt: skip


def _bench(ctx: Context, lo: int, hi: int, p: Params) -> tuple[np.ndarray, dict]:
    """VNINDEX NAV over the window from its first finite value (NaN before it); metrics on the finite part.

    The index is forward-filled once over the full series, then sliced."""
    b = bench_filled(np.asarray(ctx.panel.bench, dtype=float))[lo : hi + 1]
    ok = np.flatnonzero(np.isfinite(b))
    if not ok.size:
        return b, nav_metrics(np.array([np.nan, np.nan]), p)
    nav = p.nav0 * b / b[ok[0]]
    return nav, nav_metrics(nav[ok[0] :], p) if len(nav) - ok[0] >= 2 else nav_metrics(np.full(2, np.nan), p)


def _reason(train: Mapping[Config, dict], choice: Config | None, p: Params) -> str:
    if choice is not None:
        return f"chosen: train IR {train[choice]['information_ratio']:.2f}"
    if not train:
        return "equal weight: no horizon has picks"
    finite = [m["information_ratio"] for m in train.values() if math.isfinite(m["information_ratio"])]
    if finite:
        return f"equal weight: best train IR {max(finite):.2f} <= {p.min_train_ir:g}"
    return "equal weight: train IR n/a for every config (no tracking error or no benchmark)"


def run_fold(
    ctx: Context, fold: Fold, th: Thresholds = THRESHOLDS, p: Params = PARAMS
) -> dict[bool, FoldResult]:
    """Select, tune on the train window and test on the next sessions, once per exposure variant."""
    dates = ctx.panel.dates
    d0 = dates[fold.train[0]].astype("datetime64[D]").item()
    d1 = dates[fold.train[1]].astype("datetime64[D]").item()
    cfgs = grid(p)
    sels = {h: select(ctx.series, dates, d0, d1, h, th, p) for h in sorted({c.horizon for c in cfgs})}
    evaluable = any(s.evaluable for s in sels.values())
    win = p.suitability_sessions
    score_h = {
        h: scores(ctx.panel, s, ctx.series, ctx.factors, (win,), p)[win][0]
        for h, s in sels.items()
        if s.picks
    }
    nan_score = np.full(ctx.panel.universe.shape, np.nan)
    bench_nav, bench_metrics = _bench(ctx, *fold.test, p)
    out = {}
    for v in VARIANTS:
        bad: list[tuple[str, str]] = []

        def run_sim(score, span, construction, rebalance, what, v=v, bad=bad):
            inp = _sim_input(ctx, score, *span)
            if construction is None:  # the equal-weight book of this variant
                res = ew_benchmark(inp, ctx.panel.universe, p.ew_rebalance, use_regime=v, p=p)
            else:
                res = simulate(inp, construction, rebalance, use_regime=v, p=p)
            if issues := pf_sim.check_invariants(res, inp, p):
                bad.append((what, "; ".join(issues[:5])))
            return res

        def config_sim(c, span, what, score_h=score_h, run_sim=run_sim):
            return run_sim(score_h[c.horizon], span, c.construction, c.rebalance_every, what)

        ew_tr = run_sim(nan_score, fold.train, None, 0, "equal-weight train")
        train = {
            c: metrics(config_sim(c, fold.train, f"train {c.label()}"), None, p, ew_nav=ew_tr.nav)
            for c in cfgs
            if c.horizon in score_h
        }
        choice = choose(train, p)
        ew_te = run_sim(nan_score, fold.test, None, 0, "equal-weight test")
        test = ew_te if choice is None else config_sim(choice, fold.test, "test")
        fams = {}
        for m in METHODS:
            best = _best({c: t for c, t in train.items() if c.construction.method == m}, -math.inf)
            c, ir = best if best else (None, math.nan)
            res = ew_te if c is None else test if c == choice else config_sim(c, fold.test, f"{m} family")
            fams[m] = FamilyResult(c, ir, res, metrics(res, bench_nav, p, ew_nav=ew_te.nav))
        label = VARIANT_NAMES[v]
        out[v] = FoldResult(
            fold=fold, use_regime=v, selections=sels, train=train, ew_train=metrics(ew_tr, None, p),
            choice=choice, reason=_reason(train, choice, p) if evaluable else "not evaluable",
            test=test, ew_test=ew_te, bench_nav=bench_nav,
            test_metrics=metrics(test, bench_nav, p, ew_nav=ew_te.nav),
            ew_metrics=metrics(ew_te, bench_nav, p),
            bench_metrics=bench_metrics, families=fams,
            violations=tuple(f"{w} ({label}): {t}" for w, t in bad),
        )  # fmt: skip
    return out


def run(
    ctx: Context, first: int, th: Thresholds = THRESHOLDS, p: Params = PARAMS,
    log: Callable[[str], None] | None = None, *, holdout: bool = False,
) -> WalkForward:  # fmt: skip
    """Every tuned fold for both exposure variants; the hold-out fold (same procedure) only if `holdout`."""
    tuned, hold = folds(ctx.panel.dates, first, p)
    by_v: dict[bool, list[FoldResult]] = {v: [] for v in VARIANTS}
    for f in tuned:
        if log:
            log(f"  fold {f.index}: train {f.train} test {f.test}")
        for v, fr in run_fold(ctx, f, th, p).items():
            by_v[v].append(fr)
    held: dict[bool, FoldResult] = {}
    if holdout:
        if log:
            log(f"  hold-out: train {hold.train} test {hold.test}")
        held = run_fold(ctx, hold, th, p)
    lo, hi = tuned[0].test[0], tuned[-1].test[1]
    bench = (ctx.panel.dates[lo : hi + 1], _bench(ctx, lo, hi, p)[0])
    return WalkForward(by_v, held, bench)


def chain_sim(results: Sequence[SimResult], p: Params = PARAMS) -> SimResult:
    """Concatenate the windows into one path, each window scaled to start where the previous one ended.

    Every window restarts in cash, so the first session of each later window carries no market return: the
    book is in cash and re-enters at the next fill. The restart is not free: at each boundary the previous
    window's final NAV is reduced by the sell cost on the holdings it still has at its last session
    (NAV - cash), and that liquidation is added to the first session of the next window's costs and traded.
    The last window is not liquidated. `traded` and `costs` are scaled to the chained NAV.
    """
    rate = p.sell_fee + p.sell_tax + p.slippage
    level = float(results[0].nav[0])
    names = ("nav", "cash", "traded", "costs", "gross", "n_names")
    cols: dict[str, list[np.ndarray]] = {k: [] for k in names}
    periods: list[Period] = []
    held = 0.0
    offset = 0
    for r in results:
        s = level / r.nav[0]
        traded, costs = r.traded * s, r.costs * s
        if cols["nav"]:  # liquidation of the previous window's holdings
            traded[0] += held / 2
            costs[0] += rate * held
        for k, v in (("nav", r.nav * s), ("cash", r.cash * s), ("traded", traded), ("costs", costs),
                     ("gross", r.gross), ("n_names", r.n_names)):  # fmt: skip
            cols[k].append(v)
        periods += [Period(pe.start + offset, pe.end + offset, pe.holdings) for pe in r.periods]
        offset += len(r.nav)
        held = float(cols["nav"][-1][-1] - cols["cash"][-1][-1])
        level = float(cols["nav"][-1][-1]) - rate * held
    return SimResult(
        dates=np.concatenate([r.dates for r in results]),
        **{k: np.concatenate(v) for k, v in cols.items()},
        fills=(), periods=tuple(periods),
        blocked={k: v for k in BLOCK_REASONS if (v := sum(r.blocked.get(k, 0) for r in results))},
        stuck=sum(r.stuck for r in results),
    )  # fmt: skip


def chain(results: Sequence[SimResult], p: Params = PARAMS) -> tuple[np.ndarray, np.ndarray]:
    """(dates, NAV) of `chain_sim`: windows restart in cash, so the first session of each later window carries
    no market return, and the previous window's holdings are charged the sell cost at the boundary."""
    out = chain_sim(results, p)
    return out.dates, out.nav


@dataclass(frozen=True)
class Oos:
    portfolio: SimResult  # chained tuned tests
    equal_weight: SimResult
    bench: np.ndarray  # VNINDEX NAV at the chained dates (NaN when there is none)
    metrics: dict  # {"portfolio", "equal_weight", "vnindex", "families": {method: metrics}}


def oos(
    results: Sequence[FoldResult], bench: tuple[np.ndarray, np.ndarray] | None, p: Params = PARAMS
) -> Oos:
    """Out-of-sample path of the tuned folds with `pf_sim.metrics` keys; VNINDEX is `bench` (whole span)."""
    pf = chain_sim([r.test for r in results], p)
    ew = chain_sim([r.ew_test for r in results], p)
    if bench is None:
        b, finite = np.full(len(pf.nav), np.nan), np.array([])
    else:
        dates, nav = bench
        b, finite = nav[np.searchsorted(dates, pf.dates)], nav[np.isfinite(nav)]
    m = {
        "portfolio": metrics(pf, b, p, ew_nav=ew.nav),
        "equal_weight": metrics(ew, b, p),
        "vnindex": nav_metrics(finite, p),
        "families": {
            f: metrics(chain_sim([r.families[f].test for r in results], p), b, p, ew_nav=ew.nav)
            for f in METHODS
        },
    }
    return Oos(pf, ew, b, m)
