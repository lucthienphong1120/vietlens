import dataclasses
import datetime as dt

import numpy as np
import pytest
from analytics_synth import make_inputs

from horsemoon_analytics import panel
from horsemoon_analytics.panel import (
    FIELDS,
    LAG_DAYS,
    MIN_SESSION_BARS,
    RATIO_FIELDS,
    Panel,
    PitRatio,
    available_on,
    build,
    load,
    quarter_end,
    ratio_grid,
    sessions,
)
from horsemoon_analytics.pipeline import Bars, Flows

CAL = np.busday_offset(np.datetime64("2026-01-05", "D"), np.arange(30), roll="forward")  # 30 sessions


# --- helpers ------------------------------------------------------------------------------------
def _pit(period, published_at=None, **vals):
    """A PitRatio with every ratio field None unless given."""
    return PitRatio(period, published_at, **{f: vals.get(f) for f in RATIO_FIELDS})


def _days(start, n):
    return np.arange(np.datetime64(start, "D"), np.datetime64(start, "D") + n)


def _stock(idx=None, c=10_000.0, v=1_000_000.0, vol=None, close=None, cal=CAL, value="cv"):
    """Bars on the `cal` sessions listed in `idx` (default all). c, v constants; `vol` / `close` are
    {index-in-cal: x} overrides; value = c * v unless value is None (all NULL)."""
    idx = np.arange(len(cal)) if idx is None else np.asarray(list(idx), dtype=int)
    cc = np.full(len(idx), float(c))
    vv = np.full(len(idx), float(v))
    for k, i in enumerate(idx):
        if close and int(i) in close:
            cc[k] = close[int(i)]
        if vol and int(i) in vol:
            vv[k] = vol[int(i)]
    val = cc * vv if value == "cv" else np.full(len(idx), np.nan)
    return Bars(d=cal[idx], o=cc, h=cc * 1.01, l=cc * 0.99, c=cc, v=vv, value=val)


def _col(p, sym, field=None):
    i = list(p.symbols).index(sym)
    return p.universe[i] if field is None else p.field(field)[i]


def _build(stocks, bars, flows=None, ratios=None, cal=CAL):
    return build(cal, stocks, bars, flows or {}, ratios or {})


# --- T3: availability date ----------------------------------------------------------------------
def test_constants_follow_the_plan():
    assert RATIO_FIELDS == ("pe", "pb", "roe", "roa", "eps_yoy", "rev_yoy", "debt_equity")
    assert LAG_DAYS == {1: 45, 2: 45, 3: 45, 4: 90}
    assert set(RATIO_FIELDS) <= set(FIELDS)
    assert list(FIELDS) == [
        *("open", "high", "low", "close", "volume", "value", "vwap", "fnet"),
        *("pe", "pb", "roe", "roa", "eps_yoy", "rev_yoy", "debt_equity"),
    ]


@pytest.mark.parametrize(
    ("period", "end"),
    [
        ("2026Q1", dt.date(2026, 3, 31)),
        ("2026Q2", dt.date(2026, 6, 30)),
        ("2026Q3", dt.date(2026, 9, 30)),
        ("2025Q4", dt.date(2025, 12, 31)),
    ],
)
def test_quarter_end(period, end):
    assert quarter_end(period) == end


@pytest.mark.parametrize("bad", ["2026", "2026Q5", "2026Q0", "9999Q9", "Q1 2026", "2026-Q1", "", "2026Q12"])
def test_a_bad_period_raises_value_error(bad):
    with pytest.raises(ValueError):
        quarter_end(bad)
    with pytest.raises(ValueError):
        available_on(bad, None)


def test_q4_without_published_at_becomes_usable_90_days_after_quarter_end():
    assert available_on("2025Q4", None) == dt.date(2025, 12, 31) + dt.timedelta(days=90)
    assert available_on("2025Q4", None) == dt.date(2026, 3, 31)


@pytest.mark.parametrize(
    ("period", "avail"),
    [("2026Q1", dt.date(2026, 5, 15)), ("2026Q2", dt.date(2026, 8, 14)), ("2026Q3", dt.date(2026, 11, 14))],
)
def test_q1_to_q3_without_published_at_use_45_days(period, avail):
    assert available_on(period, None) == avail


def test_published_at_is_used_when_it_is_sane():
    assert available_on("2025Q4", dt.date(2026, 2, 10)) == dt.date(2026, 2, 10)
    assert available_on("2026Q1", dt.date(2026, 4, 20)) == dt.date(2026, 4, 20)
    # published on the quarter-end day itself is not "before quarter end"
    assert available_on("2026Q1", dt.date(2026, 3, 31)) == dt.date(2026, 3, 31)


