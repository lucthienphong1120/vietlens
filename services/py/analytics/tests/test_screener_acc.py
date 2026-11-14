"""T4 — accumulation box measurements (docs/14 §2). Numbers worked out by hand next to each assertion.

Signature decisions (same as test_screener_perf / _bounce):
- `accumulation(b: Bars, t: int, exchange: str) -> dict`; `b` is the symbol's Bars (oldest -> newest), `t`
the scored bar.
- Conventions pinned here (from the prototype's scrMetrics, which docs/14 follows):
  box bars = b[t-N+1 .. t]; ER = |C_t - C_{t-N}| / sum_{i=t-N+1..t} |C_i - C_{i-1}|;
  volBoost = mean V over the box / mean V over the 60 bars b[t-N-59 .. t-N] (needs t-N >= 59);
  pre60 = C_{t-N} / C_{t-N-60} - 1 (needs t-N >= 60); a failed break at box bar i looks at b[i-10 .. i-1];
  up-volume / down-volume = V of bars with C_i > C_{i-1} / C_i < C_{i-1}.
- `box_from` is a `datetime.date`; `fails` is {"up": [iso dates], "dn": [iso dates]}; ratios are decimals;
prices int đồng.
- Every fixture has >= 10 bars before the box (a shorter lookback at the series start is unspecified).
- chk_* are Python bools, numbers are Python floats / ints (they go straight into psycopg).
- Bars are built so the box is delimited by one "wild" bar (h = 20000) just before it: the box can't grow
past it.
"""

from __future__ import annotations

import datetime as dt

import numpy as np
import pytest

from horsemoon_analytics.pipeline import Bars
from horsemoon_analytics.screener import accumulation

START = np.datetime64("2026-01-05")
WILD = (10_000, 20_000, 9_000, 1_000)  # (c, h, l, v): any window containing it is wider than 12%


def build(rows):
    """rows: (c, h, l, v) tuples, oldest first, on consecutive calendar days from START."""
    a = np.asarray(rows, dtype=float)
    n = len(a)
    return Bars(
        d=START + np.arange(n),
        o=a[:, 0].copy(),
        h=a[:, 1],
        l=a[:, 2],
        c=a[:, 0],
        v=a[:, 3],
        value=a[:, 0] * a[:, 3],
    )


def acc(rows, exchange="HOSE"):
    b = build(rows)
    return b, accumulation(b, len(rows) - 1, exchange)


def day(b, i):
    return b.d[i].astype("datetime64[D]").astype(dt.date)


def alt_bar(k, v=1_000):
    c = 10_100 + 100 * (k % 2)
    return (c, c + 50, c - 50, v)


def test_box_picks_largest_n_within_width():
    pre = [(10_000, 10_100, 9_900, 1_000)] * 29 + [(10_000, 12_000, 9_900, 1_000)]  # idx 29 breaks N = 71
    rows = pre + [alt_bar(k) for k in range(70)]  # idx 30..99
    b, out = acc(rows)
    # N = 70: HH = 10250, LL = 10050 -> 200/10050 = 1.99%; N = 71 adds h = 12000 -> 19% > 12%
    assert out["box_n"] == 70
    assert (out["box_hh"], out["box_ll"]) == (10_250, 10_050)
    assert out["box_width"] == pytest.approx(200 / 10_050)
    assert out["box_from"] == day(b, 30)
    assert out["chk_box"] is True


def test_box_n_is_capped_at_120():
    rows = [alt_bar(k) for k in range(150)]  # every window is a 2% box
    b, out = acc(rows)
    assert out["box_n"] == 120
    assert out["box_from"] == day(b, 30)  # 149 - 120 + 1
    assert out["chk_box"] is True


def test_box_width_boundary_is_inclusive_12pct():
    def spike(h_spike):
        rows = [alt_bar(k) for k in range(25)]
        rows = [
            (c, c, c, v) for (c, _, _, v) in rows
        ]  # h = l = c: HH/LL come from the spike and the 10000 low
        rows[10] = (10_100, h_spike, 10_100, 1_000)
        rows[8] = (10_000, 10_000, 10_000, 1_000)  # LL = 10000, inside the last 20 sessions
        return acc([WILD] * 10 + rows)

    _, out = spike(11_200)  # (11200 - 10000)/10000 = 0.12 exactly -> still a box, N = 25
    assert out["box_n"] == 25 and out["chk_box"] is True
    _, out = spike(11_201)  # 12.01%: the spike sits in the last 20 sessions, so no N >= 20 qualifies
    assert out["chk_box"] is False


