"""DB runner for the factor library: panel -> factors -> metrics -> mkt.factor* tables + text report.

`validate_all`, `metric_rows`, `ic_rows`, `report`, `due` and `maintain_plan` know no database;
`store_factors`, `run_validate` and `run_maintain` hold all SQL (docs/10 §15, plan A6 and A9).
"""

from __future__ import annotations

import dataclasses
import datetime as dt
import math
from dataclasses import dataclass

import numpy as np
import psycopg

from . import FACTORS_VERSION, db, factor_library, panel
from .factor_dsl import Node, canonical, mean_pairwise_nted, parse
from .factor_eval import (
    HORIZONS,
    MIN_CROSS_SECTION,
    THRESHOLDS,
    Daily,
    Metrics,
    decide,
    describe,
    half_years,
    validate,
)
from .factor_ops import evaluate

PRIMARY = 5  # accepted / rejected is decided at this horizon only (A6)
WARMUP_DAYS = 200  # calendar days of bars before the window (60-windows of derived series)
REVALIDATE_DAYS = 90
MAINTAIN_SESSIONS = 504  # the trailing 2 years (A9)
MIN_EVAL_DAYS = 60  # window dates with enough factor/label pairs at h=5 before a factor gets a verdict
CAVEAT = (
    "Caveat: names VCI dropped before 2026-11 are absent (survivorship); prices back-adjusted;"
    " thresholds calibrated on the full 2017–2026 sample"
)
METRIC_KEYS = ("factor", "horizon", "window_start", "window_end")
METRIC_COLS = (
    *METRIC_KEYS, "ic", "rank_ic", "icir", "rank_icir", "hit", "coverage", "turnover", "n_days",
    "direction", "accepted", "validated_at", "factors_version",
)  # fmt: skip
IC_KEYS = ("factor", "horizon", "d")
IC_COLS = (*IC_KEYS, "ic", "rank_ic", "n")


@dataclass(frozen=True)
class Result:
    name: str
    canonical: str
    metrics: dict[int, Metrics]
    daily: dict[int, Daily]
    accepted: bool  # decide() at the primary horizon
    evaluable: bool = True  # False: under MIN_EVAL_DAYS dates with enough pairs at h=5, so no verdict


def validate_all(panel, factors: dict[str, Node], start: dt.date, end: dt.date) -> list[Result]:
    """One factor at a time; only the per-date arrays of each factor are kept."""
    out = []
    for name, node in factors.items():
        values = evaluate(node, panel)
        both = {h: validate(values, panel, h, start, end) for h in HORIZONS}
        metrics = {h: m for h, (m, _) in both.items()}
        # evaluable = MIN_EVAL_DAYS dates had enough factor/label pairs. A constant factor has them (its
        # IC is undefined: a rejection); an all-NaN factor or an empty universe has too few (missing data).
        evaluable = int((both[PRIMARY][1].n >= MIN_CROSS_SECTION).sum()) >= MIN_EVAL_DAYS
        out.append(Result(name, canonical(node), metrics, {h: d for h, (_, d) in both.items()},
                          evaluable and decide(metrics[PRIMARY]), evaluable))  # fmt: skip
    return out


def _f(x) -> float | None:
    return None if x is None or math.isnan(x) else float(x)


def metric_rows(results: list[Result]) -> list[dict]:
    now = dt.datetime.now(dt.UTC)
    return [
        {
            "factor": r.name, "horizon": h, "window_start": m.start, "window_end": m.end,
            "ic": _f(m.ic), "rank_ic": _f(m.rank_ic), "icir": _f(m.icir), "rank_icir": _f(m.rank_icir),
            "hit": _f(m.hit), "coverage": _f(m.coverage), "turnover": _f(m.turnover),
            "n_days": m.n_days, "direction": m.direction, "accepted": r.evaluable and decide(m),
            "validated_at": now, "factors_version": FACTORS_VERSION,
        }
        for r in results
        for h, m in r.metrics.items()
    ]  # fmt: skip


