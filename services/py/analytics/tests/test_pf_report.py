"""pf_report (T18): the backtest text report and `extremes`, on hand-built results (no pipeline).

Assumed beyond the plan (see the tester's report): `extremes` elements expose `start`, `end`, `ret`,
`bench_ret`, `holdings` (as attributes or mapping keys); dates print in ISO form; the blocked counts and
stuck count are summed over the primary (full exposure) variant's tuned tests plus the hold-out test
when it ran.

Task 2026-11-12 (construction redesign): the two suitability windows became two exposure variants
(use_regime False / True), the hold-out is optional, every fold has a choice and a reason, every variant
shows its OOS result per method family, and each portfolio line carries IR / TE / excess.
`FoldResult.ew_train` is assumed to be a single metrics dict (one equal-weight book per variant).
"""

import dataclasses
import re
from datetime import date

import numpy as np
import pytest

from horsemoon_analytics.factor_eval import Metrics
from horsemoon_analytics.factor_select import Pick, Selection
from horsemoon_analytics.pf_construct import Construction
from horsemoon_analytics.pf_params import PARAMS
from horsemoon_analytics.pf_report import extremes, report
from horsemoon_analytics.pf_sim import Period, SimResult
from horsemoon_analytics.pf_walkforward import (
    VARIANTS,
    Config,
    FamilyResult,
    Fold,
    FoldResult,
    WalkForward,
    oos,
)

NAN = float("nan")
NAV0 = 100.0
KEYS = [
    "sessions", "total_return", "annual_return", "volatility", "sharpe", "max_drawdown",
    "turnover", "cost_drag", "avg_names", "avg_gross", "hit_rate",
    "information_ratio", "tracking_error", "excess_return",
]  # fmt: skip
FAMILIES = ("topk", "exclude_bottom", "tilt")


def _get(x, name):
    return x[name] if isinstance(x, dict) else getattr(x, name)


def mdict(**over) -> dict:
    base = dict.fromkeys(KEYS, 0.1) | {"sessions": 41, "max_drawdown": -0.05, "sharpe": 0.9}
    return base | over


def sim(base: str, rets: list[float], holdings: list[dict], blocked=None, stuck=0, flat=False) -> SimResult:
    """5-session periods; period k grows the NAV by rets[k]; positions index the arrays from 0."""
    n = 5 * len(rets) + 1
    knots = NAV0 * np.concatenate([[1.0], np.cumprod(1 + np.asarray(rets))]) if rets else np.array([NAV0])
    nav = np.interp(np.arange(n), np.arange(0, n, 5), knots) if not flat else np.full(n, NAV0)
    periods = tuple(Period(5 * k, 5 * k + 5, dict(h)) for k, h in enumerate(holdings))
    z = np.zeros(n)
    return SimResult(
        dates=np.busday_offset(base, np.arange(n), roll="forward").astype("datetime64[D]"),
        nav=nav, cash=z, gross=z, n_names=z, traded=z, costs=z, fills=(), periods=periods,
        blocked=dict(blocked or {}), stuck=stuck,
    )  # fmt: skip


def bench_for(res: SimResult, daily=0.001) -> np.ndarray:
    return NAV0 * (1 + daily) ** np.arange(len(res.nav))


def pick(name, direction=1, icir=0.4321) -> Pick:
    m = Metrics(
        5, date(2018, 1, 2), date(2019, 12, 31), 0.03, 0.04, 0.3, icir, 0.58, 0.95, 0.2, 500, direction
    )
    return Pick(name, direction, icir, m)


def selection(h, names, dropped=(), unevaluable=()) -> Selection:
    picks = tuple(pick(n) for n in names)
    return Selection(h, 0, 700, picks, tuple(names), tuple(dropped), tuple(unevaluable), len(names) + 3)


