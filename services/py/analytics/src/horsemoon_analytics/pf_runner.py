"""DB runner for the factor screener and the portfolio backtest (docs/10 §16): `factors screen` and
`factors backtest`.

`load_context` holds all the SQL reads; everything else is computed by the pure pf_* modules. Both runs
book themselves in mkt.ingestion_runs like task 1's runners: the report is built before the commit, and
a failure is booked and re-raised. A dry-run backtest opens the connection read-only and books nothing.
"""

from __future__ import annotations

import dataclasses
import datetime as dt
import math
from dataclasses import dataclass

import numpy as np
import psycopg
from psycopg.types.json import Jsonb

from . import FACTORS_VERSION, db, factor_select, panel, pf_market, pf_report, pf_sim, pf_walkforward
from .breadth import PRICE_BAND
from .factor_dsl import parse
from .factor_ensemble import scores
from .factor_eval import THRESHOLDS, describe
from .pf_params import PARAMS
from .pf_walkforward import Context

MARKET_START = dt.date(2016, 1, 1)
INFO_KEYS = ("d",)
INFO_COLS = (
    "d", "trend", "volatility", "correlation", "breadth", "regime_state", "exposure_pct",
    "factors_version", "computed_at",
)  # fmt: skip
ENS_KEYS = ("d", "horizon", "factor")
ENS_COLS = (
    *ENS_KEYS, "weight", "direction", "suitability", "rank_icir", "train_start", "train_end",
    "factors_version",
)  # fmt: skip
NAV_KEYS = ("backtest_id", "d")
NAV_COLS = (*NAV_KEYS, "nav", "bench_nav", "ew_nav", "gross", "n_names")
SCREEN_STATUSES = ("active", "candidate")  # the screen skips retired factors; the backtest takes every row
SCREEN_RULE = "non-retired rows of mkt.factors (active, candidate)"
BACKTEST_RULE = "all rows of mkt.factors (any status)"
METHOD_VERSION = 2  # 1 = task 2's top-K/Sharpe procedure (rows without the key); 2 = IR vs equal weight


class _Fail(Exception):
    """A run that cannot finish and has written nothing: booked as failed, exit code 1."""


@dataclass(frozen=True)
class LoadedContext(Context):
    excluded_exchange: int = 0  # symbols dropped from the universe for an unknown exchange
    unparseable: tuple[str, ...] = ()  # stored expressions that did not parse: skipped, then named


def _ffill(x: np.ndarray) -> np.ndarray:
    idx = np.where(np.isfinite(x), np.arange(x.shape[1]), 0)
    np.maximum.accumulate(idx, axis=1, out=idx)
    return np.take_along_axis(x, idx, axis=1)


def _factor_set(conn, statuses, log) -> tuple[dict, tuple[str, ...]]:
    """(parsed factors, names that did not parse) of the mkt.factors rows with a status in `statuses`
    (None: every row). A set with nothing to run on is a failure: no fallback to the seed library."""
    rows = conn.execute("SELECT name, expression, status FROM mkt.factors ORDER BY name").fetchall()
    out, bad = {}, []
    for name, expr, status in rows:
        if statuses is not None and status not in statuses:
            continue
        try:
            out[name] = parse(expr)
        except ValueError as e:
            bad.append(name)
            log(f"  skipping factor {name}: {e}")
    if not out:
        which = "any status" if statuses is None else "/".join(statuses)
        named = f"; unparseable: {', '.join(bad)}" if bad else ""
        raise _Fail(f"no parseable factor in mkt.factors ({which}){named}")
    return out, tuple(bad)


