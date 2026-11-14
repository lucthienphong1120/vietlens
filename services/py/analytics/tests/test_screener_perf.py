"""T3 — period returns, next-session anchors, liquidity and the ceiling/floor lock proxy (docs/14 §0.2, §1).

Signature decisions shared by test_screener_perf / _acc / _bounce (the coder implements to these):
- `b` is the symbol's `pipeline.Bars` (float arrays, oldest -> newest, `d` is datetime64[D]); `t` indexes `b`.
- `cal` is the market calendar `np.ndarray[datetime64[D]]` (the union of bar dates `compute()` builds);
  `J` is the position of `b.d[t]` in `cal` (`cal[J] == b.d[t]`). The symbol may lack bars on some sessions.
- `ind` is the dict of per-symbol arrays aligned to `b` (`indicators.compute_symbol` output).
  `perf_fields` needs nothing from it, the tests pass `{}`.
- Ratios are decimals (0.03 = 3%); prices are int đồng; NULL is None, never 0.
- Every expected number below is worked out by hand in the comment next to it.
"""

from __future__ import annotations

import math

import numpy as np
import pytest
from horsemoon_analytics.screener import perf_fields, ref_at

from horsemoon_analytics.pipeline import Bars

START = np.datetime64("2026-01-05")


def cal_of(n, start=START):
    return start + np.arange(n)


def make_bars(cal, idx, c, *, h=None, l=None, v=None, value=None):  # noqa: E741
    """Bars on calendar positions `idx`; defaults: h = c+50, l = c-50, v = 1,000,000, value = c*v."""
    c = np.asarray(c, dtype=float)
    h = c + 50 if h is None else np.asarray(h, dtype=float)
    lo = c - 50 if l is None else np.asarray(l, dtype=float)
    v = np.full(len(c), 1_000_000.0) if v is None else np.asarray(v, dtype=float)
    value = c * v if value is None else np.asarray(value, dtype=float)
    return Bars(d=cal[list(idx)], o=c.copy(), h=h, l=lo, c=c, v=v, value=value)


def ramp_close(i):
    """close on calendar position i for the ramp series: 10000 + 100*i."""
    return 10_000 + 100 * i


def full_ramp(n=70, start=START):
    cal = cal_of(n, start)
    b = make_bars(cal, range(n), [ramp_close(i) for i in range(n)])
    return cal, b


def run(b, cal, exchange="HOSE", t=None, J=None):
    t = len(b.c) - 1 if t is None else t
    J = int(np.searchsorted(cal, b.d[t])) if J is None else J
    return perf_fields(b, {}, t, cal, J, exchange)


def test_period_returns_and_next_session_anchors():
    cal, b = full_ramp(70)  # closes 10000..16900, t = J = 69 -> C_t = 16900
    out = run(b, cal)
    assert out["c"] == 16_900
    assert out["ref"] == 16_800  # HOSE: previous close
    assert out["r1"] == pytest.approx(100 / 16_800)  # 16900/16800 - 1
    assert out["r5"] == pytest.approx(500 / 16_400)  # C(64) = 16400 -> 0.0304878
    assert out["r21"] == pytest.approx(2_100 / 14_800)  # C(48) = 14800 -> 0.1418919
    assert out["r63"] == pytest.approx(6_300 / 10_600)  # C(6) = 10600 -> 0.5943396
    # next-session anchors a_n = C(J+1-n): tomorrow's n-session return is last / a_n - 1
    assert (out["a5"], out["a21"], out["a63"]) == (16_500, 14_900, 10_700)  # C(65), C(49), C(7)
    # limits of t: ref 16800 -> ceil 16800*1.07 = 17976 -> tick 50 -> 17950; floor 15624 -> up -> 15650
    assert (out["ceil"], out["floor"]) == (17_950, 15_650)
    assert out["active20"] == 20
    assert (out["ceil5"], out["floor5"], out["locked3"], out["band_breach"]) == (0, 0, False, False)
    assert list(out["spark"]) == [14_900 + 100 * k for k in range(21)]  # closes t-20..t
    # every bar is in 2026: there is no last session of 2025 to anchor YTD on -> NULL, not 0
    assert out["rytd"] is None and out["ytd_base"] is None and out["ytd_n"] is None