GOOD = Config(Construction("topk", k=30, buffer=2.0), 20, 10)
EXCL = Config(Construction("exclude_bottom", q=0.2), 20, 20)
TILT = Config(Construction("tilt", f=0.3, lam=1.0), 10, 10)
FAM_CFG = {"topk": GOOD, "exclude_bottom": EXCL, "tilt": TILT}
FAM_IR = {"topk": 0.42, "exclude_bottom": 0.31, "tilt": 0.27}
FAM_RETS = {
    "topk": [0.01, 0.10, -0.01, 0.02],
    "exclude_bottom": [0.012, 0.02, 0.004, 0.01],
    "tilt": [0.0, 0.015, -0.01, 0.02],
}
EW_RETS = [0.004, 0.006, 0.002, 0.003]
EW_REASON = "equal weight: best train IR -0.13 <= 0"
RETS_BEST = [0.01, 0.10, -0.01, 0.02]
BLOCK_A = {"buy_ceiling": 11, "sell_floor": 3}
BLOCK_B = {"buy_ceiling": 20}
BLOCK_H = {"buy_ceiling": 5, "sell_no_bar": 9}
CHOSEN_REASON = "chosen: train IR 0.42"


def train_for(best: Config, ir: float) -> dict:
    """Train metrics: `best` has the highest IR; one config per family so the label is unique."""
    out = {
        c: mdict(sharpe=0.4, information_ratio=ir - 0.1 - 0.01 * k) for k, c in enumerate(FAM_CFG.values())
    }
    out[best] = mdict(sharpe=0.4, information_ratio=ir, tracking_error=0.06, excess_return=0.02)
    return out


def families(base: str, v: bool, ew: SimResult, *, none=(), irs=None) -> dict[str, FamilyResult]:
    irs = FAM_IR if irs is None else irs
    scale = 0.8 if v else 1.0
    out = {}
    for k, m in enumerate(FAMILIES):
        res = ew if m in none else sim(base, [r * scale for r in FAM_RETS[m]], [{}] * 4)
        out[m] = FamilyResult(
            choice=None if m in none else FAM_CFG[m],
            train_ir=NAN if m in none else irs[m],
            test=res,
            test_metrics=mdict(sharpe=1.1 + 0.1 * k, information_ratio=0.5 + 0.1 * k),
        )
    return out


def fold_result(fold, v, *, names, choice, reason, test, ew, ir, sharpe, ew_sharpe, bench_sharpe, train,
                fams, dropped=(), nan=False) -> FoldResult:  # fmt: skip
    sels = {h: selection(h, names if h == 10 else (), dropped if h == 10 else ()) for h in (10, 20)}
    return FoldResult(
        fold=fold, use_regime=v, selections=sels, train=train,
        ew_train=mdict(sharpe=0.2, information_ratio=NAN), choice=choice, reason=reason,
        test=test, ew_test=ew, bench_nav=bench_for(test),
        test_metrics=mdict(sharpe=NAN if nan else sharpe, annual_return=NAN if nan else 0.2,
                           hit_rate=NAN if nan else 0.6, information_ratio=NAN if nan else ir),
        ew_metrics=mdict(sharpe=ew_sharpe), bench_metrics=mdict(sharpe=bench_sharpe), families=fams,
    )  # fmt: skip