def test_published_at_before_quarter_end_or_in_1970_falls_back_to_the_lag():
    assert available_on("2026Q1", dt.date(2026, 3, 30)) == dt.date(2026, 5, 15)
    assert available_on("2020Q4", dt.date(1970, 1, 1)) == dt.date(2020, 12, 31) + dt.timedelta(days=90)
    assert available_on("2020Q4", dt.date(1970, 12, 31)) == dt.date(2021, 3, 31)  # year is not > 1970


# --- T3: ratio_grid -----------------------------------------------------------------------------
def test_ratio_grid_returns_one_aligned_array_per_ratio_field():
    dates = _days("2026-04-01", 10)
    g = ratio_grid([_pit("2026Q1", dt.date(2026, 4, 5), pe=10.0)], dates)
    assert set(g) == set(RATIO_FIELDS)
    assert all(a.shape == (10,) for a in g.values())


def test_value_appears_on_the_first_session_after_availability_not_on_it():
    dates = _days("2026-04-17", 7)  # 04-17 .. 04-23
    g = ratio_grid([_pit("2026Q1", dt.date(2026, 4, 20), pe=12.5)], dates)
    pe = g["pe"]
    assert np.isnan(pe[:4]).all()  # up to and including the publication day 04-20
    assert dates[3] == np.datetime64("2026-04-20")
    assert (pe[4:] == 12.5).all()  # from 04-21 on


def test_dates_before_any_row_and_empty_rows_are_nan():
    dates = _days("2026-01-01", 5)
    assert all(np.isnan(a).all() for a in ratio_grid([], dates).values())
    g = ratio_grid([_pit("2026Q1", dt.date(2026, 4, 20), pe=1.0)], dates)
    assert all(np.isnan(a).all() for a in g.values())


def test_a_null_field_in_the_latest_available_quarter_stays_nan():
    dates = _days("2026-05-01", 3)
    rows = [
        _pit("2025Q4", dt.date(2026, 2, 1), pe=10.0, roe=0.2),
        _pit("2026Q1", dt.date(2026, 4, 20), pe=None, roe=0.3),
    ]
    g = ratio_grid(rows, dates)
    assert np.isnan(g["pe"]).all()  # never falls back to the older quarter
    assert (g["roe"] == 0.3).all()


def test_the_highest_available_period_wins_whatever_the_row_order_or_late_publication():
    dates = _days("2026-04-01", 15)  # 04-01 .. 04-15
    rows = [  # Q4 is published *after* Q1 here: the higher period still wins once both are out
        _pit("2026Q1", dt.date(2026, 4, 5), pe=2.0),
        _pit("2025Q4", dt.date(2026, 4, 10), pe=1.0),
        _pit("2025Q3", dt.date(2025, 11, 1), pe=0.5),
    ]
    pe = ratio_grid(rows, dates)["pe"]
    assert (pe[:5] == 0.5).all()  # 04-01 .. 04-05: only Q3 is out (Q1 is usable from 04-06)
    assert (pe[5:] == 2.0).all()  # Q1 from 04-06; Q4 appearing on 04-11 does not take over
    np.testing.assert_array_equal(ratio_grid(list(reversed(rows)), dates)["pe"], pe)


def test_ratios_are_forward_filled_without_a_staleness_cap():
    dates = _days("2029-01-01", 3)
    g = ratio_grid([_pit("2026Q1", dt.date(2026, 4, 20), pb=1.7)], dates)
    assert (g["pb"] == 1.7).all()


def test_ratio_grid_uses_the_lag_when_published_at_is_missing():
    dates = _days("2026-03-29", 6)  # 2025Q4 -> usable from 2026-04-01
    pb = ratio_grid([_pit("2025Q4", None, pb=3.0)], dates)["pb"]
    assert np.isnan(pb[:3]).all()  # 03-29 .. 03-31
    assert (pb[3:] == 3.0).all()


def test_ratio_grid_rejects_a_bad_period():
    with pytest.raises(ValueError):
        ratio_grid([_pit("2026", None, pe=1.0)], _days("2026-01-01", 3))


# --- T4: sessions -------------------------------------------------------------------------------
def test_min_session_bars_is_100():
    assert MIN_SESSION_BARS == 100


