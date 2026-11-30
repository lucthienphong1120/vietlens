import contextlib
from datetime import date

import pytest
from analytics_synth import END, make_inputs
from test_screener_schema import CONTRACT

from horsemoon_analytics import pipeline
from horsemoon_analytics.rationale import check_shape
from horsemoon_common.enums import Stage, Verdict

PLAN_STAGES = {Stage.BASE_EARLY.value, Stage.NEAR_PIVOT.value, Stage.BREAKOUT.value, Stage.EXTENDED.value}


@pytest.fixture(scope="module")
def out(synthetic_inputs):
    return pipeline.compute(synthetic_inputs, end=END, days=30)


def test_every_table_has_rows(out):
    assert out.missing == {}
    for name in ("indicators", "scores", "sector_waves", "regime", "breadth", "brief", "signals"):
        assert getattr(out, name), name


def test_scores_cover_universe_each_day(out):
    last = [r for r in out.scores if r["d"] == END]
    assert len(last) == 30
    assert len({r["d"] for r in out.scores}) == 30
    for r in last:
        assert r["verdict"] in {v.value for v in Verdict}
        assert 0 <= r["early_score"] <= 100
        assert (r["plan"] is not None) == (r["stage"] in PLAN_STAGES), r["symbol"]
        check_shape(r["rationale"])
    older = [r for r in out.scores if r["d"] != END]
    assert all(r["rationale"] is None for r in older)  # rationale only for the run date


def test_hpg_breakout_detected_with_signal(out):
    hpg = next(r for r in out.scores if r["d"] == END and r["symbol"] == "HPG")
    assert hpg["stage"] == Stage.BREAKOUT.value
    assert hpg["pivot_dist"] > 0 and hpg["vol_x"] > 1.4
    ind = next(r for r in out.indicators if r["d"] == END and r["symbol"] == "HPG")
    assert ind["pivot"] == 20_050 and ind["base_status"] == "broken_out"
    assert any(s["symbol"] == "HPG" and s["type"] == "breakout" for s in out.signals)
    text = " ".join(a["summary"] for a in hpg["rationale"]["analysts"])
    assert "20.05" in str(hpg["rationale"]) and text


def test_sector_waves_weekly_history_and_levels(out):
    codes = {r["sector_code"] for r in out.sector_waves}
    assert {"2000", "2300", "2350", "5300", "8300"} <= codes
    tail = [r for r in out.sector_waves if r["sector_code"] == "2300"]
    assert len(tail) >= 12
    last = max(tail, key=lambda r: r["d"])
    assert last["d"] == END and last["phase"] in {"improving", "leading", "weakening", "lagging"}
    assert 0 <= last["score"] <= 100 and 0 < last["share"] < 100
    assert last["foreign_net"] is not None


def test_regime_breadth_brief(out):
    reg = next(r for r in out.regime if r["d"] == END)
    assert 0 <= reg["exposure_pct"] <= 100 and reg["exposure_pct"] % 5 == 0
    assert {"since", "sessions", "distributionWindow", "distributionThreshold", "reasons"} <= set(
        reg["rationale"]
    )
    assert len(reg["rationale"]["reasons"]) == 3
    exchanges = {r["exchange"] for r in out.breadth if r["d"] == END}
    assert exchanges == {"ALL", "HOSE"}
    brief = next(r for r in out.brief if r["d"] == END)
    assert len(brief["lines"]) >= 3 and all(isinstance(x, str) and x for x in brief["lines"])


def test_without_index_reports_missing_outputs():
    res = pipeline.compute(make_inputs(n=400, with_index=False), end=END, days=1)
    assert "regime" in res.missing and "sector_waves" in res.missing
    assert res.scores and all(r["rs_momentum"] is None for r in res.scores)
    assert pipeline.exit_code(res) == 1


def test_no_bars_means_failure():
    empty = make_inputs(n=400)
    empty.bars.clear()
    res = pipeline.compute(empty, end=END, days=1)
    assert "scores" in res.missing and pipeline.exit_code(res) == 1


def test_symbol_filter_limits_scores(synthetic_inputs):
    res = pipeline.compute(synthetic_inputs, end=END, days=1, symbols=("HPG", "S01"))
    assert {r["symbol"] for r in res.scores} == {"HPG", "S01"}


def test_end_date_before_data_has_no_rows(synthetic_inputs):
    res = pipeline.compute(synthetic_inputs, end=date(2000, 1, 3), days=1)
    assert pipeline.exit_code(res) == 1