def build_wf(*, holdout=True, ew_fold=False, nan=False) -> WalkForward:
    f0 = Fold(0, (0, 700), (701, 900))
    f1 = Fold(1, (200, 900), (901, 1100))
    hold = Fold(-1, (500, 1255), (1256, 1760))
    by_v: dict[bool, list[FoldResult]] = {}
    ho: dict[bool, FoldResult] = {}
    for v in VARIANTS:
        tag = "x" if v else ""
        names = (f"MOM{tag}A", f"VOL{tag}B")
        main = not v  # only the primary variant carries blocked counts (the other must not change sums)
        rets = RETS_BEST if main else [0.02, 0.03, -0.02, 0.01]
        t0 = sim("2021-02-01", rets,
                 [{"AAA": 100}, {"ZZBEST": 700, "ZZBEST2": 300}, {"BBB": 300}, {"CCC": 400}],
                 blocked=BLOCK_A if main else {}, stuck=40 if main else 0)  # fmt: skip
        t1 = sim("2022-02-01", [0.01, 0.02, 0.0, -0.01], [{"DDD": 1}, {"EEE": 2}, {"FFF": 3}, {"GGG": 4}],
                 blocked=BLOCK_B if main else {})  # fmt: skip
        th = sim("2024-02-01", [0.01, -0.09, 0.02, 0.03],
                 [{"HHH": 1}, {"ZZWORST": 800}, {"III": 3}, {"JJJ": 4}],
                 blocked=BLOCK_H if main else {}, stuck=2 if main else 0)  # fmt: skip
        ew0, ew1, ewh = (sim(b, EW_RETS, [{}] * 4) for b in ("2021-02-01", "2022-02-01", "2024-02-01"))
        sh_tuned, sh_hold = (1.2312, 2.1312) if main else (0.9912, 1.9912)
        ir_tuned = 1.4321 if main else 0.8321
        kw = dict(names=names, ew_sharpe=0.5512, bench_sharpe=0.7712)
        if ew_fold:
            irs = {"topk": -0.20, "exclude_bottom": -0.13, "tilt": NAN}
            fold0 = fold_result(
                f0, v, choice=None, reason=EW_REASON, test=ew0, ew=ew0, ir=NAN, sharpe=0.55,
                train=train_for(EXCL, -0.13), fams=families("2021-02-01", v, ew0, none=("tilt",), irs=irs),
                **kw,
            )  # fmt: skip
        else:
            fold0 = fold_result(
                f0, v, choice=GOOD, reason=CHOSEN_REASON, test=t0, ew=ew0, ir=ir_tuned, sharpe=sh_tuned,
                train=train_for(GOOD, 0.42), fams=families("2021-02-01", v, ew0),
                dropped=(("NEGDUP", names[0], 1.0),), nan=nan, **kw,
            )  # fmt: skip
        fold1 = fold_result(
            f1, v, choice=TILT, reason="chosen: train IR 0.27", test=t1, ew=ew1, ir=ir_tuned, sharpe=sh_tuned,
            train=train_for(TILT, 0.27), fams=families("2022-02-01", v, ew1), **kw,
        )  # fmt: skip
        by_v[v] = [fold0, fold1]
        if holdout:
            ho[v] = fold_result(
                hold, v, choice=GOOD, reason=CHOSEN_REASON, test=th, ew=ewh, ir=ir_tuned + 1, sharpe=sh_hold,
                train=train_for(GOOD, 0.42), fams=families("2024-02-01", v, ewh),
                names=names, ew_sharpe=0.4412, bench_sharpe=0.3312,
            )  # fmt: skip
    return WalkForward(folds=by_v, holdout=ho)


META = {
    "start": date(2017, 1, 2),
    "end": date(2026, 11, 11),
    "nav0": 10e9,
    "thresholds": "calibrated set B (|RankIC|>0.02, |RankICIR|>0.15, |hit-0.5|>0.05, coverage>=0.9)",
    "factors_version": "1.1.0",
    "symbols": 987,
    "excluded_exchange": 61,
}


def norm(text: str) -> str:
    return text.lower().replace("_", " ")


def section(text: str, header: str) -> list[str]:
    """The lines under the first line that starts with `header`, up to the next '== ' line."""
    lines = text.splitlines()
    start = next(i for i, ln in enumerate(lines) if ln.startswith(header))
    out = []
    for ln in lines[start + 1 :]:
        if ln.startswith("== "):
            break
        out.append(ln)
    return out


