"""Text report of the portfolio walk-forward (plan T18). Pure: no DB, no printing.

Nothing is printed as 0 when it is unknown: a non-finite number prints as "n/a".
"""

import math
from dataclasses import dataclass

import numpy as np

from .pf_construct import METHODS
from .pf_params import PARAMS, Params
from .pf_sim import BLOCK_REASONS, SimResult
from .pf_walkforward import VARIANT_NAMES, VARIANTS, FoldResult, WalkForward, oos

CAVEATS = (
    "survivorship: names VCI dropped are missing, which favours momentum and limit-chasing families",
    "limit-chasing: limits are inferred from back-adjusted prices and today's exchange, not the day's band",
    "thresholds were calibrated on the full sample (2017-2026), so the training windows have seen the future",
    "2020 is thin: the first tuned fold trains on few liquid names and the VN market had one big episode",
    "few regime episodes: exposure rests on a handful of trend changes, treat its effect as indicative",
    "each variant's equal weight uses the same exposure rule as its portfolio, so the gap to it is selection,"
    " not market timing; the regime-scaled lines still sit below VNINDEX when gross is below 100%",
    "each fold restarts in cash; the sell cost of the previous fold's holdings is charged at the boundary",
    "R13: the first session of each later window carries no market return, while the OOS VNINDEX line is not"
    " restarted, so the portfolio and equal-weight lines read low against VNINDEX by those sessions' moves",
    "multiple testing: 32 configs x 2 variants per fold; the best family line is itself a selection and the"
    " per-fold choice uses training data only; a family picked after reading these OOS lines is chosen on"
    " the tuned folds' results",
    "train IR is measured on the window the factors were selected on (in-sample for selection), so it is"
    " inflated and the IR > 0 gate rarely binds; only OOS lines are evidence",
    "the broad cap (broad_max_weight) can leave a thin-window book partly in cash; the IR comparison"
    " against a fully invested equal weight includes that",
    "exclude_bottom removes momentum and limit-chasing names, which survivorship favours, so its backtest is"
    " conservative",
)


HOLDOUT_CAVEAT = (
    "hold-out: seen once in task 2 with top-K and run once here with the frozen procedure; no second look,"
    " no re-tuning after it"
)


@dataclass(frozen=True)
class Extreme:
    start: int  # indexes into the SimResult arrays
    end: int
    ret: float
    bench_ret: float
    holdings: dict[str, int]
    start_date: np.datetime64
    end_date: np.datetime64


def extremes(res: SimResult, bench_nav: np.ndarray, n: int = 3) -> tuple[list[Extreme], list[Extreme]]:
    """(best, worst) rebalance periods by return, best first and worst first, with the VNINDEX return."""
    rows = []
    for pe in res.periods:
        b0, b1 = bench_nav[pe.start], bench_nav[pe.end]
        bench = float(b1 / b0 - 1) if np.isfinite(b0) and np.isfinite(b1) and b0 > 0 else math.nan
        rows.append(
            Extreme(
                pe.start,
                pe.end,
                float(res.nav[pe.end] / res.nav[pe.start] - 1),
                bench,
                dict(pe.holdings),
                res.dates[pe.start],
                res.dates[pe.end],
            )  # fmt: skip
        )
    rows.sort(key=lambda e: -e.ret)
    return rows[:n], rows[::-1][:n]


def _num(x, spec: str = ".2f") -> str:
    return format(x, spec) if x is not None and math.isfinite(x) else "n/a"


def _pct(x) -> str:
    return _num(None if x is None else x * 100, ".1f") + ("%" if x is not None and math.isfinite(x) else "")


def _line(m: dict) -> str:
    g = m.get
    nan = math.nan
    return (
        f"Sharpe {_num(g('sharpe', nan))}  annual {_pct(g('annual_return', nan))}  "
        f"total {_pct(g('total_return', nan))}  MDD {_pct(g('max_drawdown', nan))}"
    )