def test_a_date_with_fewer_than_min_bars_is_not_a_session():
    bars = {
        "AAA": _stock(range(0, 5)),
        "BBB": _stock(range(0, 5)),
        "CCC": _stock([0, 1, 2, 4]),  # no bar on day 3
        "DDD": _stock([0, 1, 2, 4, 5]),  # only one bar on day 5
    }
    s = sessions(bars, min_bars=3)
    # day 3: 2 bars (AAA, BBB) -> out; day 4: 4 bars -> in; day 5: 1 bar (DDD) -> out
    assert s.tolist() == CAL[[0, 1, 2, 4]].tolist()


def test_sessions_counts_the_bars_of_each_date_against_min_bars():
    bars = {f"S{i:02d}": _stock([0, 1]) for i in range(MIN_SESSION_BARS)}
    bars["S00"] = _stock([0, 2])  # day 1: 99 bars, day 2: 1 bar, day 0: 100 bars
    s = sessions(bars)  # default min_bars
    assert s.tolist() == [CAL[0]]


def test_sessions_are_sorted_unique_datetime64_days():
    bars = {"AAA": _stock([3, 1, 2]), "BBB": _stock([2, 3, 1])}
    s = sessions(bars, min_bars=2)
    assert s.dtype == np.dtype("datetime64[D]")
    assert s.tolist() == CAL[[1, 2, 3]].tolist()


# --- T4: build — fields -------------------------------------------------------------------------
def test_panel_shape_symbols_and_dates():
    p = _build(["AAA", "BBB"], {"AAA": _stock(), "BBB": _stock()})
    assert isinstance(p, Panel)
    assert tuple(p.symbols) == ("AAA", "BBB")
    assert p.dates.tolist() == CAL.tolist()
    for f in FIELDS:
        assert p.field(f).shape == (2, 30)
    assert p.universe.shape == (2, 30)
    assert p.universe.dtype == np.bool_
    assert p.bench.shape == (30,)


def test_price_volume_fields_land_on_the_right_dates_and_missing_days_are_nan():
    b = _stock([i for i in range(30) if i != 7], close={4: 10_500.0}, vol={4: 7.0})
    p = _build(["AAA"], {"AAA": b})
    close, volume = _col(p, "AAA", "close"), _col(p, "AAA", "volume")
    assert close[4] == 10_500.0
    assert volume[4] == 7.0
    assert np.isnan(close[7]) and np.isnan(volume[7]) and np.isnan(_col(p, "AAA", "open")[7])
    assert close[8] == 10_000.0


def test_a_bar_off_the_calendar_is_dropped():
    saturday = np.datetime64("2026-01-10", "D")
    b = _stock([0, 1, 2])
    b = Bars(
        d=np.append(b.d, saturday),
        o=np.append(b.o, 1.0),
        h=np.append(b.h, 1.0),
        l=np.append(b.l, 1.0),
        c=np.append(b.c, 1.0),
        v=np.append(b.v, 1.0),
        value=np.append(b.value, 1.0),
    )
    p = _build(["AAA"], {"AAA": b})
    close = _col(p, "AAA", "close")
    assert close[:3].tolist() == [10_000.0] * 3
    assert np.isnan(close[3:]).all()


def test_zero_volume_bars_are_kept_in_fields():
    p = _build(["AAA"], {"AAA": _stock(vol={10: 0.0})})
    assert _col(p, "AAA", "volume")[10] == 0.0
    assert _col(p, "AAA", "close")[10] == 10_000.0


def test_value_is_filled_with_close_times_volume_when_null():
    b = _stock(value=None)
    p = _build(["AAA"], {"AAA": b})
    assert (_col(p, "AAA", "value") == 10_000.0 * 1_000_000.0).all()


def test_a_reported_value_is_kept_and_only_null_is_filled():
    b = _stock()
    b.value[3] = 123.0
    b.value[5] = np.nan
    p = _build(["AAA"], {"AAA": b})
    value = _col(p, "AAA", "value")
    assert value[3] == 123.0
    assert value[5] == 10_000.0 * 1_000_000.0
    assert value[4] == 1e10


def test_vwap_is_the_typical_price():
    b = Bars(
        d=CAL[:3],
        o=np.array([1.0, 1.0, 1.0]),
        h=np.array([12_000.0, 11_000.0, 13_000.0]),
        l=np.array([9_000.0, 10_000.0, 8_000.0]),
        c=np.array([10_500.0, 10_500.0, 9_000.0]),
        v=np.full(3, 1e6),
        value=np.full(3, 1e10),
    )
    vw = _col(_build(["AAA"], {"AAA": b}), "AAA", "vwap")
    want = [(12_000 + 9_000 + 10_500) / 3, 10_500.0, (13_000 + 8_000 + 9_000) / 3]
    np.testing.assert_allclose(vw[:3], want)
    assert np.isnan(vw[3:]).all()