def test_flow_window_requires_complete_daily_coverage():
    import numpy as np

    dates = np.array(["2026-01-05", "2026-01-06", "2026-01-07"], dtype="datetime64[D]")
    complete = pipeline.Flows(dates, np.array([1.0, 2.0, 3.0]), np.zeros(3))
    partial_value = pipeline.Flows(dates, np.array([1.0, np.nan, 3.0]), np.zeros(3))
    partial_date = pipeline.Flows(dates[[0, 2]], np.array([1.0, 3.0]), np.zeros(2))

    assert pipeline._window_sum(complete, "foreign", dates[0], dates[-1], dates) == 6.0
    assert pipeline._window_sum(partial_value, "foreign", dates[0], dates[-1], dates) is None
    assert pipeline._window_sum(partial_date, "foreign", dates[0], dates[-1], dates) is None


def test_weekend_end_date_still_writes_rationale(synthetic_inputs):  # review F3
    res = pipeline.compute(synthetic_inputs, end=date(2026, 11, 8), days=1)
    assert res.days == [END]
    assert all(r["rationale"] is not None for r in res.scores)


def test_missing_index_bar_on_week_end_keeps_sector_waves(synthetic_inputs):  # review F2
    import copy

    import numpy as np

    inp = copy.deepcopy(synthetic_inputs)
    b = inp.bars["VNINDEX"]
    drop = np.flatnonzero(b.d == np.datetime64("2026-08-28"))
    keep = np.ones(len(b.d), bool)
    keep[drop] = False
    for f in ("d", "o", "h", "l", "c", "v", "value"):
        setattr(b, f, getattr(b, f)[keep])
    res = pipeline.compute(inp, end=END, days=1)
    full = pipeline.compute(synthetic_inputs, end=END, days=1)
    assert max(r["d"] for r in res.sector_waves) == END
    assert len(res.sector_waves) >= len(full.sector_waves) - 10


def _relative_to_bench(inp, sym: str, sign: int, weeks: int = 15) -> None:
    """Make `sym` flat vs the index, then outperform (sign=1) or trail (sign=-1) it for `weeks`."""
    import numpy as np

    b, idx = inp.bars[sym], inp.bars["VNINDEX"]
    rel = np.ones(len(b.d))
    n = weeks * 5
    rel[-n:] = np.exp(sign * np.linspace(0, 0.4, n))
    b.c = (idx.c * rel).round()


def test_stock_waves_leader_and_laggard(synthetic_inputs):
    import copy

    import numpy as np

    inp = copy.deepcopy(synthetic_inputs)
    _relative_to_bench(inp, "S01", +1)
    _relative_to_bench(inp, "S02", -1)
    short = inp.bars["S03"]  # 50 weeks of history: below the 62 the RRG math needs
    for f in ("d", "o", "h", "l", "c", "v", "value"):
        setattr(short, f, getattr(short, f)[-250:])
    res = pipeline.compute(inp, end=END, days=1)

    rows = res.stock_waves
    by_sym: dict[str, list] = {}
    for r in rows:
        by_sym.setdefault(r["symbol"], []).append(r)
    assert set(by_sym["S01"][0]) >= {"symbol", "d", "rs_ratio", "rs_momentum", "phase"}
    assert all(len(v) <= 12 for v in by_sym.values())
    assert len(by_sym["S01"]) == 12
    assert len({r["d"] for r in by_sym["S01"]}) == 12  # one row per week
    assert by_sym["S01"] and max(r["d"] for r in by_sym["S01"]) == END

    now = {s: max(v, key=lambda r: r["d"]) for s, v in by_sym.items()}
    assert now["S01"]["rs_ratio"] > 100
    assert now["S02"]["rs_ratio"] < 100
    assert now["S01"]["phase"] in {"leading", "weakening", "lagging", "improving"}
    assert "S03" not in by_sym  # too little history: no row, not plotted
    assert "VNINDEX" not in by_sym
    assert all(np.isfinite(r["rs_ratio"]) and np.isfinite(r["rs_momentum"]) for r in rows)


def test_stock_waves_need_the_index(synthetic_inputs):
    import copy

    inp = copy.deepcopy(synthetic_inputs)
    del inp.bars["VNINDEX"]
    res = pipeline.compute(inp, end=END, days=1)
    assert res.stock_waves == []


def test_symbol_subset_marks_market_tables_partial(synthetic_inputs):  # review S1
    res = pipeline.compute(synthetic_inputs, end=END, days=1, symbols=("HPG",))
    assert res.partial is True
    assert pipeline.compute(synthetic_inputs, end=END, days=1).partial is False


def test_missing_traded_value_falls_back_to_close_times_volume():  # WS-A: value NULL before 04/2025
    import numpy as np

    inp = make_inputs(n=400)
    for sym, b in inp.bars.items():
        if sym != "VNINDEX":
            b.value[:-30] = np.nan
    res = pipeline.compute(inp, end=END, days=1)
    hpg = next(r for r in res.indicators if r["symbol"] == "HPG")
    assert hpg["value20"] is not None
    reg = res.regime[-1]
    assert reg["breadth"] is not None