def load_context(
    conn, *, end: dt.date | None, p=PARAMS, log=print, statuses: tuple[str, ...] | None = SCREEN_STATUSES
) -> Context:
    """Panel, factor set, per-symbol exchange, factor series, market information and the simulator inputs.

    `statuses` picks the factor pool: the screen reads the non-retired rows, the backtest passes None (every
    row, so a later retirement does not change the historical folds)."""
    conn.execute("SET max_parallel_workers_per_gather = 0")  # the dev container's /dev/shm is too small
    pnl = panel.load(conn, start=MARKET_START, end=end or dt.date.today())
    if not pnl.symbols or not len(pnl.dates):
        raise _Fail("the panel is empty")
    factors, unparseable = _factor_set(conn, statuses, log)
    exch = dict(
        conn.execute(
            "SELECT symbol, exchange FROM mkt.symbols WHERE symbol = ANY(%s)", (list(pnl.symbols),)
        ).fetchall()
    )
    unknown = [i for i, s in enumerate(pnl.symbols) if exch.get(s) not in PRICE_BAND]
    if unknown:
        universe = pnl.universe.copy()
        universe[unknown] = False
        pnl = dataclasses.replace(pnl, universe=universe)
        log(f"  excluded {len(unknown)} symbols on an unknown exchange")
    exchange = tuple(exch[s] if exch.get(s) in PRICE_BAND else "HOSE" for s in pnl.symbols)  # excluded: inert
    close = pnl.field("close")
    ceiling, floor = pf_sim.limit_flags(close, exchange, p)
    log(f"  panel {len(pnl.symbols)} symbols x {len(pnl.dates)} sessions, {len(factors)} factors")
    return LoadedContext(
        panel=pnl,
        factors=factors,
        series=factor_select.series_all(pnl, factors, p, log),
        info=pf_market.market_info(pnl, p),
        exchange=exchange,
        adv=pf_sim.adv(pnl.field("value"), p),
        ceiling=ceiling,
        floor=floor,
        close_ff=_ffill(close),
        excluded_exchange=len(unknown),
        unparseable=unparseable,
    )


def _nn(x) -> float | None:
    return None if x is None or not math.isfinite(x) else float(x)


def _n(x, spec: str = ".3f") -> str:
    return "n/a" if x is None or not math.isfinite(x) else format(x, spec)


def _clean(x):
    """JSON-safe copy: numpy scalars become Python ones, NaN and inf become null (jsonb rejects them)."""
    if isinstance(x, dict):
        return {str(k): _clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_clean(v) for v in x]
    if isinstance(x, (bool, np.bool_)):
        return bool(x)
    if isinstance(x, (int, np.integer)):
        return int(x)
    if isinstance(x, (float, np.floating)):
        return _nn(float(x))
    return x


def _with_names(msg: str, names) -> str:
    """The failure text with the unparseable names appended (once), so a failed run still names them."""
    return f"{msg}; unparseable: {', '.join(names)}" if names else msg


def _finish(conn, rid: int | None, log, job: str, reason: str) -> int:
    if rid is not None:
        db._finish_run(conn, rid, 0, reason)
    log(f"{job}: {reason}")
    return 1


# --- factors screen -------------------------------------------------------------------------------
def _screen_position(ctx: Context, day: dt.date | None) -> int:
    dates = ctx.panel.dates
    if not ctx.panel.symbols or not len(dates):
        raise _Fail("the panel is empty")
    if not np.isfinite(np.asarray(ctx.panel.bench, dtype=float)).any():
        raise _Fail("no VNINDEX benchmark in the panel")
    if day is None:
        return len(dates) - 1
    pos = int(np.searchsorted(dates, np.datetime64(day, "D")))
    if pos >= len(dates) or dates[pos] != np.datetime64(day, "D"):
        raise _Fail(f"{day} is not a session (the panel runs {dates[0]}..{dates[-1]})")
    return pos