def test_period_null_when_window_under_80pct_active():
    cal, _ = full_ramp(70)

    def with_halts(zero_idx):
        v = np.full(70, 1_000_000.0)
        v[list(zero_idx)] = 0.0  # a bar exists but nothing traded
        return make_bars(cal, range(70), [ramp_close(i) for i in range(70)], v=v)

    # 1T window = 5 sessions: 4 active = exactly 80% -> kept
    out = run(with_halts([66]), cal)
    assert out["r5"] == pytest.approx(500 / 16_400)
    assert out["a5"] == 16_500
    # 3 active = 60% -> NULL, and so is the anchor
    out = run(with_halts([66, 67]), cal)
    assert out["r5"] is None and out["a5"] is None
    assert out["r21"] == pytest.approx(2_100 / 14_800)  # 19 of 21 = 90%: untouched
    assert out["active20"] == 18  # 20 sessions minus the 2 halted ones

    # 3Th window = 63 sessions (idx 7..69): 13 halts -> 50/63 = 79.4% -> NULL; 12 halts -> 51/63 = 81% -> kept
    out = run(with_halts(range(7, 20)), cal)
    assert out["r63"] is None and out["a63"] is None
    assert out["r5"] == pytest.approx(500 / 16_400) and out["r21"] == pytest.approx(2_100 / 14_800)
    out = run(with_halts(range(7, 19)), cal)
    assert out["r63"] == pytest.approx(6_300 / 10_600)


def test_period_null_with_fewer_than_n_plus_1_sessions():
    cal, _ = full_ramp(70)
    # bars only on idx 49..69 (21 sessions): r21 would need C(48), which does not exist
    b = make_bars(cal, range(49, 70), [ramp_close(i) for i in range(49, 70)])
    out = run(b, cal)
    assert out["r5"] == pytest.approx(500 / 16_400)
    assert out["r21"] is None and out["a21"] is None
    assert out["r63"] is None and out["a63"] is None
    # one more session (idx 48..69 = 22 bars) makes r21 available: 16900/14800 - 1
    b = make_bars(cal, range(48, 70), [ramp_close(i) for i in range(48, 70)])
    out = run(b, cal)
    assert out["r21"] == pytest.approx(2_100 / 14_800)
    assert out["a21"] == 14_900  # C(49)


def test_symbol_gap_uses_last_close_on_or_before_calendar_session():
    cal, _ = full_ramp(70)
    keep = [i for i in range(70) if i not in (64, 65)]  # the symbol has no bar on sessions 64 and 65
    b = make_bars(cal, keep, [ramp_close(i) for i in keep])
    out = run(b, cal, t=len(keep) - 1, J=69)
    # C(64) = last close on or before cal[64] = close of session 63 = 16300 (not 16400, not the bar 5
    # positions back)
    assert out["r5"] == pytest.approx(600 / 16_300)  # 16900/16300 - 1; window 65..69 has 4 of 5 bars = 80%
    assert out["a5"] == 16_300  # C(65) is also session 63's close
    assert out["ref"] == 16_800  # the ref is the symbol's own previous bar (session 68)
    assert out["active20"] == 18  # sessions without a bar are not active


