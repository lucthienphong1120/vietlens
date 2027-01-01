"""DB runner for signal backtests: stored scores -> rule -> `Signal`s -> `backtest.run` -> text report.

Pure parts (`parse_rule`, `build_signals`, `run_rule`, `report`) know no database; `load` holds all SQL.
Rules (one per run): `verdict=<early|entry|pullback|watch>`, `early>=<int>`, `convergence>=<int>`.
Entry is on the transition only (rule true on d, not true on the previous market session); fills follow
the VNINDEX calendar; one open position per symbol (docs/10-analytics-methodology.md §11).
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np

from horsemoon_common.enums import Stage

from . import MODEL_VERSION
from .backtest import (
    MAX_HOLD,
    ROUND_TRIP_FEES,
    SLIPPAGE_PER_SIDE,
    Signal,
    Skip,
    Trade,
    gate,
    run,
    simulate,
    summary,
    walk_forward,
)
from .pipeline import INDEX_CODE, Bars
from .trade_plan import build_plan

VERDICTS = ("early", "entry", "pullback", "watch")
FORMS = "verdict=<early|entry|pullback|watch>, early>=<int>, convergence>=<int>"
LIMIT_DAYS = 5  # sessions a pullback (extended) limit order stays open
WARMUP_DAYS = 400  # calendar days of bars before the first score date (high252 needs ~252 sessions)


@dataclass(frozen=True)
class Rule:
    column: str  # "verdict" | "early_score" | "convergence"
    value: str | int


@dataclass(frozen=True)
class ScoreRow:
    symbol: str
    d: np.datetime64
    verdict: str
    stage: str
    convergence: int
    early_score: int
    pivot: float | None
    ma20: float | None
    atr14: float | None
    illiquid: bool = False  # scores_daily.flags contains "illiquid"


@dataclass(frozen=True)
class Data:
    rows: list[ScoreRow]
    bars: dict[str, Bars]
    exchanges: dict[str, str]
    regimes: dict[np.datetime64, str]
    calendar: np.ndarray  # datetime64[D], sorted
    # First and last score date of the range when `rows` holds only some verdicts; None: read from `rows`.
    span: tuple[np.datetime64, np.datetime64] | None = None


def parse_rule(text: str) -> Rule:
    t = text.strip()
    if m := re.fullmatch(r"verdict=(\w+)", t):
        if m[1] in VERDICTS:
            return Rule("verdict", m[1])
    elif m := re.fullmatch(r"(early|convergence)>=(\d+)", t):
        return Rule("early_score" if m[1] == "early" else "convergence", int(m[2]))
    raise ValueError(f"bad rule {text!r}; accepted: {FORMS}")


def _true(row: ScoreRow, rule: Rule) -> bool:
    v = getattr(row, rule.column)
    return v == rule.value if rule.column == "verdict" else v >= rule.value


def build_signals(
    data: Data, rule: Rule, include_illiquid: bool = False, limit_days: int = LIMIT_DAYS
) -> tuple[list[Signal], list[Skip]]:
    cal = data.calendar
    held = {(r.symbol, r.d) for r in data.rows if _true(r, rule)}
    first = data.span[0] if data.span else min((r.d for r in data.rows), default=None)
    signals: list[Signal] = []
    skipped: list[Skip] = []
    for r in sorted(data.rows, key=lambda r: (r.symbol, r.d)):
        if r.d == first or (r.symbol, r.d) not in held:
            continue
        i = int(np.searchsorted(cal, r.d))
        if i > 0 and (r.symbol, cal[i - 1]) in held:
            continue
        if r.illiquid and not include_illiquid:
            skipped.append(Skip(r.symbol, r.d, "illiquid"))
            continue
        stage = Stage(r.stage)
        b = data.bars.get(r.symbol)
        j = int(np.searchsorted(b.d, r.d)) if b is not None else 0
        if b is None or j >= len(b.d) or b.d[j] != r.d:
            skipped.append(Skip(r.symbol, r.d, "no_bar"))
            continue
        exchange = data.exchanges[r.symbol]
        plan = build_plan(
            stage=stage, close=b.c[j], pivot=r.pivot, ma20=r.ma20, atr14=r.atr14,
            low10=b.l[max(0, j - 9) : j + 1].min(), high252=b.h[max(0, j - 251) : j + 1].max(),
            exchange=exchange, regime_mult=None,
        )  # fmt: skip
        if plan is None:
            skipped.append(Skip(r.symbol, r.d, "no_plan"))
            continue
        limit = stage is Stage.EXTENDED  # pullback plan: resting limit buy at the plan's entry price
        trig = plan.entry if limit else plan.trig  # entry = close clamped into the zone; sl/tp1 hang off it
        if trig >= plan.tp1 or plan.sl >= trig:
            skipped.append(Skip(r.symbol, r.d, "bad_levels"))
            continue
        k = int(np.searchsorted(cal, r.d, side="right"))
        if k < len(cal):  # else the last calendar date: left to simulate ("no_bar")
            n = int(np.searchsorted(b.d, cal[k]))
            if n >= len(b.d) or b.d[n] != cal[k]:
                skipped.append(Skip(r.symbol, r.d, "no_next_session"))
                continue
            if not limit and b.v[n] == 0:  # a limit order waits; simulate passes over zero-volume bars
                skipped.append(Skip(r.symbol, r.d, "no_volume"))
                continue
            if not limit and b.o[n] > plan.hi:  # a stop order fills at max(open, trig): above the zone
                skipped.append(Skip(r.symbol, r.d, "above_zone"))
                continue
        tags = {"year": str(r.d)[:4], "stage": r.stage, "regime": data.regimes.get(r.d)}
        valid = limit_days if limit else 1
        signals.append(
            Signal(r.symbol, r.d, exchange, trig, plan.sl, plan.tp1, tags, limit, valid, plan.entry)
        )
    return signals, skipped


def run_rule(
    data: Data,
    rule: Rule,
    max_hold: int = MAX_HOLD,
    include_illiquid: bool = False,
    limit_days: int = LIMIT_DAYS,
) -> dict:
    if limit_days < 1:
        raise ValueError(f"limit_days must be >= 1, got {limit_days}")
    signals, skipped = build_signals(data, rule, include_illiquid, limit_days)
    candidates = len(signals) + len(skipped)
    kept: list[Signal] = []
    exit_d: dict[str, np.datetime64] = {}  # symbol -> exit date of its last trade
    for s in signals:  # build_signals yields them by symbol, then date
        if s.symbol in exit_d and s.d <= exit_d[s.symbol]:
            skipped.append(Skip(s.symbol, s.d, "in_position"))
            continue
        kept.append(s)
        out = simulate(s, data.bars, max_hold)
        if isinstance(out, Trade):
            exit_d[s.symbol] = out.exit_d
    result = run(kept, data.bars, {"max_hold": max_hold, "group_by": ("year", "stage", "regime")})
    result["skipped"] = skipped + result["skipped"]
    days = list(data.span) if data.span else [r.d for r in data.rows]
    split = gate_split(result["trades"], min(days).astype(date), max(days).astype(date)) if days else None
    return {
        **result,
        "candidates": candidates,
        "max_hold": max_hold,
        "limit_days": limit_days,
        "gate": split,
    }


def gate_split(trades: list[Trade], first: date, last: date) -> dict | None:
    """§11 gate with the last 2 years of scores as the hold-out; None when the scores span 2 years or less."""
    split = walk_forward([first, last])[1][0]
    if split <= first:
        return None
    cut = np.datetime64(split, "D")
    test = [t for t in trades if t.signal_d <= cut]
    oos = [t for t in trades if t.signal_d > cut]
    return {
        **gate(test, oos),
        "split": split,
        "n_test": len(test),
        "n_oos": len(oos),
        "mean_r_test": summary(test)["mean_r"],
        "mean_r_oos": summary(oos)["mean_r"],
    }


def _pct(x: float | None) -> str:
    return "n/a" if x is None else f"{x * 100:.1f}%"


def _num(x: float | None) -> str:
    return "n/a" if x is None else f"{x:.2f}"


def _gate_line(g: dict | None) -> str:
    if g is None:
        return "Gate §11: n/a (needs more than 2 years of scores)"

    def ok(key: str) -> str:
        return "ok" if g[key] else "FAIL"

    return (
        f"Gate §11 (hold-out after {g['split']}): test n {g['n_test']} mean R {_num(g['mean_r_test'])},"
        f" hold-out n {g['n_oos']} mean R {_num(g['mean_r_oos'])}; signals {ok('signals')},"
        f" mean R {ok('mean_r')}, hold-out {ok('oos')} -> {'PASS' if g['pass'] else 'FAIL'}"
    )


def report(result: dict, rule_text: str, first: date, last: date) -> str:
    trades, s = result["trades"], result["summary"]
    lines = [
        f"Backtest {rule_text}  scores {first} .. {last}",
        f"Costs: fees {_pct(ROUND_TRIP_FEES)} round trip, slippage {_pct(SLIPPAGE_PER_SIDE)} per side;"
        f" max_hold {result['max_hold']} sessions; pullback limit orders valid {result['limit_days']}",
        "",
        f"Candidates: {result['candidates']}",
    ]
    lines += [f"  skipped {k}: {v}" for k, v in sorted(Counter(x.reason for x in result["skipped"]).items())]
    lines.append(f"Trades: {len(trades)}")
    if trades:
        lines.append(
            f"  win-rate {_pct(s['win_rate'])}  mean R {_num(s['mean_r'])}"
            f"  mean sessions {_num(s['mean_sessions'])}"
        )
        lines.append(
            "  exits: " + ", ".join(f"{k} {v}" for k, v in sorted(Counter(t.reason for t in trades).items()))
        )
        for key, groups in result["by"].items():
            lines += ["", f"By {key}:  n  win-rate  mean R  sessions"]
            for v, g in sorted(groups.items(), key=lambda kv: str(kv[0])):
                lines.append(
                    f"  {v or 'none':<18}{g['n']:>4}  {_pct(g['win_rate']):>8}  {_num(g['mean_r']):>6}"
                    f"  {_num(g['mean_sessions']):>8}"
                )
    lines += [
        "",
        f"Sharpe {_num(result['sharpe'])}  MDD {_pct(result['mdd'])}"
        f"  turnover {_num(result['turnover'])} per year",
        _gate_line(result.get("gate")),
        f"Caveat: one model version ({MODEL_VERSION}), listed names only, equal-weight curve;"
        " R is in planned-risk units; the gate split is not a tuned walk-forward.",
    ]
    return "\n".join(lines)


def load(conn, *, start: date | None, end: date | None, verdict: str | None = None) -> Data:
    """All SQL of the runner (read-only SELECTs). Bars cover the symbols with score rows plus VNINDEX.
    `verdict` keeps only the rows with that verdict (enough for its own rule, far less memory)."""
    from .db import _arr, _dates

    # The 2M-row score join goes parallel, and the dev container's /dev/shm is too small for the workers.
    conn.execute("SET max_parallel_workers_per_gather = 0")
    rows = [
        ScoreRow(
            r[0],
            np.datetime64(r[1], "D"),
            r[2],
            r[3],
            r[4],
            r[5],
            *(None if x is None else float(x) for x in r[6:9]),
            r[9],
        )
        for r in conn.execute(
            "SELECT s.symbol, s.d, s.verdict, s.stage, s.convergence, s.early_score, i.pivot, i.ma20,"
            " i.atr14, 'illiquid' = ANY(COALESCE(s.flags, '{}'))"
            " FROM mkt.scores_daily s JOIN mkt.indicators_daily i ON i.symbol = s.symbol AND i.d = s.d"
            " WHERE s.model_version = %(mv)s AND (%(start)s::date IS NULL OR s.d >= %(start)s)"
            " AND (%(end)s::date IS NULL OR s.d <= %(end)s)"
            " AND (%(verdict)s::text IS NULL OR s.verdict = %(verdict)s) ORDER BY s.d, s.symbol",
            {"mv": MODEL_VERSION, "start": start, "end": end, "verdict": verdict},
        )
    ]
    if not rows:
        return Data([], {}, {}, {}, np.array([], dtype="datetime64[D]"))
    first = rows[0].d.astype(date)
    symbols = sorted({r.symbol for r in rows} | {INDEX_CODE})
    bars = {
        r[0]: Bars(_dates(r[1]), *(_arr(x) for x in r[2:]))
        for r in conn.execute(
            "SELECT symbol, array_agg(d ORDER BY d), array_agg(o ORDER BY d), array_agg(h ORDER BY d),"
            " array_agg(l ORDER BY d), array_agg(c ORDER BY d), array_agg(v ORDER BY d),"
            " array_agg(value ORDER BY d) FROM mkt.ohlcv_daily WHERE d >= %s AND symbol = ANY(%s)"
            " GROUP BY symbol",
            (first - timedelta(days=WARMUP_DAYS), symbols),
        )
    }
    if INDEX_CODE not in bars:
        raise ValueError(f"no {INDEX_CODE} bars: cannot build the market calendar")
    exchanges = dict(conn.execute("SELECT symbol, exchange FROM mkt.symbols").fetchall())
    regimes = {
        np.datetime64(d, "D"): state for d, state in conn.execute("SELECT d, state FROM mkt.market_regime")
    }
    # VNINDEX stays in `bars`: backtest._equity unions all bar dates, so it only adds market sessions.
    return Data(rows, bars, exchanges, regimes, bars[INDEX_CODE].d)