def _screen(ctx: Context, day, horizon, th, p):
    """(market info row, ensemble rows, report text, horizons evaluated, horizons without a pick and why);
    _Fail before any write."""
    pos = _screen_position(ctx, day)
    pnl, info = ctx.panel, ctx.info
    if pos + 1 < p.min_eval_days:
        raise _Fail(f"only {pos + 1} sessions up to the date, need {p.min_eval_days}")
    dates = pnl.dates
    d = dates[pos].astype(dt.date)
    start = dates[max(0, pos - p.train_sessions + 1)].astype(dt.date)
    sels = {
        h: factor_select.select(ctx.series, dates, start, d, h, th, p)
        for h in ((horizon,) if horizon else p.grid_horizons)
    }
    if not any(s.evaluable for s in sels.values()):
        raise _Fail(f"no factor evaluable in the training window {start}..{d}")
    exp = float(info.exposure[pos])
    mi = {
        "d": d, "trend": _nn(info.trend[pos]), "volatility": _nn(info.volatility[pos]),
        "correlation": _nn(info.correlation[pos]), "breadth": _nn(info.breadth[pos]),
        "regime_state": info.state[pos], "exposure_pct": None if math.isnan(exp) else round(exp),
        "factors_version": FACTORS_VERSION, "computed_at": dt.datetime.now(dt.UTC),
    }  # fmt: skip
    beta = "n/a" if math.isnan(exp) else f"{exp:.0f}%"
    text = [
        f"Market at {d}: trend {_n(mi['trend'])}, volatility {_n(mi['volatility'])},"
        f" correlation {_n(mi['correlation'])}, breadth {_n(mi['breadth'])},"
        f" regime {mi['regime_state'] or 'n/a'}, exposure β {beta}",
        f"Factors: {SCREEN_RULE}, {len(ctx.factors)} factors",
        f"Factor ensemble at {d} (train {start}..{d}, suitability {p.suitability_sessions} sessions)",
    ]
    rows, no_pick = [], []
    for h, sel in sels.items():
        if not sel.picks:
            why = (
                f"h={h}: not evaluable (no factor has {p.min_eval_days} sessions of evidence)"
                if sel.evaluable == 0
                else f"h={h}: none accepted ({sel.evaluable} evaluable)"
            )
            no_pick.append(why)
            text.append(f"  {why}")
            continue
        score, w = scores(pnl, sel, ctx.series, ctx.factors, (p.suitability_sessions,), p)[
            p.suitability_sessions
        ]
        text.append(f"  h={h}:")
        for i, pick in enumerate(sel.picks):
            weight, suit = float(w.weight[i, pos]), _nn(w.suit[i, pos])
            rows.append({
                "d": d, "horizon": h, "factor": pick.name, "weight": weight, "direction": pick.direction,
                "suitability": suit, "rank_icir": _nn(pick.rank_icir), "train_start": start, "train_end": d,
                "factors_version": FACTORS_VERSION,
            })  # fmt: skip
            text.append(
                f"    {pick.name:<16}{pick.direction:+d}  suitability {_n(suit)}  weight {weight:.3f}"
            )
        if not w.weight[:, pos].sum():
            text.append("    every member is suspended: hold cash, no name is ranked")
            continue
        names = np.flatnonzero(pnl.universe[:, pos] & np.isfinite(score[:, pos]))
        top = names[np.argsort(-score[names, pos], kind="stable")][: p.screen_top]
        text.append(f"    top {len(top)} names at h={h} (exposure β {beta}):")
        text += [f"      {pnl.symbols[i]:<8}score {score[i, pos]:+.3f}" for i in top]
    return mi, rows, "\n".join(text), list(sels), no_pick