def fold_block(text: str, name: str, variant: int = 0) -> list[str]:
    """The lines of the `variant`-th (0 = full exposure) report block of fold `name`, e.g. "Fold 0"."""
    lines = text.splitlines()
    starts = [i for i, ln in enumerate(lines) if ln.startswith(f"{name}: train")]
    i = starts[variant]
    out = [lines[i]]
    for ln in lines[i + 1 :]:
        if not ln.startswith(" "):
            break
        out.append(ln)
    return out


# --- extremes ----------------------------------------------------------------------------------
def test_extremes_returns_the_3_best_and_3_worst_periods_with_holdings():
    rets = [0.05, -0.02, 0.10, -0.08, 0.01, 0.03, -0.05, 0.07]
    names = [{f"N{k}": 100 * (k + 1)} for k in range(8)]
    res = sim("2023-01-02", rets, names)
    bench = bench_for(res, 0.002)
    best, worst = extremes(res, bench)
    assert len(best) == 3 and len(worst) == 3
    assert [_get(p, "ret") for p in best] == pytest.approx([0.10, 0.07, 0.05])  # best first
    assert [_get(p, "ret") for p in worst] == pytest.approx([-0.08, -0.05, -0.02])  # worst first
    assert [_get(p, "holdings") for p in best] == [{"N2": 300}, {"N7": 800}, {"N0": 100}]
    assert [_get(p, "holdings") for p in worst] == [{"N3": 400}, {"N6": 700}, {"N1": 200}]
    assert [(_get(p, "start"), _get(p, "end")) for p in best] == [(10, 15), (35, 40), (0, 5)]
    # the VNINDEX return over the same period rides along
    for p in (*best, *worst):
        s, e = _get(p, "start"), _get(p, "end")
        assert _get(p, "bench_ret") == pytest.approx(bench[e] / bench[s] - 1)


def test_extremes_honours_n_and_handles_few_or_no_periods():
    rets = [0.05, -0.02, 0.10, -0.08]
    res = sim("2023-01-02", rets, [{"A": 1}, {"B": 1}, {"C": 1}, {"D": 1}])
    best, worst = extremes(res, bench_for(res), n=2)
    assert [_get(p, "holdings") for p in best] == [{"C": 1}, {"A": 1}]
    assert [_get(p, "holdings") for p in worst] == [{"D": 1}, {"B": 1}]
    cash = sim("2023-01-02", [], [])
    best, worst = extremes(cash, bench_for(cash))
    assert len(best) == 0 and len(worst) == 0
    one = sim("2023-01-02", [0.04], [{"X": 1}])
    best, worst = extremes(one, bench_for(one))
    assert 1 <= len(best) <= 3 and 1 <= len(worst) <= 3
    assert _get(best[0], "holdings") == {"X": 1}


def test_extremes_with_a_missing_benchmark_gives_a_nan_benchmark_return():
    res = sim("2023-01-02", [0.05, -0.02, 0.10], [{"A": 1}, {"B": 1}, {"C": 1}])
    best, _ = extremes(res, np.full(len(res.nav), np.nan))
    assert _get(best[0], "ret") == pytest.approx(0.10)
    assert np.isnan(_get(best[0], "bench_ret"))