def test_no_box_measures_20_sessions_and_fails_box_check():
    # last 20 bars alternate 10000 / 12000 (h = l = c) -> 20% wide at every N >= 20; older bars (h =
    # 50000) must not count
    rows = [(10_000, 50_000, 9_000, 1_000)] * 10
    rows += [(12_000 if i % 2 else 10_000,) * 3 + (1_000,) for i in range(10, 30)]
    b, out = acc(rows)
    assert out["chk_box"] is False
    assert out["box_n"] == 20  # measured over the last 20 sessions
    assert (out["box_hh"], out["box_ll"]) == (12_000, 10_000)
    assert out["box_width"] == pytest.approx(0.2)  # 2000/10000
    assert out["box_from"] == day(b, 10)  # 29 - 20 + 1


def pattern_rows():
    """81 bars, t = 80. Pre-box idx 0..60 (idx 60 is wild: h = 12000); box = idx 61..80, N = 20.

    Box closes by k = idx-61: k%4 -> 10200, 10300, 10200, 10100; the last bar (k = 19) is 10200 (flat vs
    k = 18).
    up bars (C_i > C_{i-1}): k%4 in {0,1}, k <= 17 -> 10 bars, V 3000, h = c+50, l = c-150
    down bars (C_i < C_{i-1}): k%4 in {2,3}, k <= 18 -> 9 bars, V 1500, h = c+150, l = c-50
    flat bar k = 19: V 2000, h = l = c.
    """
    rows = [(10_000, 10_050, 9_950, 99_999)]  # idx 0: outside the 60-bar pre-box window (idx 1..60)
    rows += [(10_000, 10_050, 9_950, 1_000)] * 59  # idx 1..59
    rows.append((10_100, 12_000, 9_950, 1_000))  # idx 60 = t - N: C_{t-N} = 10100, breaks N = 21
    cycle = [10_200, 10_300, 10_200, 10_100]
    for k in range(20):
        c = cycle[k % 4]
        if k == 19:
            rows.append((10_200, 10_200, 10_200, 2_000))
        elif k % 4 in (0, 1):
            rows.append((c, c + 50, c - 150, 3_000))
        else:
            rows.append((c, c + 150, c - 50, 1_500))
    assert len(rows) == 81
    return rows


def test_er_volboost_cmf_udv_hand_numbers():
    b, out = acc(pattern_rows())
    assert out["box_n"] == 20 and out["box_from"] == day(b, 61)
    # highs: 10350 at k%4 in {1, 2}; lows: 10050 at c = 10200 (up) and c = 10100 (down)
    assert (out["box_hh"], out["box_ll"]) == (10_350, 10_050)
    assert out["box_width"] == pytest.approx(300 / 10_050)
    # ER: |C_80 - C_60| = |10200 - 10100| = 100; path = 19 steps of 100 + one 0 step = 1900 -> 0.0526316
    assert out["er"] == pytest.approx(100 / 1_900)
    # volBoost: box mean V = (10*3000 + 9*1500 + 2000)/20 = 2275; pre-box idx 1..60 all 1000 (idx 0 =
    # 99999 is outside)
    assert out["vol_boost"] == pytest.approx(2.275)
    # CMF: up term (150-50)/200 = +0.5, down term (50-150)/200 = -0.5; flat bar skipped
    #   (10*3000*0.5 - 9*1500*0.5) / (45500) = 8250/45500 = 0.1813187
    assert out["cmf"] == pytest.approx(8_250 / 45_500)
    # up volume 30000 / down volume 13500
    assert out["udv"] == pytest.approx(30_000 / 13_500)
    assert out["pre60"] == pytest.approx(0.01)  # C_60 / C_0 - 1 = 10100/10000 - 1
    assert out["fails"] == {"up": [], "dn": []}  # window highs/lows are never pierced
    assert out["trig_up"] == 10_400  # 10350 + one 50đ tick (HOSE, 10000 <= price < 50000)
    assert (out["chk_box"], out["chk_er"], out["chk_vol"], out["chk_fails"]) == (True, True, True, False)


def flat_rows(flat_at=()):
    """10 wild bars + 20 box bars: c = 10000 + 10k, h = c, l = c - 100 (CMF term +1), V 2000; bars in
    flat_at have h = l = c."""
    rows = [WILD] * 10
    for k in range(20):
        c = 10_000 + 10 * k
        rows.append((c, c, c, 2_000) if k in flat_at else (c, c, c - 100, 2_000))
    return rows


def test_flat_bar_cmf_term_skipped():
    _, out = acc(flat_rows(flat_at=(3, 7, 11, 15)))
    # 16 bars with term +1 and V 2000; 4 flat bars add 0 to the numerator but keep their 2000 in the volume:
    # (16*2000) / (20*2000) = 0.8. Dropping their volume would give 1.0.
    assert out["box_n"] == 20
    assert out["cmf"] == pytest.approx(0.8)
    _, out = acc(flat_rows())
    assert out["cmf"] == pytest.approx(1.0)


def test_udv_null_without_down_volume():
    _, out = acc(flat_rows())  # closes rise every session: no down volume
    assert out["udv"] is None  # never 0 and never a division error