def screen_in(url: str, conn, ctx_fn, day, horizon, th, p, log) -> int:
    """The screen on an open connection; `ctx_fn(conn, end=, p=, log=, statuses=)` supplies the context."""
    names: list[str] = []
    rid = db._start_run(conn, "factors_screen")
    try:
        ctx = ctx_fn(conn, end=day, p=p, log=log, statuses=SCREEN_STATUSES)
        names += getattr(ctx, "unparseable", ())
        mi, rows, text, horizons, problems = _screen(ctx, day, horizon, th, p)
        if ctx_bad := getattr(ctx, "unparseable", ()):
            problems.append(f"unparseable: {', '.join(ctx_bad)}")
        conn.execute(  # a re-run replaces the day's members: drop every horizon this run evaluated
            "DELETE FROM mkt.factor_ensemble_daily WHERE d = %s AND horizon = ANY(%s)",
            (mi["d"], horizons),
        )
        total = db._upsert(conn, "market_info_daily", INFO_KEYS, INFO_COLS, [mi])
        total += db._upsert(conn, "factor_ensemble_daily", ENS_KEYS, ENS_COLS, rows)
        conn.commit()
        error = "; ".join(problems) or None
        db._finish_run(conn, rid, total, error)
    except _Fail as e:
        return _finish(conn, rid, log, "factors screen", _with_names(str(e), names))
    except BaseException as e:  # book the failure (even on Ctrl-C/SIGTERM), then surface it
        db._book_failure(url, conn, rid, _with_names(f"{type(e).__name__}: {e}"[:2000], names))
        raise
    log(text)
    if error:
        log(f"factors screen: {error}")
    return 1 if error else 0


def run_screen(
    url: str, *, day: dt.date | None = None, horizon: int | None = None, th=THRESHOLDS, p=PARAMS, log=print
) -> int:
    """Store market information and the factor ensemble at `day` (default: the latest session)."""
    with psycopg.connect(url) as conn:
        return screen_in(url, conn, load_context, day, horizon, th, p, log)


def screen_ctx(ctx: Context, retired) -> Context:
    """`ctx` without the retired factors in `factors` and `series` (a context loaded over every status)."""
    keep = {k: v for k, v in ctx.factors.items() if k not in retired}
    return dataclasses.replace(ctx, factors=keep, series={k: v for k, v in ctx.series.items() if k in keep})


def frozen_books(conn) -> list[dict]:
    """The newest ok method-2 walk-forward row per use_regime: the books the paper trader follows."""
    rows = conn.execute(
        "SELECT b.id, b.config FROM mkt.portfolio_backtests b"
        " JOIN mkt.ingestion_runs r ON r.id = b.run_id"
        " WHERE b.kind = 'walk_forward' AND r.status = 'ok'"
        " AND b.config ->> 'method_version' = %s ORDER BY b.id DESC",
        (str(METHOD_VERSION),),
    ).fetchall()
    books: dict[bool, dict] = {}
    for bid, cfg in rows:  # newest first: older rows may predate fields such as panel_end, never read them
        regime = bool(cfg["use_regime"])
        if regime in books:
            continue
        books[regime] = {
            "backtest_id": bid, "use_regime": regime,
            "choice": cfg["folds"][-1]["choice"], "panel_end": cfg["panel_end"],
            "params": cfg["params"], "picks": cfg["folds"][-1]["picks"],
        }  # fmt: skip
    if not books:
        raise _Fail("no ok method-2 walk-forward run to follow: run `factors backtest` first")
    return list(books.values())


# --- factors backtest -----------------------------------------------------------------------------
def _fold_config(fr, dates) -> dict:
    f, c = fr.fold, fr.choice
    return {
        "index": f.index, "train": [str(dates[f.train[0]]), str(dates[f.train[1]])],
        "test": [str(fr.test.dates[0]), str(fr.test.dates[-1])], "reason": fr.reason,
        "choice": None if c is None else dataclasses.asdict(c),
        "families": {
            m: {"choice": None if f.choice is None else f.choice.label(), "train_ir": f.train_ir}
            for m, f in fr.families.items()
        },
        "picks": {
            h: [{"name": k.name, "direction": k.direction, "rank_icir": k.rank_icir} for k in s.picks]
            for h, s in fr.selections.items()
        },
    }  # fmt: skip


def _nav_rows(dates, nav, bench, ew, gross, n_names) -> list[dict]:
    return [
        {"d": d, "nav": float(a), "bench_nav": _nn(b), "ew_nav": _nn(c), "gross": _nn(g), "n_names": int(k)}
        for d, a, b, c, g, k in zip(dates.astype(object), nav, bench, ew, gross, n_names, strict=True)
    ]  # fmt: skip