def _unit(x, spec: str, unit: str) -> str:
    return _num(x, spec) + (unit if x is not None and math.isfinite(x) else "")


def _active(m: dict) -> str:
    g = m.get
    return (
        f"IR {_num(g('information_ratio'))}  tracking error {_pct(g('tracking_error'))}"
        f"  excess {_pct(g('excess_return'))}"
    )


def _pf_line(m: dict) -> str:
    g = m.get
    drag = _pct(g("cost_drag"))
    return (
        f"{_active(m)}  {_line(m)}  turnover {_unit(g('turnover'), '.1f', '×/yr')}"
        f"  cost drag {drag}{'' if drag == 'n/a' else '/yr'}"
        f"  avg gross {_pct(g('avg_gross'))}  avg names {_num(g('avg_names'), '.1f')}"
    )


def _ew_line(m: dict) -> str:
    g = m.get
    return f"{_line(m)}  turnover {_unit(g('turnover'), '.1f', '×/yr')}  avg gross {_pct(g('avg_gross'))}"


def _span(meta: dict, lo: int, hi: int) -> str:
    dates = meta.get("dates")
    if dates is None:
        return f"positions {lo}..{hi}"
    return f"{np.datetime64(dates[lo], 'D')}..{np.datetime64(dates[hi], 'D')}"


def _fold(fr: FoldResult, meta: dict) -> list[str]:
    f = fr.fold
    name = "Hold-out" if f.index < 0 else f"Fold {f.index}"
    out = [
        f"{name}: train {_span(meta, *f.train)}; test {fr.test.dates[0]}..{fr.test.dates[-1]}",
    ]
    for h, sel in sorted(fr.selections.items()):
        picks = ", ".join(f"{p.name} ({p.direction:+d}, RankICIR {_num(p.rank_icir)})" for p in sel.picks)
        out.append(f"  h={h}: {len(sel.picks)} picks of {sel.evaluable} evaluable: {picks or 'none'}")
        for dup, of, corr in sel.dropped:
            out.append(f"    dropped {dup}: duplicate of {of} (|corr| {_num(corr)})")
    c = fr.choice
    if c is None:
        out.append(f"  choice: equal weight ({fr.reason.removeprefix('equal weight: ')})")
    else:
        out.append(f"  choice: {c.label()} ({fr.reason})")
    shown = c or max(
        (k for k in fr.train if math.isfinite(fr.train[k].get("information_ratio", math.nan))),
        key=lambda k: fr.train[k]["information_ratio"],
        default=None,
    )
    if shown is not None:
        out.append(
            f"  train: {shown.label()}: {_active(fr.train[shown])}  {_line(fr.train[shown])}"
            f"  avg gross {_pct(fr.train[shown].get('avg_gross'))}"
            f" | equal weight {_line(fr.ew_train)}  avg gross {_pct(fr.ew_train.get('avg_gross'))}"
        )
    fams = " | ".join(
        f"{m} {f.choice.label()} IR {_num(f.train_ir)}" if f.choice else f"{m} n/a (equal weight)"
        for m, f in fr.families.items()
    )
    out.append(f"  families on train: {fams}")
    out.append(
        f"  test: portfolio {_pf_line(fr.test_metrics)}; hit rate {_pct(fr.test_metrics.get('hit_rate'))}"
    )
    out.append(f"        equal weight {_ew_line(fr.ew_metrics)}")
    out.append(f"        VNINDEX {_line(fr.bench_metrics)}")
    return out


def _oos_block(label: str, m: dict) -> list[str]:
    """Procedure, one line per family, equal weight and VNINDEX; `m` holds the metrics of one path set."""
    out = [f"  {label} procedure: {_pf_line(m['portfolio'])}"]
    out += [f"  {label} {f}: {_pf_line(m['families'][f])}" for f in METHODS]
    out.append(f"  {label} equal weight: {_ew_line(m['equal_weight'])}")
    out.append(f"  {label} VNINDEX: {_line(m['vnindex'])}")
    return out


