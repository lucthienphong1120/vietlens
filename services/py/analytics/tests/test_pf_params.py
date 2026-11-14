"""pf_params.Params (T3) and the shared synthetic panel helper pf_synth.

DB-free. `Params` is the single home of every new number of the portfolio backtest (plan A2).
"""

import dataclasses
import math

import numpy as np
import pf_synth
import pytest

from horsemoon_analytics import backtest, factor_eval, factors_runner
from horsemoon_analytics.panel import FIELDS
from horsemoon_analytics.pf_params import PARAMS, Params


# --- T3: Params ---------------------------------------------------------------------------------
def test_fee_split_sums_to_round_trip_fees_and_slippage_is_per_side():
    p = Params()
    assert p.buy_fee + p.sell_fee + p.sell_tax == pytest.approx(backtest.ROUND_TRIP_FEES, abs=1e-12)
    assert p.slippage == backtest.SLIPPAGE_PER_SIDE
    assert (p.buy_fee, p.sell_fee, p.sell_tax) == (0.0015, 0.0015, 0.001)
    assert p.trading_days == backtest.TRADING_DAYS


def test_min_eval_days_equals_factors_runner_min_eval_days():
    assert PARAMS.min_eval_days == factors_runner.MIN_EVAL_DAYS == 60


def test_grid_sizes_give_32_configs_over_horizons_of_factor_eval():
    # changed in the 2026-11-12 redesign: 8 constructions x 4 (h, R) schedules replace the 27-config grid
    p = PARAMS
    constructions = len(p.grid_top_k) * len(p.grid_buffer) + len(p.grid_exclude_q) + len(p.grid_tilt_f)
    assert constructions == 8 and len(p.grid_schedule) == 4
    assert constructions * len(p.grid_schedule) == 32
    assert {h for h, _ in p.grid_schedule} <= set(factor_eval.HORIZONS)


def test_params_is_frozen_and_params_is_the_default_instance():
    assert Params() == PARAMS
    with pytest.raises(dataclasses.FrozenInstanceError):
        PARAMS.lot = 1  # type: ignore[misc]
    assert dataclasses.replace(PARAMS, lot=1).lot == 1  # tests shrink the numbers this way


def test_params_defaults_match_the_plan():
    p = PARAMS
    assert (p.trend_sessions, p.trend_sigma_ann, p.vol_sessions, p.vol_min_obs) == (60, 0.2, 20, 15)
    assert (p.corr_sessions, p.corr_min_names) == (20, 30)
    assert (p.max_factors, p.dedup_corr, p.dedup_every) == (10, 0.7, 20)
    assert (p.suitability_sessions, p.paper_suitability_sessions) == (250, 10)
    assert (p.suit_min_frac, p.suit_theta, p.min_score_weight) == (0.5, 0.01, 0.5)
    assert (p.nav0, p.lot, p.sell_lock) == (10e9, 100, 2)
    assert (p.max_adv, p.adv_sessions, p.adv_min_obs) == (0.05, 20, 10)
    assert (p.limit_tol, p.max_gross) == (0.001, 1.0)
    assert (p.min_annual_sessions, p.rf) == (60, 0.0)
    assert (p.train_sessions, p.test_sessions, p.step_sessions) == (756, 252, 252)
    assert (p.holdout_sessions, p.min_test_sessions) == (504, 120)
    assert (p.ew_rebalance, p.min_train_ir) == (20, 0.0)  # the IR choice replaced the Sharpe floor
    assert p.screen_top == 20


def test_new_construction_params_have_their_documented_defaults():
    p = PARAMS
    assert p.broad_max_weight == 0.05 == 1 / 20  # equals 1/K at K = 20
    assert p.tilt_lambda == 1.0
    assert 0 <= p.tilt_lambda < 2  # keeps every tilt weight positive
    q = dataclasses.replace(p, broad_max_weight=0.1, tilt_lambda=0.5)
    assert (q.broad_max_weight, q.tilt_lambda) == (0.1, 0.5)


# --- T3: pf_synth.make_panel ---------------------------------------------------------------------
@pytest.fixture(scope="module")
def panel():
    return pf_synth.make_panel()


