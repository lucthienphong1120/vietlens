"""Screener measurements of docs/14 §0.2–§3, one row per symbol and session (mkt.screener_daily).

Pure numpy, measurements only: no labels, no scores. Prices are int đồng, ratios are decimals
(0.03 = 3%), and NULL is None, never 0. `b` is one symbol's `pipeline.Bars` (oldest → newest), `t` the
scored bar, `cal` the market calendar (union of bar dates) and `J` the position of `b.d[t]` in it.
"""

from __future__ import annotations

import datetime as dt
import math

import numpy as np

from ._math import num, round_down_tick, round_up_tick, tick_size
from .breadth import PRICE_BAND

SCREENER_VERSION = "1.0.0"  # bump when a threshold or formula below changes (docs/14)

# --- §0.2 performance, liquidity, lock proxy
PERIODS = (5, 21, 63)  # 1T, 1Th, 3Th in sessions
ACTIVE_SHARE = 0.8  # a period needs ≥ 80% of its sessions traded
BAND_TOL = 0.001  # |r1| > band + tol is a data problem
ACTIVE_WINDOW = 20
SIGMA_N = 63
LOCK_WINDOW = 5
LOCK_RECENT = 3
SPARK_N = 21

# --- §2 accumulation box
ACC_N_MIN = 20
ACC_N_MAX = 120
ACC_WIDTH_MAX = 0.12
ACC_ER_MAX = 0.3
ACC_VOL_MIN = 1.5
ACC_FAILS_MIN = 3
ACC_PRE = 60
FAIL_LOOKBACK = 10

# --- §3 dip / bounce / supports
SWING_K = 3
SWING_WINDOW = 120
NEAR_SUP_ATR = 0.5
MIN_L = 5

_EPS = 1e-9


def _iso(d) -> str:
    return str(np.datetime64(d, "D"))


def _date(d) -> dt.date:
    return np.datetime64(d, "D").astype(dt.date)


def _limits(ref: float, exchange: str) -> tuple[int, int]:
    band = PRICE_BAND.get(exchange, 0.07)
    return round_down_tick(ref * (1 + band), exchange), round_up_tick(ref * (1 - band), exchange)


# --- §0.2 performance ---------------------------------------------------------------------------
def ref_at(b, i: int, exchange: str) -> int:
    """Reference of bar i: the previous close; UPCOM the previous VWAP (100đ) when inside that range."""
    if i <= 0:
        return int(b.c[0])
    p = i - 1
    if exchange == "UPCOM" and b.v[p] > 0 and not math.isnan(b.value[p]):
        x = math.floor(b.value[p] / b.v[p] / 100 + 0.5) * 100
        if b.l[p] <= x <= b.h[p]:
            return int(x)
    return int(b.c[p])


def _close_on_or_before(b, t: int, day) -> float | None:
    k = int(np.searchsorted(b.d[: t + 1], day, side="right")) - 1
    return None if k < 0 else float(b.c[k])


def _active(b, t: int, cal, lo: int, hi: int) -> int:
    """Bars with volume > 0 on market sessions cal[lo..hi]."""
    a = int(np.searchsorted(b.d[: t + 1], cal[max(lo, 0)], side="left"))
    z = int(np.searchsorted(b.d[: t + 1], cal[hi], side="right"))
    return int((b.v[a:z] > 0).sum())


def _period(b, t: int, cal, J: int, k: int, n: int) -> tuple[float | None, int | None, int | None]:
    """(return, next-session anchor, base) over n sessions ending at cal[J], base session cal[k]."""
    if k < 0 or n <= 0:
        return None, None, None
    base = _close_on_or_before(b, t, cal[k])
    if base is None or _active(b, t, cal, k + 1, J) < ACTIVE_SHARE * n - _EPS:
        return None, None, None if base is None else int(base)
    anchor = _close_on_or_before(b, t, cal[k + 1]) if k + 1 <= J else None
    return float(b.c[t]) / base - 1, None if anchor is None else int(anchor), int(base)


