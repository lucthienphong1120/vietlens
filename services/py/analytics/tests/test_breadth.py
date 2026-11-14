import pytest

from horsemoon_analytics.breadth import BreadthItem, breadth_day


def test_breadth_counts_per_exchange_and_all():
    items = [
        BreadthItem(
            "HOSE", close=10_700, prev_close=10_000, ma50=10_000, prior_high252=10_500, prior_low252=8_000
        ),
        BreadthItem(
            "HOSE", close=9_300, prev_close=10_000, ma50=9_500, prior_high252=12_000, prior_low252=9_400
        ),
        BreadthItem("HNX", close=10_000, prev_close=10_000, ma50=None, prior_high252=None, prior_low252=None),
        BreadthItem(
            "UPCOM", close=11_000, prev_close=10_000, ma50=10_500, prior_high252=12_000, prior_low252=8_000
        ),
    ]
    out = breadth_day(items)
    hose = out["HOSE"]
    assert (hose["adv"], hose["dec"], hose["unch"], hose["ceil"], hose["floor"]) == (1, 1, 0, 1, 1)
    assert (hose["new_high"], hose["new_low"]) == (1, 1)
    assert hose["above_ma50"] == 50.0
    total = out["ALL"]
    assert (total["adv"], total["dec"], total["unch"]) == (2, 1, 1)
    assert total["ceil"] == 1  # UPCOM +10% is below its 15% band
    assert total["above_ma50"] == pytest.approx(2 / 3 * 100)  # symbols without MA50 are left out