def test_fnet_is_foreign_net_value_and_a_missing_day_is_nan_never_zero():
    fl = Flows(d=CAL[[2, 3, 5]], foreign=np.array([1e9, -2e9, np.nan]), prop=np.zeros(3))
    p = _build(["AAA", "BBB"], {"AAA": _stock(), "BBB": _stock()}, flows={"AAA": fl})
    a = _col(p, "AAA", "fnet")
    assert a[2] == 1e9 and a[3] == -2e9
    assert np.isnan(a[0]) and np.isnan(a[4]) and np.isnan(a[5])  # unlisted day and a NULL value
    assert np.isnan(_col(p, "BBB", "fnet")).all()  # no flows at all


def test_ratios_are_forward_filled_onto_the_panel_from_the_next_session():
    pub = dt.date(2026, 1, 12)  # a Monday: CAL[5]
    assert CAL[5] == np.datetime64(pub)
    r = _pit("2025Q3", pub, pe=11.0, roa=0.04)
    p = _build(["AAA", "BBB"], {"AAA": _stock(), "BBB": _stock()}, ratios={"AAA": [r]})
    pe, roa = _col(p, "AAA", "pe"), _col(p, "AAA", "roa")
    assert np.isnan(pe[:6]).all()  # up to and including the publication day
    assert (pe[6:] == 11.0).all() and (roa[6:] == 0.04).all()
    assert np.isnan(_col(p, "AAA", "pb")).all()
    assert np.isnan(_col(p, "BBB", "pe")).all()


def test_unknown_field_raises_value_error_listing_the_fields():
    p = _build(["AAA"], {"AAA": _stock()})
    with pytest.raises(ValueError) as e:
        p.field("close_price")
    msg = str(e.value)
    assert all(f in msg for f in FIELDS)
    assert np.array_equal(p.field("close"), p.fields["close"], equal_nan=True)


# --- T4: bench ----------------------------------------------------------------------------------
def test_a_date_with_stock_bars_but_no_vnindex_bar_is_a_session_with_bench_nan():
    stocks = {"AAA": _stock(), "BBB": _stock(), "CCC": _stock()}
    index = _stock([i for i in range(30) if i != 12], c=1_200_000.0)
    cal = sessions(stocks, min_bars=3)
    assert CAL[12] in cal and len(cal) == 30
    p = build(cal, ["AAA", "BBB", "CCC"], {**stocks, "VNINDEX": index}, {}, {})
    assert p.dates[12] == CAL[12]
    assert np.isnan(p.bench[12])
    assert p.bench[11] == 1_200_000.0 and p.bench[13] == 1_200_000.0
    assert np.isfinite(_col(p, "AAA", "close")[12])
    assert "VNINDEX" not in p.symbols


def test_bench_is_all_nan_without_an_index_and_is_not_a_dsl_field():
    p = _build(["AAA"], {"AAA": _stock()})
    assert np.isnan(p.bench).all()
    assert "bench" not in FIELDS


# --- T4: universe mask --------------------------------------------------------------------------
def test_universe_needs_a_bar_with_v_above_0_value20_at_least_5e9_and_close_at_least_5000():
    stocks = {
        "LIQ": _stock(),  # value 1e10 every day
        "THIN": _stock(v=1e4),  # value 1e8 -> below 5e9
        "CHP": _stock(c=4_000.0, v=3e6),  # value 1.2e10 but close < 5000
        "LOW": _stock(c=5_000.0, v=2e6),  # close exactly 5000 is in
        "EDGE": _stock(v=5e5),  # value20 exactly 5e9 is in
        "UNDER": _stock(v=4.9e5),  # just below
        "ZV": _stock(vol={25: 0.0}),  # zero-volume bar on day 25
        "GAP": _stock([i for i in range(30) if i != 25]),  # no bar on day 25
    }
    p = _build(list(stocks), stocks)
    u = {s: _col(p, s) for s in stocks}
    assert u["LIQ"][19:].all()
    assert not u["THIN"].any()
    assert not u["CHP"].any()
    assert u["LOW"][19:].all()
    assert u["EDGE"][19:].all()
    assert not u["UNDER"].any()
    # v = 0 -> out for that day only (value20 still averages well above 5e9)
    assert not u["ZV"][25] and u["ZV"][24] and u["ZV"][26]
    # no bar -> out for that day only
    assert not u["GAP"][25] and u["GAP"][24] and u["GAP"][26]