def report(wf: WalkForward, meta: dict, p: Params = PARAMS) -> str:
    main = VARIANTS[0]
    out = [
        f"Portfolio walk-forward {meta['start']}..{meta['end']}, NAV {meta['nav0']:,.0f}",
        f"Thresholds: {meta['thresholds']}; factors version {meta['factors_version']}",
        f"Symbols traded: {meta['symbols']}; excluded for an unknown exchange: {meta['excluded_exchange']}",
        f"Exposure variants: {', '.join(VARIANT_NAMES[v] for v in VARIANTS)}"
        f" (primary: {VARIANT_NAMES[main]}); suitability window {p.suitability_sessions} sessions",
    ]
    oos_m = {v: oos(wf.folds[v], wf.oos_bench, p).metrics for v in VARIANTS}
    for v in VARIANTS:
        out += ["", f"== {VARIANT_NAMES[v].capitalize()} =="]
        for fr in [*wf.folds[v], *([wf.holdout[v]] if v in wf.holdout else [])]:
            out += _fold(fr, meta)
        out += ["", f"-- Out-of-sample (OOS, tuned tests chained), {VARIANT_NAMES[v]} --"]
        out += _oos_block("OOS", oos_m[v])
        if v in wf.holdout:
            ho = wf.holdout[v]
            hm = {
                "portfolio": ho.test_metrics, "equal_weight": ho.ew_metrics, "vnindex": ho.bench_metrics,
                "families": {f: r.test_metrics for f, r in ho.families.items()},
            }  # fmt: skip
            out += ["", f"-- Hold-out (run once), {VARIANT_NAMES[v]} --"] + _oos_block("Hold-out", hm)
    out += ["", "== Variants side by side =="]
    out.append("  IR / total / MDD (OOS): " + " | ".join(
        f"{VARIANT_NAMES[v]}: IR {_num(oos_m[v]['portfolio']['information_ratio'])}"
        f" total {_pct(oos_m[v]['portfolio']['total_return'])}"
        f" MDD {_pct(oos_m[v]['portfolio']['max_drawdown'])}"
        for v in VARIANTS))  # fmt: skip
    if not wf.holdout:
        out.append("  Hold-out: not run (pass --holdout once, after the method is frozen)")

    runs = [*wf.folds[main], *([wf.holdout[main]] if main in wf.holdout else [])]
    best_all: list[Extreme] = []
    worst_all: list[Extreme] = []
    for fr in runs:
        b, w_ = extremes(fr.test, fr.bench_nav)
        best_all += b
        worst_all += w_
    best_all = sorted(best_all, key=lambda e: -e.ret)[:3]
    worst_all = sorted(worst_all, key=lambda e: e.ret)[:3]
    scope = f"OOS{' and hold-out' if wf.holdout else ''}"
    for title, rows in (("best", best_all), ("worst", worst_all)):
        out += ["", f"== 3 {title} periods ({VARIANT_NAMES[main]}, {scope}) =="]
        for e in rows:
            held = ", ".join(f"{s} {n}" for s, n in sorted(e.holdings.items(), key=lambda kv: -kv[1]))
            out.append(
                f"  {e.start_date}..{e.end_date}: {_pct(e.ret)} vs VNINDEX {_pct(e.bench_ret)};"
                f" holds {held or 'cash'}"
            )

    out += ["", f"== Blocked orders ({VARIANT_NAMES[main]}, {scope}) =="]
    for reason in BLOCK_REASONS:
        out.append(f"  {reason.replace('_', ' ')}: {sum(r.test.blocked.get(reason, 0) for r in runs)}")
    out.append(f"  stuck names at the end of a window: {sum(r.test.stuck for r in runs)}")

    out += ["", "== Caveats =="] + [f"  - {c}" for c in (*CAVEATS, *([HOLDOUT_CAVEAT] if wf.holdout else []))]
    return "\n".join(out)