# --- report ------------------------------------------------------------------------------------
# Changed (was "shows both suitability windows ..."): the two blocks are the exposure variants, and the
# "windows side by side" hold-out Sharpe line is now a "Variants side by side" OOS IR / total / MDD block.
def test_report_shows_both_exposure_variants_every_fold_oos_and_hold_out_against_both_benchmarks():
    wf = build_wf()
    text = report(wf, META, PARAMS)
    low = norm(text)
    # header
    for needle in ("2017-01-02", "2026-11-11", "1.1.0", "987", "61", META["thresholds"]):
        assert needle in text
    # both variants, full exposure first
    assert "== Full exposure ==" in text and "== Regime-scaled exposure ==" in text
    assert text.index("== Full exposure ==") < text.index("== Regime-scaled exposure ==")
    # every fold's test window and the hold-out
    for fr in [*wf.folds[False], wf.holdout[False]]:
        assert str(fr.test.dates[0]) in text and str(fr.test.dates[-1]) in text
    assert "hold-out" in low and "oos" in low
    assert "vnindex" in low and "equal" in low
    # picks per horizon with their RankICIR, and the dropped duplicate, for both variants
    for name in ("MOMA", "VOLB", "MOMxA", "VOLxB", "NEGDUP"):
        assert name in text
    assert "0.43" in text
    # the chosen config of each fold, spelled out
    assert GOOD.label() in text and TILT.label() in text
    # per-fold test Sharpe, equal weight and VNINDEX (hand-set, distinct), and the fold IR
    for needle in ("1.23", "0.99", "0.55", "0.77", "1.43", "0.83"):
        assert needle in text
    # hold-out metrics of the portfolio, VNINDEX and equal weight
    for needle in ("2.13", "1.99", "0.33", "0.44"):
        assert needle in text
    # the variants side by side: OOS IR of both on one line
    side = section(text, "== Variants side by side")
    irs = [oos(wf.folds[v], wf.oos_bench, PARAMS).metrics["portfolio"]["information_ratio"] for v in VARIANTS]
    assert irs[0] != pytest.approx(irs[1], abs=0.01)  # non-vacuous
    assert any(all(f"{x:.2f}" in ln for x in irs) for ln in side)


def test_report_lists_the_best_and_worst_periods_with_their_holdings():
    text = report(build_wf(), META, PARAMS)
    assert "ZZBEST" in text  # +10% period in the first tuned test
    assert "ZZWORST" in text  # -9% period in the hold-out test
    low = norm(text)
    assert "best" in low and "worst" in low


def test_report_lists_blocked_counts_and_the_caveats():
    text = report(build_wf(), META, PARAMS)
    low = norm(text)
    ceil_lines = [ln for ln in low.splitlines() if "buy ceiling" in ln]
    assert ceil_lines and any(
        "36" in ln for ln in ceil_lines
    )  # 11 + 20 + 5 over the primary variant's tuned tests and hold-out
    floor_lines = [ln for ln in low.splitlines() if "sell floor" in ln]
    assert floor_lines and any(re.search(r"\b3\b", ln) for ln in floor_lines)
    nobar = [ln for ln in low.splitlines() if "sell no bar" in ln]
    assert nobar and any(re.search(r"\b9\b", ln) for ln in nobar)
    stuck = [ln for ln in low.splitlines() if "stuck" in ln]
    assert stuck and any("42" in ln for ln in stuck)  # 40 + 0 + 2
    assert "caveat" in low
    for phrase in (
        "survivorship",
        "limit-chasing",
        "back-adjusted",
        "today's exchange",
        "calibrated on the full sample",
        "2020",
        "thin",
        "regime episodes",
    ):
        assert phrase in low, phrase


def test_a_walk_forward_without_the_hold_out_says_it_was_not_run():
    text = report(build_wf(holdout=False), META, PARAMS)
    assert "Hold-out: not run (pass --holdout once, after the method is frozen)" in text
    # no hold-out block: no hold-out fold, no hold-out result lines, blocked sums over the tuned tests only
    assert "Hold-out: train" not in text
    assert not [
        ln for ln in text.splitlines() if ln.strip().lower().startswith("hold-out") and "turnover" in ln
    ]
    assert "ZZWORST" not in text  # the worst period lives in the (absent) hold-out test
    assert any("31" in ln for ln in norm(text).splitlines() if "buy ceiling" in ln)  # 11 + 20
    # and with the hold-out the not-run line is gone
    assert "Hold-out: not run" not in report(build_wf(), META, PARAMS)