def _backtest_row(kind: str, use_regime: bool, results, wf, dates, meta: dict, p) -> dict:
    """One portfolio_backtests row (kind: the chained tuned tests, or the hold-out) with its NAV rows."""
    tests = [r.test for r in results]
    if kind == "holdout":
        (r,) = results
        pf, ew, bench = r.test, r.ew_test, r.bench_nav
        m = {
            "portfolio": r.test_metrics, "vnindex": r.bench_metrics, "equal_weight": r.ew_metrics,
            "families": {f: x.test_metrics for f, x in r.families.items()},
        }  # fmt: skip
    else:
        o = pf_walkforward.oos(results, wf.oos_bench, p)
        pf, ew, bench, m = o.portfolio, o.equal_weight, o.bench, dict(o.metrics)
    m["blocked"] = {k: sum(t.blocked.get(k, 0) for t in tests) for k in pf_sim.BLOCK_REASONS}
    m["stuck"] = sum(t.stuck for t in tests)
    config = {
        "method_version": METHOD_VERSION, "use_regime": use_regime,
        "params": dataclasses.asdict(p), "thresholds": meta["thresholds"], "factor_set": meta["factor_set"],
        "unparseable": list(meta["unparseable"]), "grid": [c.label() for c in pf_walkforward.grid(p)],
        "folds": [_fold_config(r, dates) for r in results], "panel_end": meta["end"].isoformat(),
        **({"repeat_holdout": True} if meta["repeat_holdout"] else {}),
    }  # fmt: skip
    return {
        "kind": kind, "win": p.suitability_sessions, "start": pf.dates[0].astype(dt.date),
        "end": pf.dates[-1].astype(dt.date), "config": _clean(config), "metrics": _clean(m),
        "nav": _nav_rows(pf.dates, pf.nav, bench, ew.nav, pf.gross, pf.n_names),
    }  # fmt: skip


def _check(wf) -> None:
    """Not evaluable folds and simulator invariant violations (found by `run_fold`) fail the run."""
    all_results = [(v, fr) for v, frs in wf.folds.items() for fr in frs] + list(wf.holdout.items())
    for v, fr in all_results:
        if fr.reason == "not evaluable":
            name = pf_walkforward.VARIANT_NAMES[v]
            raise _Fail(f"fold {fr.fold.index} is not evaluable ({name}): no factor has data")
    for _, fr in all_results:
        if fr.violations:
            raise _Fail(f"invariant violated in fold {fr.fold.index} {fr.violations[0]}")


def _check_first_look(conn, allow_repeat: bool, log) -> bool:
    """Refuse a hold-out when this method's hold-out was already looked at; True = a recorded repeat."""
    seen = [
        r[0]
        for r in conn.execute(
            "SELECT id FROM mkt.portfolio_backtests"
            " WHERE kind = 'holdout' AND config ->> 'method_version' = %s",
            (str(METHOD_VERSION),),
        ).fetchall()
    ]
    if not seen:
        return False
    ids = ", ".join(map(str, seen))
    if not allow_repeat:
        raise _Fail(
            f"the hold-out of method {METHOD_VERSION} was already looked at (backtest ids {ids});"
            " a second look needs --repeat-holdout"
        )
    log(f"factors backtest: repeat hold-out (earlier ids {ids}); recorded as config.repeat_holdout")
    return True


