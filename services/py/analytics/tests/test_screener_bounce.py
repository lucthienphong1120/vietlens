"""T5 — dip, bounce, supports and bounce strength (docs/14 §3). Numbers worked out by hand next to each
assertion.

Signature decisions (same as test_screener_perf / _acc):
- `bounce(b: Bars, ind: dict, t: int) -> dict`; `ind` = per-symbol arrays aligned to `b` (as
`indicators.compute_symbol`
  returns): "atr14", "ma50", "ma200" are read at index t; NaN = not available. The tests build `ind` by
  hand with a
  constant ATR so the arithmetic stays visible; one test feeds the real `compute_symbol` output.
- Period n needs n bars (t-n+1 >= 0), else dip/bounce/pos for n are None.
- Swing low: b.l[i] <= min(b.l[i-3 .. i+3]) with a FULL window (3 <= i <= t-3), i >= t-120. Ties count as
swings.
  Lows sorted ascending, merged while `low - zone_max <= ATR14`; zone level = mean of its lows (int đồng),
  touches = count.
- Supports = swing zones + MA50 + MA200 (NaN ignored). The nearest support is the highest level <= C_t;
  sup_kind is "swing" | "ma50" | "ma200"; sup_touches is None for an MA; sup_dist = (C - level) / ATR14.
- min_l5 = min of the last 5 lows; b_strength = (C - min_l5) / ATR14 only when |min_l5 - level| <= 0.5 ATR
for some
  support (swing zone, MA50 or MA200, above or below C), else None. close_loc = (C-L)/(H-L), None when H == L.
- Output keys: dip5/21/63, bounce5/21/63, pos5/21/63 (decimals), swings [{"level","touches"}] ascending,
sup_*, min_l5,
  b_strength, close_loc.
"""

from __future__ import annotations

import numpy as np
import pytest
from horsemoon_analytics.screener import bounce

from horsemoon_analytics.indicators import compute_symbol
from horsemoon_analytics.pipeline import Bars

START = np.datetime64("2026-01-05")
NAN = float("nan")


def build(rows):
    a = np.asarray(rows, dtype=float)  # (c, h, l)
    n = len(a)
    v = np.full(n, 1_000_000.0)
    return Bars(
        d=START + np.arange(n), o=a[:, 0].copy(), h=a[:, 1], l=a[:, 2], c=a[:, 0], v=v, value=a[:, 0] * v
    )


def make_ind(n, *, atr=100.0, ma50=NAN, ma200=NAN):
    return {"atr14": np.full(n, atr), "ma50": np.full(n, ma50), "ma200": np.full(n, ma200)}


def swing_series(n, dips=None, over=None):
    """Strictly falling lows (12000 - 10 i) so that no bar is a swing low by itself; `dips` {i: low} are
    the swing lows.

    c = base low + 100, h = base low + 200. `over` {i: (c, h, l)} replaces whole bars (used on the last bars).
    """
    rows = [(12_000 - 10 * i + 100, 12_000 - 10 * i + 200, 12_000 - 10 * i) for i in range(n)]
    for i, low in (dips or {}).items():
        c, h, _ = rows[i]
        rows[i] = (c, h, low)
    for i, r in (over or {}).items():
        rows[i] = r
    return build(rows)


# swing lows at 9000 / 9090 / 9180 (a chain), 7000 (alone), 8000 / 8050 (a pair), 8600 (alone); ATR14 = 100
DIPS = {8: 9_000, 16: 9_090, 24: 9_180, 32: 7_000, 40: 8_000, 48: 8_050, 54: 8_600}