def test_ytd_base_and_n():
    cal = np.datetime64("2025-12-01") + np.arange(
        70
    )  # idx 30 = 2025-12-31, idx 31 = 2026-01-01, idx 69 = 2026-02-08
    assert (str(cal[30]), str(cal[31])) == ("2025-12-31", "2026-01-01")

    def sym(idx):
        return make_bars(cal, idx, [ramp_close(i) for i in idx])

    out = run(sym(range(70)), cal)
    assert out["ytd_base"] == 13_000  # close of the last session of 2025: C(30)
    assert out["ytd_n"] == 39  # 69 - 30
    assert out["rytd"] == pytest.approx(0.3)  # 16900/13000 - 1 = 3900/13000
    # first session of the year: n = 1
    b = sym(range(32))
    out = run(b, cal)
    assert (out["ytd_base"], out["ytd_n"]) == (13_000, 1)
    assert out["rytd"] == pytest.approx(100 / 13_000)  # 13100/13000 - 1
    # no bar on 2025-12-30/31: base = last close on or before the last 2025 session = C(28) = 12800
    idx = [i for i in range(70) if i not in (29, 30)]
    out = run(sym(idx), cal, t=len(idx) - 1, J=69)
    assert (out["ytd_base"], out["ytd_n"]) == (12_800, 39)
    assert out["rytd"] == pytest.approx(16_900 / 12_800 - 1)  # 0.3203125
    # listed in 2026: nothing to anchor on
    out = run(sym(range(40, 70)), cal)
    assert out["rytd"] is None and out["ytd_base"] is None and out["ytd_n"] is None


def test_sigma63_population_stdev_needs_64_bars():
    cal = cal_of(64)
    # closes alternate 10000 / 11000 (odd index = 11000): 63 log returns, +L on odd k (32 of them), -L
    # on even k (31)
    closes = [11_000 if k % 2 else 10_000 for k in range(64)]
    b = make_bars(cal, range(64), closes)
    out = run(b, cal)
    # mean = L/63, population variance = mean(x^2) - mean^2 = L^2 (1 - 1/3969) = L^2 * 3968/3969
    L = math.log(1.1)
    assert out["sigma63"] == pytest.approx(L * math.sqrt(3968 / 3969), rel=1e-9)
    assert out["sigma63"] != pytest.approx(
        L * math.sqrt(3968 / 3969 * 63 / 62), rel=1e-6
    )  # not the sample stdev
    # 63 bars give only 62 returns -> NULL
    b = make_bars(cal, range(63), closes[:63])
    assert run(b, cal)["sigma63"] is None


def test_ref_at_upcom_prev_vwap_inside_range_else_prev_close():
    cal = cal_of(4)
    c = [10_000, 10_200, 10_100, 10_150]
    h = [10_500, 10_400, 10_300, 10_300]
    lo = [9_800, 10_000, 10_000, 10_000]
    v = [1_000, 1_000, 0, 1_000]
    value = [10_340_000, 12_000_000, 0, 10_150_000]
    b = make_bars(cal, range(4), c, h=h, l=lo, v=v, value=value)
    # bar 0: vwap = 10_340_000/1000 = 10340 -> 100đ rounding -> 10300, inside [9800, 10500] -> used as
    # ref of bar 1
    assert ref_at(b, 1, "UPCOM") == 10_300
    # bar 1: vwap 12000 is outside [10000, 10400] (raw value vs adjusted prices) -> previous close 10200
    assert ref_at(b, 2, "UPCOM") == 10_200
    # bar 2: v = 0 -> previous close 10100
    assert ref_at(b, 3, "UPCOM") == 10_100
    # HOSE / HNX never use the vwap
    assert ref_at(b, 1, "HOSE") == 10_000 and ref_at(b, 1, "HNX") == 10_000
    assert ref_at(b, 2, "HOSE") == 10_200


def test_upcom_one_day_return_ceiling_and_floor_use_the_vwap_ref():
    n = 30
    cal = cal_of(n)
    c = np.full(n, 10_000.0)
    h, lo = c + 50, c - 50
    v = np.full(n, 1_000.0)
    value = c * v
    h[28], lo[28], value[28] = (
        10_500,
        9_500,
        10_340_000,
    )  # session 28: vwap 10340 -> 10300, inside [9500, 10500]
    c[29], h[29], lo[29], value[29] = 10_600, 10_700, 10_000, 10_600_000
    b = make_bars(cal, range(n), c, h=h, l=lo, v=v, value=value)
    out = run(b, cal, "UPCOM")
    assert out["ref"] == 10_300
    assert out["r1"] == pytest.approx(300 / 10_300)  # 10600/10300 - 1 (a close-based ref would give +6%)
    assert out["ceil"] == 11_800  # 10300*1.15 = 11845 -> 100đ tick down
    assert out["floor"] == 8_800  # 10300*0.85 = 8755 -> 100đ tick up
    assert out["r5"] == pytest.approx(0.06)  # C(24) = 10000: 10600/10000 - 1
    assert out["r63"] is None  # 30 sessions