def test_value20_needs_a_full_window_of_the_symbols_own_bars():
    p = _build(["AAA"], {"AAA": _stock()})
    u = _col(p, "AAA")
    assert not u[:19].any()  # 19 bars or fewer: no value20 yet
    assert u[19:].all()


def test_value20_is_taken_over_the_symbols_own_bars_not_the_calendar():
    idx = [i for i in range(30) if i not in (3, 4, 5)]  # 27 own bars; window of 20 spans the hole
    p = _build(["AAA"], {"AAA": _stock(idx)})
    u = _col(p, "AAA")
    assert not u[3:6].any()  # no bar
    assert u[idx[19]]  # 20th own bar (day 22), though 23 calendar days have passed
    assert not u[idx[18]]  # 19th own bar


def test_value20_uses_the_filled_value_when_value_is_null():
    p = _build(["AAA"], {"AAA": _stock(value=None)})
    assert _col(p, "AAA")[19:].all()  # c * v = 1e10 fills the NULLs


def test_a_symbol_with_status_delisted_stays_in_the_panel_for_the_dates_it_traded():
    # build has no status filter: a name whose bars stop at day 24 keeps its history and drops out after
    stocks = {"LIVE": _stock(), "OLD": _stock(range(0, 25))}
    p = _build(list(stocks), stocks)
    assert "OLD" in p.symbols
    u = _col(p, "OLD")
    assert u[19:25].all()
    assert not u[25:].any()
    assert (_col(p, "OLD", "close")[:25] == 10_000.0).all()
    assert np.isnan(_col(p, "OLD", "close")[25:]).all()


# --- T4: no look-ahead --------------------------------------------------------------------------
def _synth(n=300):
    inp = make_inputs(n=n)
    stocks = sorted(s for s in inp.bars if s != "VNINDEX")
    bars = {s: inp.bars[s] for s in stocks} | {"VNINDEX": inp.bars["VNINDEX"]}
    ratios = {
        s: [
            PitRatio(r.period, None, r.pe, r.pb, r.roe, None, r.eps_yoy, r.rev_yoy, r.debt_equity)
            for r in rows
        ]
        for s, rows in inp.ratios.items()
    }
    return stocks, bars, inp.flows, ratios


def _cut(bars, flows, ratios, last):
    """The same inputs as they were known on `last`: later bars, flows and ratio rows are gone."""
    day = last.astype(object)
    b = {}
    for s, x in bars.items():
        m = x.d <= last
        b[s] = Bars(x.d[m], x.o[m], x.h[m], x.l[m], x.c[m], x.v[m], x.value[m])
    f = {}
    for s, x in flows.items():
        m = x.d <= last
        f[s] = Flows(x.d[m], x.foreign[m], x.prop[m])
    r = {s: [x for x in rows if available_on(x.period, x.published_at) < day] for s, rows in ratios.items()}
    return b, f, r


@pytest.mark.parametrize("t", [150, 270])
def test_panel_at_t_does_not_depend_on_data_after_t(t):
    stocks, bars, flows, ratios = _synth()
    stock_bars = {s: bars[s] for s in stocks}
    cal = sessions(stock_bars, min_bars=10)
    full = build(cal, stocks, bars, flows, ratios)

    cb, cf, cr = _cut(bars, flows, ratios, cal[t])
    short = build(cal[: t + 1], stocks, cb, cf, cr)

    # the test must not pass vacuously
    assert full.universe[:, t].sum() >= 20
    assert np.isfinite(full.field("pe")[:, t]).any()
    if t < 200:  # 2026Q1/Q2 rows become available after t and are dropped
        assert sum(map(len, cr.values())) < sum(map(len, ratios.values()))
    else:  # the 60 days of flows straddle t
        assert np.isfinite(full.field("fnet")[:, t]).any()
        assert sum(len(x.d) for x in cf.values()) < sum(len(x.d) for x in flows.values())
    assert short.dates.tolist() == cal[: t + 1].tolist()
    assert tuple(short.symbols) == tuple(full.symbols)

    for name in FIELDS:
        np.testing.assert_array_equal(
            short.field(name), full.field(name)[:, : t + 1], err_msg=name
        )
    np.testing.assert_array_equal(short.universe, full.universe[:, : t + 1])
    np.testing.assert_array_equal(short.bench, full.bench[: t + 1])