def test_dip_bounce_pos_by_period():
    rows = [(10_000, 10_100, 9_900)] * 70
    rows[6] = (10_000, 15_000, 1_000)  # outside every window
    rows[10] = (10_000, 12_000, 9_900)  # HH63
    rows[20] = (10_000, 10_100, 8_000)  # LL63
    rows[48] = (10_000, 11_800, 8_500)  # outside the 21-bar window (49..69)
    rows[55] = (10_000, 11_000, 9_900)  # HH21
    rows[60] = (10_000, 10_100, 8_800)  # LL21
    rows[64] = (10_000, 10_900, 8_850)  # inside 21, outside 5
    rows[66] = (10_000, 10_200, 9_900)  # HH5
    rows[68] = (9_500, 9_800, 9_400)
    rows[69] = (9_000, 9_100, 8_900)  # t: C = 9000, LL5 = 8900
    b = build(rows)
    out = bounce(b, make_ind(70), 69)
    # n = 5: HH 10200, LL 8900
    assert out["dip5"] == pytest.approx(9_000 / 10_200 - 1)  # -0.1176471
    assert out["bounce5"] == pytest.approx(9_000 / 8_900 - 1)  # 0.0112360
    assert out["pos5"] == pytest.approx(100 / 1_300)  # (9000-8900)/(10200-8900) = 0.0769231
    # n = 21: HH 11000, LL 8800
    assert out["dip21"] == pytest.approx(9_000 / 11_000 - 1)  # -0.1818182
    assert out["bounce21"] == pytest.approx(9_000 / 8_800 - 1)  # 0.0227273
    assert out["pos21"] == pytest.approx(200 / 2_200)  # 0.0909091
    # n = 63 (idx 7..69): HH 12000, LL 8000
    assert out["dip63"] == pytest.approx(-0.25)  # 9000/12000 - 1
    assert out["bounce63"] == pytest.approx(0.125)  # 9000/8000 - 1
    assert out["pos63"] == pytest.approx(0.25)  # 1000/4000
    assert out["min_l5"] == 8_900
    assert out["close_loc"] == pytest.approx(0.5)  # (9000-8900)/(9100-8900)


def test_period_needs_n_bars_and_flat_range_has_no_position():
    # 30 bars: 63 is not available -> None (not 0); 21 is
    b = build([(10_000, 10_100, 9_900)] * 30)
    out = bounce(b, make_ind(30), 29)
    assert out["dip63"] is None and out["bounce63"] is None and out["pos63"] is None
    assert out["dip21"] == pytest.approx(10_000 / 10_100 - 1)
    assert out["bounce21"] == pytest.approx(10_000 / 9_900 - 1)
    # HH == LL: dip / bounce are 0, the position inside a zero-width range is undefined -> None
    b = build([(10_000, 10_000, 10_000)] * 70)
    out = bounce(b, make_ind(70), 69)
    assert out["dip5"] == pytest.approx(0.0) and out["bounce63"] == pytest.approx(0.0)
    assert out["pos5"] is None and out["pos21"] is None and out["pos63"] is None


def levels(out):
    return [(s["level"], s["touches"]) for s in out["swings"]]


def test_swing_lows_cluster_within_one_atr():
    b = swing_series(60, DIPS)
    out = bounce(b, make_ind(60), 59)
    # sorted: 7000 | 8000, 8050 (gap 50 <= 100 -> mean 8025) | 8600 (gap 550) | 9000, 9090, 9180 (gaps
    # 90, 90 against the
    # zone's last low, although 9180 is 180 > ATR from 9000 -> one zone, mean 9090, 3 touches)
    assert levels(out) == [(7_000, 1), (8_025, 2), (8_600, 1), (9_090, 3)]
    assert all(isinstance(s["level"], int) for s in out["swings"])
    # the cluster threshold is the ATR14 of the day: with ATR 40 only the 50-wide pairs stay apart
    out = bounce(b, make_ind(60, atr=40.0), 59)
    assert levels(out) == [(7_000, 1), (8_000, 1), (8_050, 1), (8_600, 1), (9_000, 1), (9_090, 1), (9_180, 1)]


def test_swing_window_is_last_120_bars_with_three_bars_each_side():
    # t = 139: candidates are i in [19, 136]; 12 is too old, 19 is the first allowed, 136 is the last allowed
    b = swing_series(140, {12: 8_000, 19: 7_000, 136: 6_000})
    out = bounce(b, make_ind(140), 139)
    assert levels(out) == [(6_000, 1), (7_000, 1)]
    # a dip on the third-last bar has no 3 bars to its right: not a swing yet
    b = swing_series(140, {137: 5_000})
    assert bounce(b, make_ind(140), 139)["swings"] == []


def test_nearest_support_below_close_includes_ma50_ma200():
    b = swing_series(60, DIPS)  # C_t = 12000 - 590 + 100 = 11510, every swing zone is below it
    n = 60

    def nearest(**kw):
        return bounce(b, make_ind(n, **kw), 59)

    out = nearest()
    assert (out["sup_level"], out["sup_kind"], out["sup_touches"]) == (9_090, "swing", 3)
    assert out["sup_dist"] == pytest.approx(24.2)  # (11510 - 9090)/100
    out = nearest(ma50=10_500.0, ma200=9_000.0)  # MA50 is the highest level under C
    assert (out["sup_level"], out["sup_kind"], out["sup_touches"]) == (10_500, "ma50", None)
    assert out["sup_dist"] == pytest.approx(10.1)  # 1010/100
    out = nearest(ma50=12_000.0, ma200=11_000.0)  # MA50 is above the close: not a support; MA200 is
    assert (out["sup_level"], out["sup_kind"], out["sup_touches"]) == (11_000, "ma200", None)
    assert out["sup_dist"] == pytest.approx(5.1)  # 510/100