def lock_series(extra):
    """24 flat sessions at 10000, then the (c, h, l) bars in `extra` from idx 25 (idx 24 is flat too)."""
    n = 25 + len(extra)
    cal = cal_of(n)
    c = [10_000.0] * 25 + [e[0] for e in extra]
    h = [10_050.0] * 25 + [e[1] for e in extra]
    lo = [9_950.0] * 25 + [e[2] for e in extra]
    return cal, make_bars(cal, range(n), c, h=h, l=lo)


def test_lock_proxy_counts_ceiling_closes_and_flat_locks():
    extra = [
        (10_700, 10_700, 10_300),  # 25: ref 10000, ceil 10000*1.07 = 10700 (tick 50): at ceiling, H != L
        (11_400, 11_400, 11_400),  # 26: ref 10700, ceil 11449 -> 11400: at ceiling and H == L -> LOCK
        (10_650, 11_400, 10_650),  # 27: ref 11400, floor 10602 -> up to tick 50 = 10650: at floor, H != L
        (10_650, 10_650, 10_650),  # 28: flat bar but c == ref: not at a limit -> no lock
        (10_700, 10_750, 10_650),  # 29: ordinary
    ]
    cal, b = lock_series(extra)
    assert len(b.c) == 30
    # t = 28 (bars 0..28): last 5 = idx 24..28 -> ceilings at 25, 26; floor at 27; last 3 = 26..28
    # hold the lock at 26
    out = perf_fields(
        make_bars(cal[:29], range(29), b.c[:29], h=b.h[:29], l=b.l[:29]), {}, 28, cal[:29], 28, "HOSE"
    )
    assert (out["ceil5"], out["floor5"], out["locked3"]) == (2, 1, True)
    # t = 29: last 5 = 25..29 same counts; last 3 = 27..29 hold no lock (idx 28 is flat but not at a limit)
    out = run(b, cal)
    assert (out["ceil5"], out["floor5"], out["locked3"]) == (2, 1, False)
    assert out["ref"] == 10_650
    assert out["ceil"] == 11_350  # 10650*1.07 = 11395.5 -> tick 50 down


def test_lock_proxy_floor_lock():
    cal, b = lock_series(
        [(9_300, 9_300, 9_300)] * 1
    )  # ref 10000, floor 9300 (tick 10 below 10000): locked at floor
    out = run(b, cal)
    assert (out["ceil5"], out["floor5"], out["locked3"]) == (0, 1, True)
    assert out["band_breach"] is False  # -7.00% is exactly the HOSE band: not beyond band + 0.1%


@pytest.mark.parametrize(
    ("exchange", "last", "breach"),
    [
        ("HOSE", 10_800, True),  # +8.0% > 7% + 0.1%
        ("HOSE", 10_705, False),  # +7.05% < 7.1% (tolerance for tick rounding)
        ("HOSE", 9_100, True),  # -9% beyond the floor
        ("HNX", 10_800, False),  # +8% is inside the 10% band
        ("HNX", 11_100, True),  # +11% > 10.1%
        ("UPCOM", 11_400, False),  # +14% < 15.1%
        ("UPCOM", 11_600, True),  # +16% > 15.1%
    ],
)
def test_band_breach_flag(exchange, last, breach):
    n = 30
    cal = cal_of(n)
    c = np.full(n, 10_000.0)
    c[-1] = last
    h, lo = c + 50, c - 50
    b = make_bars(cal, range(n), c, h=h, l=lo)
    out = run(b, cal, exchange)
    assert out["band_breach"] is breach
