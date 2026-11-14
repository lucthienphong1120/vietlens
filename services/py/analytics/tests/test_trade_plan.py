import pytest

from horsemoon_analytics.trade_plan import build_plan, plan_rows
from horsemoon_common.enums import Stage


def _plan(stage=Stage.BREAKOUT, **kw):
    args = dict(
        stage=stage,
        close=34_850,
        pivot=33_200,
        ma20=32_860,
        atr14=380,
        low10=33_000,
        high252=60_000,
        exchange="HOSE",
        regime_mult=1.0,
    )
    args.update(kw)
    return build_plan(**args)


def test_no_plan_for_sideways_weakening_downtrend():
    for st in (Stage.SIDEWAYS, Stage.WEAKENING, Stage.DOWNTREND):
        assert _plan(stage=st) is None


def test_breakout_zone_entry_and_sl_clamp():
    p = _plan()
    assert p.lo == 33_200 and p.hi == 34_850  # pivot × 1.05 = 34,860 → rounded down 34,850
    assert p.trig == p.lo
    assert p.entry == 34_850  # clamp(close, trig, hi)
    assert 0.03 <= p.sl_pct <= 0.08 + 1e-9
    assert p.sl % 50 == 0 and p.sl < p.entry
    assert p.tp1 == pytest.approx(p.entry + 2.5 * (p.entry - p.sl), abs=50)
    assert p.rr == pytest.approx((p.tp1 - p.entry) / (p.entry - p.sl))
    assert p.weight == pytest.approx(min(0.01 / p.sl_pct, 0.20))


def test_near_pivot_trigger_above_low_and_entry_floor():
    p = _plan(stage=Stage.NEAR_PIVOT, close=32_500)
    assert p.trig == pytest.approx(p.lo * 1.01, abs=50)
    assert p.entry == p.trig  # price below trigger → E = trigger


def test_base_early_allows_10pct_stop():
    p = _plan(stage=Stage.BASE_EARLY, close=33_300, low10=28_000, atr14=3_000)
    assert p.sl_pct == pytest.approx(0.10, abs=0.005)
    assert p.tp1 == pytest.approx(p.entry + 3.0 * (p.entry - p.sl), abs=50)


def test_extended_zone_around_ma20():
    p = _plan(stage=Stage.EXTENDED, close=40_000)
    assert p.lo == pytest.approx(32_860 - 190, abs=50) and p.hi == pytest.approx(32_860 + 190, abs=50)
    assert p.entry == p.hi


def test_resistance_caps_tp1():
    p0 = _plan()
    r = p0.entry - p0.sl
    res = p0.entry + 2 * r
    p = _plan(high252=res)
    assert p.tp1 == pytest.approx(res, abs=50)


def test_display_rows_match_seed_shape():
    rows = plan_rows(_plan())
    assert [r["label"] for r in rows] == [
        "Vùng mua",
        "Dừng lỗ",
        "Mục tiêu 1",
        "Mục tiêu 2",
        "Tỷ lệ R:R",
        "Tỷ trọng gợi ý",
    ]
    assert rows[0]["value"] == "33.20 – 34.85"
    assert rows[1]["value"].startswith(f"{_plan().sl / 1000:.2f}-")
    assert rows[2]["value"].endswith("%") and "+" in rows[2]["value"]
    assert rows[4]["value"].startswith("1 : ")
    assert rows[5]["value"].endswith("% vốn")


def test_unknown_regime_shows_no_weight():
    p = _plan(regime_mult=None)
    assert p.weight is None
    assert plan_rows(p)[5]["value"] == "—"