def _backtest(conn, start, end, th, p, log, holdout, names, repeat=False):
    """(report text, backtest rows); raises _Fail before any write. Adds the unparseable names to `names`."""
    ctx = load_context(conn, end=end, p=p, log=log, statuses=None)
    names += getattr(ctx, "unparseable", ())
    dates = ctx.panel.dates
    first = int(np.searchsorted(dates, np.datetime64(start, "D"), side="left"))
    if first >= len(dates):
        raise _Fail(f"no session on or after {start}")
    try:
        pf_walkforward.folds(dates, first, p)
    except ValueError as e:
        raise _Fail(str(e)) from e
    wf = pf_walkforward.run(ctx, first, th, p, log, holdout=holdout)
    _check(wf)
    meta = {
        "start": dates[first].astype(dt.date), "end": dates[-1].astype(dt.date), "nav0": p.nav0,
        "thresholds": describe(th), "factors_version": FACTORS_VERSION,
        "symbols": int(ctx.panel.universe.any(axis=1).sum()),
        "excluded_exchange": getattr(ctx, "excluded_exchange", 0), "dates": dates,
        "factor_set": {"rule": BACKTEST_RULE, "count": len(ctx.factors)}, "unparseable": tuple(names),
        "repeat_holdout": repeat,
    }  # fmt: skip
    rows = [
        _backtest_row(kind, v, frs, wf, dates, meta, p)
        for v in wf.folds
        for kind, frs in (("walk_forward", wf.folds[v]), ("holdout", [wf.holdout[v]] if wf.holdout else []))
        if frs
    ]
    return pf_report.report(wf, meta, p), rows


def run_backtest(
    url: str,
    *,
    start: dt.date = dt.date(2017, 1, 1),
    end: dt.date | None = None,
    nav: float | None = None,
    dry_run: bool = False,
    holdout: bool = False,
    allow_repeat_holdout: bool = False,
    th=THRESHOLDS,
    p=PARAMS,
    log=print,
) -> int:
    """Walk-forward factor-portfolio backtest: 2 backtest rows (one per exposure variant), 4 with `holdout`,
    plus NAV rows in one transaction. A dry run with the hold-out is refused: an unstored look is a look."""
    if dry_run and holdout:
        log("factors backtest: --dry-run cannot be combined with --holdout (an unstored look is a look)")
        return 1
    names: list[str] = []
    with psycopg.connect(url) as conn:
        if dry_run:
            conn.read_only = True
        rid = None if dry_run else db._start_run(conn, "factors_backtest")
        try:
            if nav is not None:
                if not (math.isfinite(nav) and nav > 0):
                    raise _Fail(f"the starting NAV must be a positive number, got {nav}")
                p = dataclasses.replace(p, nav0=nav)
            repeat = False
            if holdout:
                repeat = _check_first_look(conn, allow_repeat_holdout, log)
            text, rows = _backtest(conn, start, end, th, p, log, holdout, names, repeat)
            error = f"unparseable: {', '.join(names)}" if names else None
            n_nav = sum(len(r["nav"]) for r in rows)
            if dry_run:
                log(text)
                log(f"would write: {len(rows)} backtest rows, {n_nav} NAV rows")
                if error:
                    log(f"factors backtest: {error}")
                return 1 if error else 0
            nav_rows = []
            looked: list[int] = []
            for r in rows:
                bid = conn.execute(
                    "INSERT INTO mkt.portfolio_backtests (run_id, kind, suitability_sessions, window_start,"
                    " window_end, config, metrics, factors_version) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)"
                    " RETURNING id",
                    (rid, r["kind"], r["win"], r["start"], r["end"], Jsonb(r["config"]), Jsonb(r["metrics"]),
                     FACTORS_VERSION),
                ).fetchone()[0]  # fmt: skip
                nav_rows += [{"backtest_id": bid, **n} for n in r["nav"]]
                if r["kind"] == "holdout":
                    looked.append(bid)
            if error and looked:
                error += f"; hold-out rows stored (ids {', '.join(map(str, looked))}): this was the look"
            db._upsert(conn, "portfolio_backtest_nav", NAV_KEYS, NAV_COLS, nav_rows)
            conn.commit()
            db._finish_run(conn, rid, len(rows) + len(nav_rows), error)
        except _Fail as e:
            return _finish(conn, rid, log, "factors backtest", _with_names(str(e), names))
        except BaseException as e:
            if rid is not None:
                db._book_failure(url, conn, rid, _with_names(f"{type(e).__name__}: {e}"[:2000], names))
            raise
        log(text)
        if error:
            log(f"factors backtest: {error}")
        return 1 if error else 0
