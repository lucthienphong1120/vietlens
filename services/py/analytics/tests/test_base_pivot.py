import numpy as np
import pytest

from horsemoon_analytics.base_pivot import StageInputs, classify_stage, tightness, walk_bases
from horsemoon_common.enums import Flag, Stage


def _base_series(n_pre=30, base_len=30, top=20_000, low=17_000):
    """Rise to `top`, then a flat base between `low` and top-ish."""
    rise = np.linspace(14_000, top, n_pre)
    base = np.linspace(low, top * 0.97, base_len)
    c = np.concatenate([rise, base])
    h = c * 1.005
    h[n_pre - 1] = top  # the base high H
    lo = c * 0.995
    return h, lo, c


def test_forming_base_has_pivot_one_tick_above_high():
    h, lo, c = _base_series()
    vr = np.full(len(c), 1.0)
    states = walk_bases(h, lo, c, vr, "HOSE")
    last = states[-1]
    assert last is not None and last.status == "forming"
    assert last.pivot == 20_050  # 20,000 + 50đ tick on HOSE
    assert 0 < last.depth <= 0.35


def test_breakout_then_failure_lifecycle():
    h, lo, c = _base_series()
    # Session t: close above pivot with 2× volume, then collapse > 2% below pivot within 10 sessions.
    c = np.concatenate([c, [20_400, 20_300, 19_500]])
    h = np.concatenate([h, [20_450, 20_450, 20_300]])
    lo = np.concatenate([lo, [20_000, 20_200, 19_400]])
    vr = np.full(len(c), 1.0)
    vr[-3] = 2.0
    states = walk_bases(h, lo, c, vr, "HOSE")
    bo = states[-3]
    assert bo.status == "broken_out" and bo.s_bo == 0 and bo.bo_vol_ratio == pytest.approx(2.0)
    assert states[-2].status == "broken_out" and states[-2].s_bo == 1
    assert states[-1].status == "failed"


def test_deep_correction_is_not_a_base():
    h, lo, c = _base_series(low=10_000)  # 50% deep
    states = walk_bases(h, lo, c, np.ones(len(c)), "HOSE")
    assert states[-1] is None or states[-1].status != "forming"


def test_tightness_last_10_sessions():
    h = np.array([100.0] * 20 + [110.0] * 10)
    lo = np.array([90.0] * 20 + [99.0] * 10)
    assert tightness(h, lo, len(h) - 1) == pytest.approx((110 - 99) / 110)


def _si(**kw):
    base = dict(
        close=100.0,
        ma50=95.0,
        ma200=90.0,
        ma50_slope10=0.01,
        base_valid=True,
        base_status="forming",
        pivot=100.0,
        pivot_dist=0.0,
        s_bo=None,
        bo_vol_ratio=None,
        failed_recent=False,
        rs_rating=60.0,
        rs_mom=60.0,
        short_history=False,
    )
    base.update(kw)
    return StageInputs(**base)


@pytest.mark.parametrize(
    ("kw", "stage", "flags"),
    [
        (dict(close=80, ma50=85, ma200=90), Stage.DOWNTREND, set()),
        (dict(failed_recent=True, close=90, ma50=95), Stage.WEAKENING, {Flag.FAILED_BREAKOUT}),
        (dict(failed_recent=True, close=99, ma50=95), Stage.SIDEWAYS, {Flag.FAILED_BREAKOUT}),
        (dict(rs_rating=29, rs_mom=81, pivot_dist=0.024), Stage.BASE_EARLY, set()),
        (dict(pivot_dist=0.03, s_bo=2, bo_vol_ratio=1.8, base_status="broken_out"), Stage.BREAKOUT, set()),
        (
            dict(pivot_dist=0.03, s_bo=2, bo_vol_ratio=1.1, base_status="broken_out"),
            Stage.NEAR_PIVOT,
            {Flag.UNCONFIRMED_BREAKOUT},
        ),
        (
            dict(close=108, pivot_dist=0.08, s_bo=3, bo_vol_ratio=1.8, base_status="broken_out"),
            Stage.EXTENDED,
            set(),
        ),
        (
            dict(close=103, pivot_dist=0.03, s_bo=12, bo_vol_ratio=1.8, base_status="broken_out"),
            Stage.EXTENDED,
            set(),
        ),
        (
            dict(base_valid=False, pivot=None, pivot_dist=None, close=90, ma50=95, ma50_slope10=-0.01),
            Stage.WEAKENING,
            set(),
        ),
        (dict(pivot_dist=-0.03), Stage.NEAR_PIVOT, set()),
        (dict(pivot_dist=-0.10), Stage.SIDEWAYS, set()),
        (dict(base_valid=False, pivot=None, pivot_dist=None), Stage.SIDEWAYS, set()),
    ],
)
def test_stage_table_rows(kw, stage, flags):
    got, got_flags = classify_stage(_si(**kw))
    assert got is stage
    assert set(got_flags) == flags


def test_short_history_skips_ma200_rule_and_flags():
    got, flags = classify_stage(
        _si(
            close=80,
            ma50=85,
            ma200=None,
            short_history=True,
            ma50_slope10=-0.01,
            base_valid=False,
            pivot=None,
            pivot_dist=None,
        )
    )
    assert got is Stage.WEAKENING
    assert Flag.SHORT_HISTORY in flags


def test_broken_out_base_invalidated_below_base_low():  # review F1
    h, lo, c = _base_series()
    n_bo = 15
    run = np.linspace(20_400, 23_000, n_bo)
    crash = np.full(5, 15_000.0)  # far below base_low (~16.9k), after the 10-session failure window
    c = np.concatenate([c, run, crash])
    h = np.concatenate([h, run * 1.005, crash * 1.005])
    lo = np.concatenate([lo, run * 0.995, crash * 0.995])
    vr = np.full(len(c), 1.0)
    vr[len(c) - n_bo - 5] = 2.0
    states = walk_bases(h, lo, c, vr, "HOSE")
    assert states[len(c) - 6].status == "broken_out"
    last = states[-1]
    assert last is None or not last.valid
