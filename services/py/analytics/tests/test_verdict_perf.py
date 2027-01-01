"""Rules these tests hold (VL-VERDICT-PERF):

1. Fill always takes the oldest missing session, at most CHUNK sessions, and never the RECENT newest ones.
2. Three runs in a row without progress stop the filling; one good run resets that.
3. No run starts without enough free memory.
4. Statistics only cover the unbroken block of scored sessions that ends at the newest one.
5. "Enough data" needs both 200 trades and 2 years of scores.
"""

import datetime as dt
import random

import numpy as np
import pytest
from test_backtest_runner import CAL, _flat_bars, _row

from horsemoon_analytics import __main__ as cli
from horsemoon_analytics import backtest_runner
from horsemoon_analytics import verdict_perf as vp
from horsemoon_analytics.backtest_runner import Data, Rule, run_rule

D0 = dt.date(2023, 1, 2)
NOW = dt.datetime(2027, 1, 31, 6, 0, tzinfo=dt.UTC)


def _days(n):
    return [D0 + dt.timedelta(days=i) for i in range(n)]


def _brute(days, scored):
    missing = [d for d in days[: max(len(days) - vp.RECENT, 0)] if d not in scored]
    block = None
    for i, d in enumerate(days):
        if all(x in scored for x in days[i:]):
            block = d
            break
    return (missing[0] if missing else None), block


def test_history_and_window_hold_on_random_gaps():
    rnd = random.Random(20270101)
    seen = {"complete": 0, "missing": 0, "short": 0, "cut": 0, "none_filled": 0}
    for _ in range(600):
        days = _days(rnd.randint(0, 90))
        p = rnd.choice([0.0, 0.02, 0.3, 1.0])
        scored = {d for d in days if rnd.random() >= p}
        h = vp.history(days, scored)
        first, block = _brute(days, scored)
        assert (h.first_missing, h.block_start) == (first, block)
        seen["short"] += len(days) <= vp.RECENT
        if first is None:
            seen["complete"] += 1
            continue
        seen["missing"] += 1
        i = days.index(first)
        assert h.filled_to == (days[i - 1] if i else None)
        seen["none_filled"] += i == 0
        end, n = vp.window(days, first)
        j = days.index(end)
        assert 1 <= n <= vp.CHUNK and j - n + 1 == i  # starts at the oldest missing session
        assert j < len(days) - vp.RECENT
        seen["cut"] += n < vp.CHUNK
        assert n == vp.CHUNK or j == len(days) - vp.RECENT - 1  # shorter only at the recent edge
    assert all(seen.values()), seen


def test_filling_in_steps_reaches_complete():
    days = _days(200)
    scored = set(days[150:])
    steps = 0
    while (first := vp.history(days, scored).first_missing) is not None:
        end, n = vp.window(days, first)
        i = days.index(end)
        scored |= set(days[i - n + 1 : i + 1])
        steps += 1
    assert steps == 5 and vp.history(days, scored).block_start == days[0]


@pytest.mark.parametrize(
    ("statuses", "want"),
    [
        ([], False),
        (["failed"] * 2, False),
        (["failed"] * 3, True),
        (["failed", "running", "failed"], True),  # a killed run stays 'running'
        (["failed", "failed", "ok"], False),
        (["ok", "failed", "failed"], False),
        (["failed", "failed", "failed", "ok"], True),
    ],
)
def test_gave_up(statuses, want):
    assert vp.gave_up(statuses) is want


def test_state():
    day = dt.timedelta(days=1)
    assert vp.state(None, ["failed"] * 3, None, NOW) == "complete"
    assert vp.state(D0, [], None, NOW) == "filling"
    assert vp.state(D0, ["ok"], NOW - 14 * day, NOW) == "filling"
    assert vp.state(D0, ["ok"], NOW - 15 * day, NOW) == "stalled"
    assert vp.state(D0, ["failed"] * 3, NOW - day, NOW) == "stalled"


def test_enough_needs_both_trades_and_years():
    a, b = dt.date(2023, 1, 3), dt.date(2025, 1, 3)
    assert vp.enough(200, a, b)
    assert not vp.enough(199, a, b)
    assert not vp.enough(5000, a, b - dt.timedelta(days=1))
    assert not vp.enough(0, a, b)


def _mem(avail_mb, swap_mb):
    return f"MemTotal: 2000000 kB\nMemAvailable: {avail_mb * 1024} kB\nSwapFree: {swap_mb * 1024} kB\n"


def test_memory_ok():
    assert vp.memory_ok(_mem(600, 1000))
    assert not vp.memory_ok(_mem(599, 4000))  # swap alone is not enough
    assert not vp.memory_ok(_mem(600, 999))
    assert not vp.memory_ok("")


def test_span_keeps_signals_of_a_filtered_load():
    """Rows of one verdict only: `span` tells where the scores start, so the first change still counts."""
    rows = [_row("AAA", 3, verdict="entry"), _row("AAA", 4, verdict="entry")]
    bars = {"AAA": _flat_bars()}
    data = Data(rows, bars, {"AAA": "HOSE"}, {}, CAL, span=(CAL[0], CAL[-1]))
    full = Data([_row("AAA", 0, verdict="out"), *rows], bars, {"AAA": "HOSE"}, {}, CAL)
    a, b = (run_rule(x, Rule("verdict", "entry")) for x in (data, full))
    assert a["candidates"] == b["candidates"] == 1
    assert a["summary"] == b["summary"]
    edge = Data(rows, bars, {"AAA": "HOSE"}, {}, CAL, span=(CAL[3], CAL[-1]))
    assert run_rule(edge, Rule("verdict", "entry"))["candidates"] == 0  # in force on the first session


def test_span_drives_the_gate_split():
    two = (np.datetime64("2023-01-02"), np.datetime64("2026-01-02"))
    rows = [_row("AAA", 3)]
    data = Data(rows, {"AAA": _flat_bars()}, {"AAA": "HOSE"}, {}, CAL, span=two)
    res = run_rule(data, Rule("verdict", "entry"))
    assert res["gate"]["split"] == dt.date(2024, 1, 2)


def test_cli_routes(monkeypatch):
    calls = []
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", "x")
    monkeypatch.setattr(vp, "fill", lambda url, force: calls.append(("fill", url, force)) or 1)
    monkeypatch.setattr(vp, "publish", lambda url: calls.append(("publish", url)) or 0)
    assert cli.main(["verdicts", "fill", "--force"]) == 1
    assert cli.main(["verdicts", "publish"]) == 0
    assert calls == [("fill", "x", True), ("publish", "x")]


def test_verdicts_are_backtest_rules():
    assert all(backtest_runner.parse_rule(f"verdict={v}") for v in vp.VERDICTS)