def test_no_support_below_close_gives_nulls():
    b = swing_series(60)  # falling lows: no swing; MAs unavailable
    out = bounce(b, make_ind(60), 59)
    assert out["swings"] == []
    assert out["sup_level"] is None and out["sup_kind"] is None
    assert out["sup_touches"] is None and out["sup_dist"] is None
    assert out["b_strength"] is None  # no support to be near


def last_bars(l58, c59=9_000, l59=8_750, h59=9_100):
    return {58: (8_800, 9_000, l58), 59: (c59, h59, l59)}


def test_bounce_strength_only_near_support():
    # swing zones 7000 / 8025 / 8600 / 9090; C = 9000, ATR = 100, so "near" means |min L5 - level| <= 50
    n = 60
    # min L5 = 8620 (bar 58): 20 from the 8600 zone -> strength = (9000 - 8620)/100 = 3.8
    b = swing_series(n, DIPS, last_bars(8_620))
    out = bounce(b, make_ind(n), 59)
    assert out["min_l5"] == 8_620
    assert out["b_strength"] == pytest.approx(3.8)
    assert (out["sup_level"], out["sup_kind"], out["sup_touches"]) == (8_600, "swing", 1)  # 9090 is above C
    assert out["sup_dist"] == pytest.approx(4.0)  # (9000 - 8600)/100
    assert out["close_loc"] == pytest.approx(250 / 350)  # (9000-8750)/(9100-8750)
    # exactly 0.5 ATR away counts (<=): min L5 = 8650 -> strength 3.5
    out = bounce(swing_series(n, DIPS, last_bars(8_650)), make_ind(n), 59)
    assert out["b_strength"] == pytest.approx(3.5)
    # 100 away from 8600 and 390 from 9090: not near any support -> NULL (min_l5 is still reported)
    out = bounce(swing_series(n, DIPS, last_bars(8_700)), make_ind(n), 59)
    assert out["min_l5"] == 8_700
    assert out["b_strength"] is None


def test_bounce_strength_counts_moving_averages_as_support():
    n = 60
    b = swing_series(n, DIPS, last_bars(8_700))  # min L5 = 8700: far from every swing zone
    out = bounce(b, make_ind(n, ma200=8_710.0), 59)  # but 10 away from MA200
    assert out["b_strength"] == pytest.approx(3.0)  # (9000 - 8700)/100
    assert (out["sup_level"], out["sup_kind"]) == (
        8_710,
        "ma200",
    )  # and MA200 is now the nearest support under C
    out = bounce(b, make_ind(n, ma50=8_740.0), 59)  # 40 away from MA50
    assert out["b_strength"] == pytest.approx(3.0)
    assert out["sup_kind"] == "ma50"


def test_close_loc_null_on_flat_bar():
    rows = [(10_000, 10_100, 9_900)] * 29
    # limit-up bar: close at the high -> 1.0
    out = bounce(build([*rows, (10_700, 10_700, 10_300)]), make_ind(30), 29)
    assert out["close_loc"] == pytest.approx(1.0)
    # close at the low is a real 0.0, not a missing value
    out = bounce(build([*rows, (9_900, 10_000, 9_900)]), make_ind(30), 29)
    assert out["close_loc"] == 0.0
    # H == L (locked bar): undefined -> None
    out = bounce(build([*rows, (10_700, 10_700, 10_700)]), make_ind(30), 29)
    assert out["close_loc"] is None


def test_atr_matches_indicators_wilder_hand_value():
    # falling-low series without dips: every true range is 200 (h-l = 200, |h-prev c| = 90, |l-prev c| = 110),
    # so Wilder ATR14 = 200 from bar 13 on. The module must read it from ind (indicators.py), not re-
    # derive it.
    n = 40
    b = swing_series(n)
    ind = compute_symbol(h=b.h, l=b.l, c=b.c, v=b.v, value=b.value)
    assert ind["atr14"][n - 1] == pytest.approx(200.0)
    ind["ma200"] = np.full(n, 11_000.0)  # C_t = 12000 - 390 + 100 = 11710
    out = bounce(b, ind, n - 1)
    assert out["sup_kind"] == "ma200" and out["sup_level"] == 11_000
    assert out["sup_dist"] == pytest.approx(3.55)  # (11710 - 11000)/200
    # a different ATR in ind changes the distance: it is read from the array at t
    ind["atr14"] = np.full(n, 100.0)
    assert bounce(b, ind, n - 1)["sup_dist"] == pytest.approx(7.1)