def perf_fields(b, ind: dict, t: int, cal, J: int, exchange: str) -> dict:
    c = int(b.c[t])
    ref = ref_at(b, t, exchange)
    ceil, floor = _limits(ref, exchange)
    r1 = c / ref - 1
    out = {"c": c, "ref": ref, "ceil": ceil, "floor": floor, "r1": r1}
    for n in PERIODS:
        r, a, _ = _period(b, t, cal, J, J - n, n)
        out[f"r{n}"], out[f"a{n}"] = r, a
    # YTD: base = last session of the previous calendar year
    jan1 = np.datetime64(b.d[t], "Y").astype("datetime64[D]")
    k = int(np.searchsorted(cal, jan1)) - 1
    out["rytd"], _, base = _period(b, t, cal, J, k, J - k)
    out["ytd_base"], out["ytd_n"] = (None, None) if base is None else (base, J - k)

    w = b.c[max(0, t - SIGMA_N) : t + 1]
    out["sigma63"] = num(np.diff(np.log(w)).std()) if len(w) == SIGMA_N + 1 else None
    out["active20"] = _active(b, t, cal, J - ACTIVE_WINDOW + 1, J)

    # Lock proxy over the last 5 / 3 market sessions.
    lo5 = int(np.searchsorted(b.d[: t + 1], cal[max(J - LOCK_WINDOW + 1, 0)], side="left"))
    ceil5 = floor5 = 0
    locked: list[bool] = []
    for i in range(lo5, t + 1):
        ri = ref_at(b, i, exchange)
        ci, fi = _limits(ri, exchange)
        up, dn = b.c[i] >= ci and b.c[i] > ri, b.c[i] <= fi and b.c[i] < ri
        ceil5 += up
        floor5 += dn
        locked.append(bool((up or dn) and b.h[i] == b.l[i]) and b.d[i] >= cal[max(J - LOCK_RECENT + 1, 0)])
    out["ceil5"], out["floor5"], out["locked3"] = int(ceil5), int(floor5), any(locked)
    out["band_breach"] = bool(abs(r1) > PRICE_BAND.get(exchange, 0.07) + BAND_TOL)
    out["spark"] = [int(x) for x in b.c[max(0, t - SPARK_N + 1) : t + 1]]
    return out


# --- §2 accumulation ----------------------------------------------------------------------------
_NO_BOX = {
    **dict.fromkeys(("box_n", "box_from", "box_hh", "box_ll", "box_width", "er", "vol_boost")),
    **dict.fromkeys(("cmf", "udv", "pre60", "fails", "trig_up")),
    **dict.fromkeys(("chk_box", "chk_er", "chk_vol", "chk_fails"), False),
}


def accumulation(b, t: int, exchange: str) -> dict:
    if t < ACC_N_MIN:  # needs N_MIN sessions plus C_{t-N}: nothing is computable on a short history
        return dict(_NO_BOX)
    nmax = min(ACC_N_MAX, t)
    # running max/min of the trailing window of N bars, N = 1..nmax
    hh_n = np.maximum.accumulate(b.h[t - nmax + 1 : t + 1][::-1])
    ll_n = np.minimum.accumulate(b.l[t - nmax + 1 : t + 1][::-1])
    with np.errstate(divide="ignore", invalid="ignore"):
        ok = (hh_n - ll_n) <= ACC_WIDTH_MAX * ll_n + _EPS
    ok[: ACC_N_MIN - 1] = False
    found = bool(ok.any())
    n = int(np.nonzero(ok)[0][-1]) + 1 if found else min(ACC_N_MIN, t)
    s = t - n + 1
    hh, ll = float(hh_n[n - 1]), float(ll_n[n - 1])
    c, v = b.c, b.v

    path = float(np.abs(np.diff(c[s - 1 : t + 1])).sum())
    er = abs(float(c[t] - c[s - 1])) / path if path > 0 else None
    pre_v = float(v[s - ACC_PRE : s].mean()) if s - ACC_PRE >= 0 else 0.0
    vol_boost = float(v[s : t + 1].mean()) / pre_v if pre_v > 0 else None
    h_, l_, c_, v_ = b.h[s : t + 1], b.l[s : t + 1], c[s : t + 1], v[s : t + 1]
    hl = h_ - l_
    mfm = np.where(hl > 0, ((c_ - l_) - (h_ - c_)) / np.where(hl > 0, hl, 1), 0.0)
    vs = float(v_.sum())
    cmf = float((mfm * v_).sum()) / vs if vs > 0 else None
    step = np.diff(c[s - 1 : t + 1])
    dn_v = float(v[s : t + 1][step < 0].sum())
    udv = float(v[s : t + 1][step > 0].sum()) / dn_v if dn_v > 0 else None
    pre60 = float(c[s - 1] / c[s - 1 - ACC_PRE] - 1) if s - 1 - ACC_PRE >= 0 else None

    fails = {"up": [], "dn": []}
    f0 = max(s, FAIL_LOOKBACK)
    if f0 <= t:
        win = np.lib.stride_tricks.sliding_window_view
        hi = win(b.h[f0 - FAIL_LOOKBACK : t], FAIL_LOOKBACK).max(axis=1)
        lo = win(b.l[f0 - FAIL_LOOKBACK : t], FAIL_LOOKBACK).min(axis=1)
        up = (b.h[f0 : t + 1] > hi) & (c[f0 : t + 1] <= hi)
        dn = (b.l[f0 : t + 1] < lo) & (c[f0 : t + 1] >= lo)
        fails = {"up": [_iso(x) for x in b.d[f0 : t + 1][up]], "dn": [_iso(x) for x in b.d[f0 : t + 1][dn]]}
    hh_i = int(round(hh))
    return {
        "box_n": n,
        "box_from": _date(b.d[s]),
        "box_hh": hh_i,
        "box_ll": int(round(ll)),
        "box_width": (hh - ll) / ll if ll > 0 else None,
        "er": er,
        "vol_boost": vol_boost,
        "cmf": cmf,
        "udv": udv,
        "pre60": pre60,
        "fails": fails,
        "trig_up": hh_i + tick_size(hh_i, exchange),
        "chk_box": found,
        "chk_er": er is not None and er <= ACC_ER_MAX,
        "chk_vol": vol_boost is not None and vol_boost >= ACC_VOL_MIN,
        "chk_fails": bool(
            fails["up"] and fails["dn"] and len(fails["up"]) + len(fails["dn"]) >= ACC_FAILS_MIN
        ),
    }