def ic_rows(results: list[Result]) -> list[dict]:
    """One row per window session and horizon; IC is None where under 30 names (NULL = not computable)."""
    return [
        {"factor": r.name, "horizon": h, "d": d, "ic": _f(ic), "rank_ic": _f(ric), "n": int(n)}
        for r in results
        for h, daily in r.daily.items()
        for d, ic, ric, n in zip(daily.dates.astype(object), daily.ic, daily.rank_ic, daily.n, strict=True)
    ]


def store_factors(conn, results: list[Result], source: str) -> None:
    """Upsert name/expression/version; accepted -> active (stamping last_validated), else candidate.

    A retired row is never touched. A not evaluable factor keeps its status and last_validated (a new
    row is still inserted as a candidate).
    """
    today = dt.date.today()
    cur = conn.cursor()  # psycopg: executemany lives on the cursor, not the connection
    cur.executemany(
        "INSERT INTO mkt.factors (name, expression, source, status, last_validated, factors_version)"
        " VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT (name) DO UPDATE SET"
        " expression = EXCLUDED.expression, status = EXCLUDED.status,"
        " last_validated = COALESCE(EXCLUDED.last_validated, mkt.factors.last_validated),"
        " factors_version = EXCLUDED.factors_version WHERE mkt.factors.status <> 'retired'",
        [
            (
                r.name,
                r.canonical,
                source,
                "active" if r.accepted else "candidate",
                today if r.accepted else None,
                FACTORS_VERSION,
            )  # fmt: skip
            for r in results
            if r.evaluable
        ],
    )
    cur.executemany(
        "INSERT INTO mkt.factors (name, expression, source, status, factors_version)"
        " VALUES (%s, %s, %s, 'candidate', %s) ON CONFLICT (name) DO UPDATE SET"
        " expression = EXCLUDED.expression, factors_version = EXCLUDED.factors_version"
        " WHERE mkt.factors.status <> 'retired'",
        [(r.name, r.canonical, source, FACTORS_VERSION) for r in results if not r.evaluable],
    )


def _store(conn, results: list[Result]) -> int:
    n = db._upsert(conn, "factor_metrics", METRIC_KEYS, METRIC_COLS, metric_rows(results))
    return n + db._upsert(conn, "factor_ic_daily", IC_KEYS, IC_COLS, ic_rows(results))


def _num(x: float, spec: str = ".3f") -> str:
    return "n/a" if math.isnan(x) else format(x, spec)


def report(
    results: list[Result], start: dt.date, end: dt.date, universe: float | None = None, mode: str = "validate"
) -> str:
    n = len(results)
    unevaluable = [r.name for r in results if not r.evaluable]
    lines = [f"Factor validation {start} .. {end}: {n} factors", f"Thresholds: {describe(THRESHOLDS)}"]
    if universe is not None:
        lines.append(f"Mean universe size: {universe:.0f} names")
    for h in HORIZONS:
        acc = sum(r.evaluable and decide(r.metrics[h]) for r in results)
        lines.append(f"  horizon {h}: accepted {acc}, rejected {n - len(unevaluable) - acc}")
    if unevaluable:
        lines.append(f"  not evaluable: {', '.join(unevaluable)} (no data at h=5; not a rejection)")
    if held_names := held(results):
        if mode == "maintain":
            lines.append(
                f"  held on coverage: {', '.join(held_names)} (kept active; a data gap, not a verdict)"
            )
        else:
            lines.append(f"  failed on coverage only: {', '.join(held_names)} (set to candidate)")
    ranked = sorted(
        results, key=lambda r: -abs(x) if math.isfinite(x := r.metrics[PRIMARY].rank_icir) else math.inf
    )
    lines += [
        "",
        f"Top {min(10, n)} by |RankICIR| at h={PRIMARY}:  dir  IC  RankIC  RankICIR  hit  turnover  acc",
    ]
    for r in ranked[:10]:
        m = r.metrics[PRIMARY]
        lines.append(
            f"  {r.name:<16}{m.direction:+d}  {_num(m.ic)}  {_num(m.rank_ic)}  {_num(m.rank_icir, '.2f')}"
            f"  {_num(m.hit, '.2f')}  {_num(m.turnover, '.2f')}  {'yes' if r.accepted else 'no'}"
        )
    lines += ["", f"Half-years of the top 5 (h={PRIMARY}):  IC  RankIC  days"]
    for r in ranked[:5]:
        lines.append(f"  {r.name}")
        lines += [
            f"    {lab}  {_num(ic)}  {_num(ric)}  {days}"
            for lab, ic, ric, days in half_years(r.daily[PRIMARY])
        ]
    kept = [parse(r.canonical) for r in results if r.accepted]
    lines += [
        "",
        f"Diversity (mean NTED): accepted {_num(mean_pairwise_nted(kept), '.2f')},"
        f" all {_num(mean_pairwise_nted([parse(r.canonical) for r in results]), '.2f')}",
        CAVEAT,
    ]
    return "\n".join(lines)