def test_an_equal_weight_fold_is_reported_with_its_reason():
    text = report(build_wf(ew_fold=True), META, PARAMS)
    block = fold_block(text, "Fold 0")
    low = [norm(ln) for ln in block]
    assert any("choice: equal weight" in ln and "best train ir -0.13 <= 0" in ln for ln in low)
    assert not any(f"choice: {GOOD.label()}" in ln for ln in block)
    # the train line of the best config rides along (it is the one config with IR -0.13)
    assert any(EXCL.label() in ln and "families" not in ln for ln in block)
    # the family without a finite train IR is labelled, not shown as a number
    fam = next(ln for ln in block if "families on train" in ln)
    assert "tilt" in fam and "n/a" in fam
    assert not re.search(r"\bnan\b|\binf\b", text.lower())
    # the other fold keeps its own choice
    assert f"choice: {TILT.label()} (chosen: train IR 0.27)" in "\n".join(fold_block(text, "Fold 1"))


def test_report_prints_each_folds_choice_reason_and_the_family_bests_on_train():
    text = report(build_wf(), META, PARAMS)
    block = fold_block(text, "Fold 0")
    assert f"  choice: {GOOD.label()} ({CHOSEN_REASON})" in block
    train = next(ln for ln in block if ln.strip().startswith("train:"))
    assert (
        "IR 0.42" in train and "equal weight" in train
    )  # the chosen config's train line and the EW train line
    fam = next(ln for ln in block if "families on train" in ln)
    for m, cfg in FAM_CFG.items():
        assert m.replace("_", " ") in norm(fam) and cfg.label() in fam and f"{FAM_IR[m]:.2f}" in fam
    # the test line of the fold carries the IR against equal weight
    test = next(ln for ln in block if "test: portfolio" in ln)
    assert "IR 1.43" in test
    # the regime-scaled variant has its own choice lines
    assert f"  choice: {GOOD.label()} ({CHOSEN_REASON})" in fold_block(text, "Fold 0", 1)


def test_report_prints_one_oos_line_per_family_with_ir_turnover_cost_drag_gross_and_names():
    wf = build_wf()
    lines = report(wf, META, PARAMS).splitlines()

    def oos_lines(word: str) -> list[str]:
        return [ln for ln in lines if norm(ln).strip().startswith("oos") and word in norm(ln)]

    for i, v in enumerate(VARIANTS):
        m = oos(wf.folds[v], wf.oos_bench, PARAMS).metrics
        for fam in FAMILIES:
            ln = oos_lines(fam.replace("_", " "))[i]
            fm = m["families"][fam]
            assert f"{fm['information_ratio']:.2f}" in ln
            assert re.search(r"tracking error|\bte\b", ln.lower()) and "excess" in ln.lower()
            assert f"turnover {fm['turnover']:.1f}×/yr" in ln and "cost drag" in ln
            assert "avg gross" in ln and "avg names" in ln
        ew = oos_lines("equal weight")[i]
        assert f"turnover {m['equal_weight']['turnover']:.1f}×/yr" in ew and "avg gross" in ew
        assert "vnindex" in "\n".join(oos_lines("vnindex")).lower()
        pf = m["portfolio"]
        assert any(f"{pf['information_ratio']:.2f}" in ln for ln in lines if "oos" in norm(ln))
    for fam in FAMILIES:
        assert len(oos_lines(fam.replace("_", " "))) == 2  # one per variant
    assert len(oos_lines("equal weight")) == 2 and len(oos_lines("vnindex")) == 2


def test_nan_metrics_print_as_n_a_never_as_nan_or_zero_text():
    text = report(build_wf(nan=True), META, PARAMS)
    low = text.lower()
    assert "n/a" in low
    assert not re.search(r"\bnan\b|\binf\b", low)
    # the fold whose Sharpe is NaN does not show the other folds' Sharpe in its place
    assert "1.23" in text  # the second tuned fold still has its real value
    # and the NaN information ratio of that fold prints as n/a, not as the other fold's IR
    test = next(ln for ln in fold_block(text, "Fold 0") if "test: portfolio" in ln)
    assert "IR n/a" in test and "IR 1.43" not in test