# --- T4: loader ---------------------------------------------------------------------------------
def test_load_is_the_public_loader():
    assert callable(load)
    assert callable(panel.build)


# --- T4 (task 2): bench_value, the VNINDEX traded value ------------------------------------------
def _index_bars(idx, value):
    """VNINDEX bars on the `idx` sessions; `value` is {index-in-cal: traded value or NaN}."""
    b = _stock(idx, c=1_200_000.0, v=3e6)
    pos = {int(i): k for k, i in enumerate(idx)}
    for i, x in value.items():
        b.value[pos[i]] = x
    return b


def test_build_stores_the_vnindex_traded_value_as_bench_value():
    stocks = {"AAA": _stock(), "BBB": _stock()}
    idx = [i for i in range(30) if i != 12]  # no index bar on day 12
    val = {i: 1e12 + 1e9 * i for i in idx}
    index = _index_bars(idx, val)
    p = build(CAL, ["AAA", "BBB"], {**stocks, "VNINDEX": index}, {}, {})
    assert p.bench_value.shape == (30,)
    assert p.bench_value[3] == 1e12 + 3e9
    assert p.bench_value[29] == 1e12 + 29e9
    assert np.isnan(p.bench_value[12])  # a missing index day is NaN, never 0 or a neighbour
    assert np.isnan(p.bench[12])  # and it lines up with the bench close
    ok = np.isfinite(p.bench)
    assert (np.isfinite(p.bench_value) == ok).all()
    assert ok.sum() == 29


def test_bench_value_is_the_index_value_column_and_a_null_value_stays_nan():
    stocks = {"AAA": _stock(), "BBB": _stock()}
    index = _index_bars(range(30), {5: np.nan})  # the default value is close * volume = 3.6e12
    p = build(CAL, ["AAA", "BBB"], {**stocks, "VNINDEX": index}, {}, {})
    assert p.bench_value[4] == 1_200_000.0 * 3e6
    assert np.isnan(p.bench_value[5])  # not filled with close * volume as the stocks' values are
    assert p.bench[5] == 1_200_000.0


def test_bench_value_is_all_nan_without_an_index_and_is_not_a_dsl_field():
    p = _build(["AAA"], {"AAA": _stock()})
    assert p.bench_value.shape == (30,)
    assert np.isnan(p.bench_value).all()
    assert "bench_value" not in FIELDS


def test_an_index_bar_off_the_calendar_does_not_reach_bench_value():
    saturday = np.datetime64("2026-01-10", "D")
    index = _index_bars(range(30), {})
    index = Bars(
        d=np.append(index.d, saturday),
        o=np.append(index.o, 1.0),
        h=np.append(index.h, 1.0),
        l=np.append(index.l, 1.0),
        c=np.append(index.c, 1.0),
        v=np.append(index.v, 1.0),
        value=np.append(index.value, 7.0),
    )
    p = build(CAL, ["AAA"], {"AAA": _stock(), "VNINDEX": index}, {}, {})
    assert p.bench_value.shape == (30,)
    assert 7.0 not in p.bench_value.tolist()


def test_bench_value_at_t_does_not_depend_on_data_after_t():
    t = 150
    stocks, bars, flows, ratios = _synth()
    cal = sessions({s: bars[s] for s in stocks}, min_bars=10)
    full = build(cal, stocks, bars, flows, ratios)
    cb, cf, cr = _cut(bars, flows, ratios, cal[t])
    short = build(cal[: t + 1], stocks, cb, cf, cr)
    assert np.isfinite(full.bench_value[: t + 1]).any()  # not vacuous: the synthetic index has a value
    assert np.isfinite(full.bench_value[t + 1 :]).any()
    np.testing.assert_array_equal(short.bench_value, full.bench_value[: t + 1])


def test_a_panel_built_without_bench_value_still_works():
    base = _build(["AAA", "BBB"], {"AAA": _stock(), "BBB": _stock()})
    p = Panel(base.symbols, base.dates, base.fields, base.universe, base.bench)  # task 1's positional form
    assert p.bench_value is None
    assert p.field("close").shape == (2, 30)
    assert p.bench.shape == (30,)
    assert "bench_value" in {f.name for f in dataclasses.fields(Panel)}  # a real field, not an attribute
    q = Panel(base.symbols, base.dates, base.fields, base.universe, base.bench, bench_value=np.ones(30))
    assert q.bench_value.shape == (30,)