def pre_rows(n_pre, v_box=2_000):
    rows = [(8_000, 8_050, 7_950, 1_000)] + [(10_000, 10_050, 9_950, 1_000)] * (n_pre - 1)
    rows[-1] = WILD  # the last pre-box bar breaks the box at N = 26
    return rows + [alt_bar(k, v_box) for k in range(25)]


def test_volboost_null_without_60_pre_box_sessions():
    # 59 bars before the box: not enough for the 60-bar baseline -> None, check false (flagged, never 0)
    _, out = acc(pre_rows(59))
    assert out["box_n"] == 25
    assert out["vol_boost"] is None and out["chk_vol"] is False
    assert out["pre60"] is None
    # exactly 60: baseline = 60 bars of 1000 vs box 2000 -> 2.0; pre60 still needs C_{t-N-60} = one
    # more bar back
    _, out = acc(pre_rows(60))
    assert out["vol_boost"] == pytest.approx(2.0) and out["chk_vol"] is True
    assert out["pre60"] is None
    # 61 bars before: pre60 = C_60 / C_0 - 1 = 10000/8000 - 1 = 0.25
    _, out = acc(pre_rows(61))
    assert out["vol_boost"] == pytest.approx(2.0)
    assert out["pre60"] == pytest.approx(0.25)


def fail_rows(overrides):
    rows = [(10_000, 10_100, 9_900, 1_000)] * 19 + [WILD] + [(10_000, 10_100, 9_900, 1_000)] * 40
    for i, r in overrides.items():
        rows[i] = r
    return rows


UP34 = (10_050, 10_300, 9_900, 1_000)  # h pierces the 10-bar high (10100) but closes back under it
DN41 = (9_950, 10_100, 9_700, 1_000)  # l pierces the 10-bar low (9900) but closes back over it
UP47 = (10_080, 10_250, 9_900, 1_000)
BREAKOUT55 = (10_450, 10_500, 9_900, 1_000)  # pierces and closes above: a real breakout, not a failure


def test_failed_breaks_both_sides_with_dates():
    b, out = acc(fail_rows({34: UP34, 41: DN41, 47: UP47, 55: BREAKOUT55}))
    assert out["box_n"] == 40 and out["box_from"] == day(b, 20)  # HH 10500, LL 9700 -> 8.2%
    # idx 34 -> 2026-02-08, idx 41 -> 2026-02-15, idx 47 -> 2026-02-21 (START = 2026-01-05, +1 day per bar)
    assert out["fails"] == {"up": ["2026-02-08", "2026-02-21"], "dn": ["2026-02-15"]}
    assert out["chk_fails"] is True  # up >= 1, dn >= 1, total 3


def test_fails_check_needs_both_sides_and_three_in_total():
    # only up failures: total 2 and no down side
    _, out = acc(fail_rows({34: UP34, 47: UP47}))
    assert out["fails"]["dn"] == [] and len(out["fails"]["up"]) == 2
    assert out["chk_fails"] is False
    # one each: both sides present but total 2 < 3
    _, out = acc(fail_rows({34: UP34, 41: DN41}))
    assert len(out["fails"]["up"]) == 1 and len(out["fails"]["dn"]) == 1
    assert out["chk_fails"] is False


@pytest.mark.parametrize(
    ("hh", "ll", "exchange", "trig"),
    [
        (9_500, 9_300, "HOSE", 9_510),  # HOSE below 10000: 10đ tick
        (10_000, 9_800, "HOSE", 10_050),  # 10000..49950: 50đ
        (10_350, 10_000, "HOSE", 10_400),
        (49_950, 49_000, "HOSE", 50_000),
        (52_300, 51_000, "HOSE", 52_400),  # from 50000: 100đ
        (9_500, 9_300, "HNX", 9_600),  # HNX / UPCOM: always 100đ
        (9_500, 9_300, "UPCOM", 9_600),
    ],
)
def test_trigger_is_box_high_plus_one_tick(hh, ll, exchange, trig):
    mid = (hh + ll) // 2
    wild = (mid, 3 * hh, ll, 1_000)
    box = [
        (ll if k % 2 == 0 else hh, hh, ll, 1_000) for k in range(25)
    ]  # closes bounce between the box edges
    _, out = acc([wild] * 10 + box, exchange)
    assert out["box_n"] == 25
    assert out["box_hh"] == hh
    assert out["trig_up"] == trig


@pytest.mark.parametrize("n_bars", [1, 2, 20])
def test_short_history_gives_no_box_and_no_crash(n_bars):
    # backfill regression (2026-11-09): a symbol with < 21 bars on an early window day crashed with
    # IndexError. With fewer than N_MIN + 1 bars (20 sessions plus C_{t-N}) nothing is computable.
    _, out = acc([(10_000, 10_050, 9_950, 1_000)] * n_bars)
    assert out["chk_box"] is False and out["chk_er"] is False
    assert out["chk_vol"] is False and out["chk_fails"] is False
    assert out["box_n"] is None and out["box_hh"] is None and out["er"] is None
    assert out["fails"] is None and out["trig_up"] is None