def _mean_universe(pnl, start: dt.date, end: dt.date) -> float:
    inside = (pnl.dates >= np.datetime64(start, "D")) & (pnl.dates <= np.datetime64(end, "D"))
    return float(pnl.universe[:, inside].sum(axis=0).mean()) if inside.any() else 0.0


def _sessions(pnl, start: dt.date, end: dt.date) -> int:
    return int(((pnl.dates >= np.datetime64(start, "D")) & (pnl.dates <= np.datetime64(end, "D"))).sum())


def _fail(conn, rid: int, log, reason: str) -> int:
    db._finish_run(conn, rid, 0, reason)
    log(f"factors validate: {reason}")
    return 1


def run_validate(url: str, *, start: dt.date, end: dt.date | None, log=print) -> int:
    """Validate the seed library on [start, end]; store factors, metrics and per-date IC; print the report."""
    if end is not None and start > end:
        raise ValueError(f"start {start} is after end {end}")
    with psycopg.connect(url) as conn:
        rid = db._start_run(conn, "factors_validate")
        try:
            pnl = panel.load(conn, start=start - dt.timedelta(days=WARMUP_DAYS), end=end or dt.date.today())
            library = factor_library.library()
            if not pnl.symbols or not len(pnl.dates) or not library:
                reason = "the panel is empty" if not pnl.symbols or not len(pnl.dates) else "no factors"
                db._finish_run(conn, rid, 0, reason)
                log(f"factors validate: {reason}")
                return 1
            last = end or pnl.dates[-1].astype(dt.date)
            if not _sessions(pnl, start, last):
                return _fail(conn, rid, log, f"no panel session between {start} and {last}")
            if _sessions(pnl, start, last) < MIN_EVAL_DAYS:
                return _fail(conn, rid, log, f"under MIN_EVAL_DAYS = {MIN_EVAL_DAYS} sessions in the window")
            results = validate_all(pnl, library, start, last)
            if not any(r.evaluable for r in results):
                return _fail(conn, rid, log, "no factor could be evaluated in the window")
            store_factors(conn, results, "seed")
            total = _store(conn, results)
            text = report(results, start, last, _mean_universe(pnl, start, last))  # before the commit
            conn.commit()
            db._finish_run(conn, rid, total, None)
        except BaseException as e:  # book the failure (even on Ctrl-C/SIGTERM), then surface it
            db._book_failure(url, conn, rid, f"{type(e).__name__}: {e}"[:2000])
            raise
        log(text)
        return 0


def due(rows: list[dict], today: dt.date) -> list[str]:
    """Active factors never validated, last validated REVALIDATE_DAYS or more ago, or flagged for review
    since (review_requested_at set and not before the last validation)."""
    cutoff = today - dt.timedelta(days=REVALIDATE_DAYS)

    def stale(r: dict) -> bool:
        v, flag = r["last_validated"], r.get("review_requested_at")
        return v is None or v <= cutoff or (flag is not None and v <= flag)

    return [r["name"] for r in rows if r["status"] == "active" and stale(r)]


def held(results: list[Result]) -> list[str]:
    """Evaluable, not accepted, and it would pass at the primary horizon if coverage were not tested.

    A data gap (coverage, or no two consecutive valid sessions) is not a verdict: a NaN turnover passes.
    """
    ignore_coverage = dataclasses.replace(THRESHOLDS, coverage=0.0)

    def gap_tolerant(m: Metrics) -> Metrics:
        return dataclasses.replace(m, turnover=0.0) if math.isnan(m.turnover) else m

    return [
        r.name
        for r in results
        if r.evaluable and not r.accepted and decide(gap_tolerant(r.metrics[PRIMARY]), ignore_coverage)
    ]