def test_downtrend_summary_states_the_rule_not_a_false_ma50_claim():  # live HPG 06/11: close > MA50 < MA200
    from horsemoon_analytics.rationale import tech_downtrend_summary

    assert tech_downtrend_summary(close=21_200, ma50=21_013, ma200=22_948) == (
        "Xu hướng giảm: giá dưới MA200 và MA50 nằm dưới MA200."
    )
    assert tech_downtrend_summary(close=20_000, ma50=21_013, ma200=22_948) == (
        "Xu hướng giảm, giá nằm dưới MA50 và MA200."
    )


SCREENER_KEYS = set(CONTRACT)  # the plan's storage contract, one key per column


def test_screener_rows_cover_scores_each_day(out):
    from horsemoon_analytics.screener import SCREENER_VERSION

    scored = {(r["symbol"], r["d"]) for r in out.scores}
    rows = {(r["symbol"], r["d"]) for r in out.screener}
    assert len(rows) == len(out.screener), "duplicate (symbol, d)"
    assert rows == scored and len({d for _, d in rows}) == 30
    for r in out.screener:
        assert r["model_version"] == SCREENER_VERSION
        assert set(r) == SCREENER_KEYS, set(r) ^ SCREENER_KEYS
    assert "screener" in pipeline.Outputs.TABLES  # zero rows must fail the run (no-zero-output-success)


def test_screener_rows_carry_the_session_close_and_return(out, synthetic_inputs):
    hpg = next(r for r in out.screener if r["symbol"] == "HPG" and r["d"] == END)
    b = synthetic_inputs.bars["HPG"]
    assert hpg["c"] == int(b.c[-1]) == 20_600
    assert hpg["ref"] == int(b.c[-2])  # HOSE: reference = previous close
    assert hpg["r1"] == pytest.approx(b.c[-1] / b.c[-2] - 1, abs=1e-6)
    assert hpg["r1"] > 0.0 and hpg["band_breach"] is False
    assert hpg["spark"][-1] == 20_600 and len(hpg["spark"]) == 21


def test_screener_follows_the_symbol_filter(synthetic_inputs):
    res = pipeline.compute(synthetic_inputs, end=END, days=1, symbols=("HPG", "S01"))
    assert {r["symbol"] for r in res.screener} == {"HPG", "S01"}


def _jump_last_bar(inp, sym: str, pct: float, exchange: str) -> None:
    b = inp.bars[sym]
    prev = b.c[-2]
    c = round(prev * (1 + pct), -1)
    b.c[-1], b.o[-1] = c, prev
    b.h[-1], b.l[-1] = max(c, prev) * 1.001, min(c, prev) * 0.999
    inp.symbols[sym].exchange = exchange


def test_band_breach_is_logged_in_notes(synthetic_inputs):
    import copy

    inp = copy.deepcopy(synthetic_inputs)
    _jump_last_bar(inp, "S01", +0.12, "HOSE")  # beyond 7%: a data error, not a price move
    _jump_last_bar(inp, "S02", +0.08, "HNX")  # beyond HOSE's 7% but inside HNX's 10%
    _jump_last_bar(inp, "S03", +0.14, "UPCOM")  # inside UPCOM's 15%
    _jump_last_bar(inp, "S04", +0.069, "HOSE")  # just inside 7% (+0.001 tolerance)
    res = pipeline.compute(inp, end=END, days=1)

    flag = {r["symbol"]: r["band_breach"] for r in res.screener if r["d"] == END}
    assert flag["S01"] is True
    assert [flag[s] for s in ("S02", "S03", "S04", "HPG")] == [False] * 4
    lines = [n for n in res.notes if n.startswith("screener:")]
    assert len(lines) == 1, res.notes
    assert "S01" in lines[0] and "+12" in lines[0]
    assert not any(s in lines[0] for s in ("S02", "S03", "S04", "HPG"))


def test_no_band_breach_means_no_screener_note(out):
    assert not any(n.startswith("screener:") for n in out.notes)


def test_partial_run_does_not_write_screener_rows(synthetic_inputs, monkeypatch):  # review S2
    from horsemoon_analytics import db

    written: list[str] = []
    monkeypatch.setattr(db, "_upsert", lambda conn, table, keys, cols, rows: written.append(table) or 0)
    res = pipeline.compute(synthetic_inputs, end=END, days=1, symbols=("HPG",))
    assert res.partial is True

    class Conn:
        def execute(self, *a, **k):
            pass

        def cursor(self):
            raise AssertionError("signals write is out of scope here")

    with contextlib.suppress(AssertionError):
        db.write_outputs(Conn(), res, symbols=("HPG",))
    assert "screener_daily" not in written