def _blank(wf: WalkForward) -> WalkForward:
    nan_m = dict.fromkeys(KEYS, NAN)

    def blank(fr):
        fams = {m: dataclasses.replace(f, train_ir=NAN, test_metrics=nan_m) for m, f in fr.families.items()}
        return dataclasses.replace(
            fr, test_metrics=nan_m, ew_metrics=nan_m, bench_metrics=nan_m, ew_train=nan_m,
            train={c: nan_m for c in fr.train}, families=fams,
        )  # fmt: skip

    return WalkForward(
        folds={v: [blank(fr) for fr in lst] for v, lst in wf.folds.items()},
        holdout={v: blank(fr) for v, fr in wf.holdout.items()},
    )


def test_nan_in_every_metric_does_not_crash_the_report():
    text = report(_blank(build_wf()), META, PARAMS)
    assert "n/a" in text.lower()
    assert not re.search(r"\bnan\b|\binf\b", text.lower())


# --- review round 2 (R3): the numbers needed to read the result ---------------------------------------
DETAIL = {"turnover": 7.77, "cost_drag": 0.0123, "avg_gross": 0.456, "avg_names": 12.3}
EW_DETAIL = {"turnover": 31.4, "cost_drag": 0.05, "avg_gross": 0.99, "avg_names": 700.0}


def _with_detail(wf: WalkForward) -> WalkForward:
    def fix(fr):
        fams = {
            m: dataclasses.replace(f, test_metrics=f.test_metrics | DETAIL) for m, f in fr.families.items()
        }
        return dataclasses.replace(
            fr, test_metrics=fr.test_metrics | DETAIL, ew_metrics=fr.ew_metrics | EW_DETAIL, families=fams
        )

    return WalkForward(
        folds={v: [fix(fr) for fr in lst] for v, lst in wf.folds.items()},
        holdout={v: fix(fr) for v, fr in wf.holdout.items()},
    )


def test_report_prints_turnover_cost_drag_gross_and_names_on_every_test_oos_and_hold_out_line():
    wf = _with_detail(build_wf())
    lines = report(wf, META, PARAMS).splitlines()
    pf_fold = [ln for ln in lines if "test: portfolio" in ln]
    assert len(pf_fold) == 6  # 2 tuned folds + hold-out, 2 variants
    for ln in pf_fold:
        assert "turnover 7.8×/yr" in ln and "cost drag 1.2%/yr" in ln
        assert "avg gross 45.6%" in ln and "avg names 12.3" in ln
    ew_fold = [ln for ln in lines if ln.strip().startswith("equal weight") and "turnover" in ln]
    assert len(ew_fold) == 6
    for ln in ew_fold:
        assert "turnover 31.4×/yr" in ln and "avg gross 99.0%" in ln
    # the hold-out block uses the same lines as the OOS block: one per family, and equal weight
    ho = [ln for ln in lines if ln.strip().lower().startswith("hold-out") and "turnover" in ln]
    for fam in FAMILIES:
        fam_ho = [ln for ln in ho if fam.replace("_", " ") in norm(ln)]
        assert len(fam_ho) == 2  # one per variant
        for ln in fam_ho:
            assert "turnover 7.8×/yr" in ln and "cost drag 1.2%/yr" in ln
            assert "avg gross 45.6%" in ln and "avg names 12.3" in ln
    ho_ew = [ln for ln in ho if "equal weight" in norm(ln)]
    assert len(ho_ew) == 2 and all("turnover 31.4×/yr" in ln and "avg gross 99.0%" in ln for ln in ho_ew)
    # the OOS lines come from the chained series (variants print in the order full, regime-scaled)
    oos_ew = [ln for ln in lines if norm(ln).strip().startswith("oos") and "equal weight" in norm(ln)]
    assert len(oos_ew) == 2
    for i, v in enumerate(VARIANTS):
        m = oos(wf.folds[v], wf.oos_bench, PARAMS).metrics
        assert f"turnover {m['equal_weight']['turnover']:.1f}×/yr" in oos_ew[i] and "avg gross" in oos_ew[i]