# --- §3 dip / bounce / supports ------------------------------------------------------------------
def _swing_zones(b, t: int, atr: float) -> list[tuple[int, int]]:
    """Swing lows of the last SWING_WINDOW bars, merged within one ATR: [(mean level, touches)]."""
    k = SWING_K
    lo_i = max(k, t - SWING_WINDOW)
    if t - k < lo_i:
        return []
    ls = b.l[lo_i - k : t + 1]
    mins = np.lib.stride_tricks.sliding_window_view(ls, 2 * k + 1).min(axis=1)
    lows = np.sort(b.l[lo_i : t - k + 1][b.l[lo_i : t - k + 1] <= mins])
    zones: list[list[float]] = []
    for x in lows:
        if zones and x - zones[-1][-1] <= atr:
            zones[-1].append(float(x))
        else:
            zones.append([float(x)])
    return [(int(round(sum(z) / len(z))), len(z)) for z in zones]


def bounce(b, ind: dict, t: int) -> dict:
    c = float(b.c[t])
    atr = num(ind["atr14"][t])
    out: dict = {}
    for n in PERIODS:
        if t - n + 1 < 0:
            out[f"dip{n}"] = out[f"bounce{n}"] = out[f"pos{n}"] = None
            continue
        hh, ll = float(b.h[t - n + 1 : t + 1].max()), float(b.l[t - n + 1 : t + 1].min())
        out[f"dip{n}"], out[f"bounce{n}"] = c / hh - 1, c / ll - 1
        out[f"pos{n}"] = (c - ll) / (hh - ll) if hh > ll else None

    zones = _swing_zones(b, t, atr if atr is not None else 0.0)
    out["swings"] = [{"level": lv, "touches": k} for lv, k in zones]
    sup = [(lv, "swing", k) for lv, k in zones]
    for kind in ("ma50", "ma200"):
        m = num(ind[kind][t])
        if m is not None:
            sup.append((int(round(m)), kind, None))
    below = [s for s in sup if s[0] <= c]
    lv, kind, touches = max(below, key=lambda s: s[0]) if below else (None, None, None)
    out["sup_level"], out["sup_kind"], out["sup_touches"] = lv, kind, touches
    has_atr = atr is not None and atr > 0
    out["sup_dist"] = (c - lv) / atr if lv is not None and has_atr else None

    min_l5 = float(b.l[max(0, t - MIN_L + 1) : t + 1].min())
    out["min_l5"] = int(min_l5)
    near = has_atr and any(abs(min_l5 - s[0]) <= NEAR_SUP_ATR * atr + _EPS for s in sup)
    out["b_strength"] = (c - min_l5) / atr if near else None
    out["close_loc"] = (c - float(b.l[t])) / float(b.h[t] - b.l[t]) if b.h[t] > b.l[t] else None
    return out