def maintain_plan(results: list[Result]) -> tuple[list[str], list[str]]:
    """(names to retire, names to keep); a not evaluable or held (low coverage only) factor is in neither."""
    hold = set(held(results))
    retire = [r.name for r in results if r.evaluable and not r.accepted and r.name not in hold]
    return retire, [r.name for r in results if r.accepted]


def run_maintain(url: str, *, today: dt.date | None = None, log=print) -> int:
    """Re-validate the due active factors on the trailing 2 years; retire the ones that now fail."""
    today = today or dt.date.today()
    with psycopg.connect(url) as conn:
        rid = db._start_run(conn, "factors_maintain")
        try:
            cols = ("name", "expression", "status", "last_validated", "review_requested_at")
            rows = [
                dict(zip(cols, r, strict=True))
                for r in conn.execute(f"SELECT {', '.join(cols)} FROM mkt.factors")
            ]
            names = due(rows, today)
            if not names:
                db._finish_run(conn, rid, 0, None)
                log("factors maintain: nothing due")
                return 0
            expr, broken = {}, []
            for r in rows:
                if r["name"] in names:
                    try:
                        expr[r["name"]] = parse(r["expression"])
                    except ValueError as e:
                        broken.append(r["name"])
                        log(f"factors maintain: skipping {r['name']}: {e}")
            if not expr:
                db._finish_run(conn, rid, 0, "no due factor has a parseable expression")
                log("factors maintain: no due factor has a parseable expression")
                return 1
            pnl = panel.load(
                conn, start=today - dt.timedelta(days=MAINTAIN_SESSIONS * 3 // 2 + WARMUP_DAYS), end=today
            )
            if not pnl.symbols or not len(pnl.dates):
                db._finish_run(conn, rid, 0, "the panel is empty")
                log("factors maintain: the panel is empty")
                return 1
            n_win = min(MAINTAIN_SESSIONS, len(pnl.dates))
            first, last = (pnl.dates[i].astype(dt.date) for i in (-n_win, -1))
            results = validate_all(pnl, expr, first, last)
            if not any(r.evaluable for r in results):
                reason = "no due factor could be evaluated"
                if broken:
                    reason += f"; unparseable: {', '.join(broken)}"
                db._finish_run(conn, rid, 0, reason)
                log(f"factors maintain: {reason}")
                return 1
            total = _store(conn, results)
            retire, keep = maintain_plan(results)
            hold = held(results)
            unevaluable = [r.name for r in results if not r.evaluable]
            if retire:
                conn.execute(
                    "UPDATE mkt.factors SET status = 'retired', retired_at = %s"
                    " WHERE name = ANY(%s) AND status = 'active'",
                    (today, retire),
                )
            if keep:
                conn.execute(
                    "UPDATE mkt.factors SET last_validated = %s WHERE name = ANY(%s) AND status = 'active'",
                    (today, keep),
                )
            universe = _mean_universe(pnl, first, last)
            text = report(results, first, last, universe, mode="maintain")  # before the commit
            conn.commit()
            problems = [f"unparseable: {', '.join(broken)}"] if broken else []
            if unevaluable:
                problems.append(f"not evaluable: {', '.join(unevaluable)}")
            if hold:
                problems.append(f"coverage below threshold: {', '.join(hold)}")
            error = "; ".join(problems) or None
            db._finish_run(conn, rid, total, error)
        except BaseException as e:
            db._book_failure(url, conn, rid, f"{type(e).__name__}: {e}"[:2000])
            raise
        log(text)
        for name in unevaluable:
            log(f"not evaluable: {name}")
        for r in results:
            if r.name in hold:
                cov = r.metrics[PRIMARY].coverage
                shown = math.floor(cov * 1000) / 1000  # never rounds up to the threshold
                log(f"held: {r.name} (coverage {shown:.3f} < {THRESHOLDS.coverage:g})")
        if retire:
            log("retired: " + ", ".join(retire))
        return 1 if error else 0
