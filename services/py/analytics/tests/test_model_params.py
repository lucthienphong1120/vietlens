import pytest

from horsemoon_analytics.model_params import get


def test_model_params_loads_every_section():
    assert get("base.min_len") == 15
    assert get("base.max_depth") == pytest.approx(0.35)
    assert get("bo.vol_min") == pytest.approx(1.4)
    assert get("dd.window") == 25
    assert get("ftd.min_day") == 4
    assert get("liq.min_value") == 5_000_000_000
    assert get("sl.max_pct.base_early") == pytest.approx(0.10)
    assert get("verdict.early_min.downtrend") is None
    assert get("verdict.hysteresis") == 3
    assert get("flow.window_short") == 5
    assert get("flow.window_long") == 20
    assert get("rrg.hysteresis") == pytest.approx(0.5)


def test_default_weights_sum_to_one():
    assert sum(get("weights.default").values()) == pytest.approx(1.0)