def test_make_panel_shapes_fields_and_universe(panel):
    s, t = 80, 500
    assert set(panel.fields) == set(FIELDS)
    assert all(g.shape == (s, t) and np.isfinite(g).all() for g in panel.fields.values())
    assert panel.universe.shape == (s, t) and panel.universe.dtype == bool
    assert 0.85 < panel.universe.mean() < 0.95
    assert panel.bench.shape == (t,) and panel.bench_value.shape == (t,)
    assert np.isfinite(panel.bench).all()
    assert panel.bench == pytest.approx(panel.field("close").mean(axis=0) * 100)
    assert len(panel.symbols) == s and len(panel.dates) == t
    assert np.all(np.diff(panel.dates).astype(int) > 0)


def test_make_panel_is_deterministic_and_seeded():
    a, b, c = (
        pf_synth.make_panel(20, 60, seed=3),
        pf_synth.make_panel(20, 60, seed=3),
        pf_synth.make_panel(20, 60, seed=4),
    )
    assert np.array_equal(a.field("close"), b.field("close"))
    assert np.array_equal(a.universe, b.universe)
    assert not np.array_equal(a.field("close"), c.field("close"))


def test_make_panel_without_bench_has_all_nan_bench():
    p = pf_synth.make_panel(20, 60, bench=False)
    assert np.isnan(p.bench).all() and np.isnan(p.bench_value).all()


def test_make_panel_field_relations(panel):
    close, open_ = panel.field("close"), panel.field("open")
    assert np.allclose(panel.field("value"), close * panel.field("volume"))
    assert (panel.field("volume") > 0).all()
    assert np.abs(open_ / close - 1).max() < 0.05 and not np.array_equal(open_, close)
    roe = panel.field("roe")
    assert (roe == roe[0]).all() and roe[0].std() > 0  # constant across names, moves over dates
    assert np.array_equal(panel.field("fnet"), panel.fields["fnet"])


def test_make_panel_plants_a_positive_rank_ic_on_fnet_at_h5(panel):
    def mean_rank_ic(name):
        d = factor_eval.daily_ic(panel.field(name), factor_eval.forward_returns(panel, 5), panel.universe)
        return float(np.nanmean(d.rank_ic))

    planted = mean_rank_ic("fnet")
    assert 0.03 < planted < 0.3
    assert abs(mean_rank_ic("pe")) < 0.03  # pure noise
    assert math.isfinite(planted)


def test_exchanges_cycle_hose_hnx_upcom(panel):
    ex = pf_synth.exchanges(panel)
    assert len(ex) == len(panel.symbols)
    assert ex[:4] == ("HOSE", "HNX", "UPCOM", "HOSE")
    assert set(ex) == {"HOSE", "HNX", "UPCOM"}


# --- T3: pf_synth.with_changes_after -------------------------------------------------------------
def test_with_changes_after_leaves_positions_up_to_t_untouched(panel):
    t = 300
    other = pf_synth.with_changes_after(panel, t, np.random.default_rng(1))
    assert other.symbols == panel.symbols and np.array_equal(other.dates, panel.dates)
    for name in FIELDS:
        assert np.array_equal(other.field(name)[:, : t + 1], panel.field(name)[:, : t + 1]), name
        assert not np.array_equal(other.field(name)[:, t + 1 :], panel.field(name)[:, t + 1 :]), name
    assert np.array_equal(other.universe[:, : t + 1], panel.universe[:, : t + 1])
    assert np.array_equal(other.bench[: t + 1], panel.bench[: t + 1])
    assert np.array_equal(other.bench_value[: t + 1], panel.bench_value[: t + 1])
    assert not np.array_equal(other.bench[t + 1 :], panel.bench[t + 1 :])
    assert not np.array_equal(other.bench_value[t + 1 :], panel.bench_value[t + 1 :])
    assert all(np.isfinite(g).all() for g in other.fields.values())


def test_with_changes_after_does_not_mutate_the_input_and_handles_the_last_position(panel):
    before = panel.field("close").copy()
    same = pf_synth.with_changes_after(panel, panel.universe.shape[1] - 1, np.random.default_rng(2))
    assert np.array_equal(panel.field("close"), before)
    assert np.array_equal(same.field("close"), panel.field("close"))
    assert np.array_equal(same.bench, panel.bench)