def test_missing_turnover_and_gross_print_as_n_a():
    wf = build_wf()
    nan_m = dict.fromkeys(KEYS, NAN)

    def blank(fr):
        return dataclasses.replace(fr, test_metrics=nan_m, ew_metrics=nan_m)

    wf = WalkForward(
        folds={v: [blank(fr) for fr in lst] for v, lst in wf.folds.items()},
        holdout={v: blank(fr) for v, fr in wf.holdout.items()},
    )
    lines = [ln for ln in report(wf, META, PARAMS).splitlines() if "test: portfolio" in ln]
    assert lines and all("turnover n/a" in ln and "avg gross n/a" in ln for ln in lines)
    assert not re.search(r"\bnan\b|\binf\b", "\n".join(lines).lower())


# Changed (was "caveats say equal weight is fully invested ..."): each variant's equal weight now uses the
# same exposure rule, so that caveat is gone; R13, multiple testing and the single hold-out look are added.
def test_report_caveats_name_multiple_testing_the_single_hold_out_look_and_the_restarted_windows():
    low = report(build_wf(), META, PARAMS).lower()
    caveats = low[low.index("== caveats ==") :]
    # the old line is gone: the equal weight is no longer fully invested while the portfolio is scaled
    assert "equal weight is fully invested at all times while the portfolio is scaled" not in low
    assert "same exposure rule" in caveats
    # R13: later windows restart without a market return while the OOS VNINDEX line is not restarted
    assert "first session of each later window" in caveats and "no market return" in caveats
    assert "vnindex" in caveats
    # multiple testing: 32 configs x 2 variants per fold, the family line is a selection too
    assert "multiple testing" in caveats and "32 configs" in caveats
    # the hold-out is a single look
    assert "hold-out" in caveats and "second look" in caveats
    # exclude_bottom removes the names survivorship favours, so its backtest is conservative
    assert "exclude_bottom" in caveats and "conservative" in caveats
    # kept from task 2
    assert "each fold restarts in cash; the sell cost of the previous fold's holdings is charged" in caveats


# --- round 2: R4, R5, R8 -----------------------------------------------------------------------------
def test_the_train_line_prints_the_average_gross_of_the_book_and_of_equal_weight():  # R5
    wf = build_wf()

    def fix(fr):
        train = {c: m | {"avg_gross": 0.81} for c, m in fr.train.items()}
        return dataclasses.replace(fr, train=train, ew_train=fr.ew_train | {"avg_gross": 0.97})

    wf = WalkForward(
        folds={v: [fix(fr) for fr in lst] for v, lst in wf.folds.items()},
        holdout={v: fix(fr) for v, fr in wf.holdout.items()},
    )
    lines = [ln for ln in report(wf, META, PARAMS).splitlines() if ln.strip().startswith("train:")]
    assert lines
    for ln in lines:
        book, ew = ln.split("| equal weight")
        assert "avg gross 81.0%" in book and "avg gross 97.0%" in ew


def test_caveats_say_train_ir_is_in_sample_and_the_broad_cap_can_leave_cash():  # R4, R5
    low = report(build_wf(), META, PARAMS).lower()
    caveats = low[low.index("== caveats ==") :]
    assert "train ir" in caveats and "in-sample" in caveats and "only oos" in caveats
    assert "broad_max_weight" in caveats and "partly in cash" in caveats


def test_the_hold_out_caveat_is_printed_only_when_the_hold_out_ran():  # R8
    with_ho = report(build_wf(), META, PARAMS).lower()
    without = report(build_wf(holdout=False), META, PARAMS).lower()
    assert "no second look" in with_ho[with_ho.index("== caveats ==") :]
    assert "no second look" not in without and "hold-out: seen once" not in without
