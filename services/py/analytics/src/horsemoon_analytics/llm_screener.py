"""LLM screener: regime diagnosis with factor relevance, and semantic similarity versus NTED.

Both are recorded only. The diagnosis prompt carries the four stored market measures and the date, never
the measured regime or the exposure, so the coherence check (label equals measured state) is blind.
"""

from __future__ import annotations

import datetime as dt
import itertools
import math

import numpy as np

from . import llm_client
from .factor_dsl import nted, parse

REGIMES = ("confirmed_uptrend", "uptrend_pressure", "correction", "downtrend")
SCHEMA = {
    "type": "object",
    "properties": {
        "regime": {"type": "string", "enum": list(REGIMES)},
        "confidence": {"type": "number"},
        "reason": {"type": "string"},
        "relevance": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"name": {"type": "string"}, "score": {"type": "number"}},
                "required": ["name", "score"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["regime", "confidence", "reason", "relevance"],
    "additionalProperties": False,
}
SIMILARITY_SCHEMA = {
    "type": "object",
    "properties": {
        "pairs": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"id": {"type": "string"}, "score": {"type": "number"}},
                "required": ["id", "score"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["pairs"],
    "additionalProperties": False,
}
MAX_SIMILARITY = 8

DIAGNOSE_SYSTEM = (
    "You label the state of the Vietnamese stock market for one session from four measures, and rate how"
    f" relevant each listed factor is in that state. States: {', '.join(REGIMES)}.\n"
    "- trend: logistic of the 60-session log return of VNINDEX, 0 to 1, high is rising.\n"
    "- volatility: annualised standard deviation of 20 daily VNINDEX log returns.\n"
    "- correlation: mean absolute pairwise correlation of 20-session stock returns, 0 to 1.\n"
    "- breadth: share of stocks closing above their 50-session mean, 0 to 1.\n"
    "Give confidence from 0 to 1, a short reason, and a relevance score from 0 to 1 per factor name."
)
SIMILARITY_SYSTEM = (
    "You rate how similar the meaning of two alpha factor expressions is, from 0 (unrelated signals) to 1"
    " (the same signal). Return one score per pair id."
)


def _score(x):
    return x if isinstance(x, (int, float)) and not isinstance(x, bool) and 0 <= x <= 1 else None


def _accept_diagnosis(data) -> None:
    if not isinstance(data, dict) or data.get("regime") not in REGIMES:
        raise ValueError(f"regime must be one of {', '.join(REGIMES)}")
    c = data.get("confidence")
    if not isinstance(c, (int, float)) or isinstance(c, bool):
        raise ValueError("confidence must be a number")
    rel = data.get("relevance")
    if not isinstance(rel, list) or not all(
        isinstance(r, dict) and {"name", "score"} <= r.keys() for r in rel
    ):
        raise ValueError("relevance must be a list of {name, score}")


def diagnose(conn, client, day: dt.date, *, use_cache: bool = True, stability: bool = False) -> dict:
    """The outcome has `status` (ok | refused | invalid | error) and `error` when not ok; `stability` marks
    a repeat made by the stability check, which coherence_rate leaves out."""
    info = conn.execute(
        "SELECT trend, volatility, correlation, breadth, regime_state "
        "FROM mkt.market_info_daily WHERE d = %s",
        (day,),
    ).fetchone()
    if info is None:
        raise ValueError(f"no market_info_daily row for {day.isoformat()}")
    trend, volatility, correlation, breadth, measured = info
    ensemble = conn.execute(
        "SELECT DISTINCT e.factor, f.expression FROM mkt.factor_ensemble_daily e "
        "JOIN mkt.factors f ON f.name = e.factor WHERE e.d = %s ORDER BY e.factor",
        (day,),
    ).fetchall()
    names = {n for n, _ in ensemble}
    listing = "\n".join(f"{n}: {x}" for n, x in ensemble) or "(none)"
    user = (
        f"Date: {day.isoformat()}\n"
        f"trend {trend:.4f}\nvolatility {volatility:.4f}\n"
        f"correlation {correlation:.4f}\nbreadth {breadth:.4f}\n"
        f"Factors:\n{listing}"
    )
    reply = llm_client.call(
        conn, client, "screener", DIAGNOSE_SYSTEM, user, SCHEMA, use_cache=use_cache, accept=_accept_diagnosis
    )
    if reply.status != "ok":
        outcome = {
            "regime": None,
            "measured": measured,
            "coherent": None,
            "confidence": None,
            "relevance": [],
            "status": reply.status,
            "error": reply.error or reply.refusal or reply.status,
        }
    else:
        d = reply.data
        outcome = {
            "regime": d["regime"],
            "measured": measured,
            "coherent": d["regime"] == measured,
            "confidence": d["confidence"],
            "relevance": [
                {"name": r["name"], "score": _score(r["score"])} for r in d["relevance"] if r["name"] in names
            ],
            "status": "ok",
        }
    if stability:
        outcome["stability"] = True
    if not reply.cached:  # a cache hit keeps the outcome already stored on its row
        llm_client.record_outcome(conn, reply.call_id, outcome)
    return outcome


def _ranks(x: list[float]) -> np.ndarray:
    a = np.asarray(x, dtype=float)
    order = np.argsort(a, kind="stable")
    ranks = np.empty(len(a))
    ranks[order] = np.arange(len(a))
    for v in np.unique(a):  # average rank on ties
        m = a == v
        ranks[m] = ranks[m].mean()
    return ranks


def _spearman(x: list[float], y: list[float]) -> float:
    if len(x) < 3:
        return math.nan
    rx, ry = _ranks(x), _ranks(y)
    if rx.std() == 0 or ry.std() == 0:
        return math.nan
    return float(np.corrcoef(rx, ry)[0, 1])


def _pair_accept(pairs: list[tuple[str, str]]):
    def accept(data) -> None:
        got = data.get("pairs") if isinstance(data, dict) else None
        if not isinstance(got, list) or not all(isinstance(p, dict) and "id" in p for p in got):
            raise ValueError("pairs must be a list of {id, score}")
        scores = {p["id"]: _score(p.get("score")) for p in got}
        missing = [f"{a}|{b}" for a, b in pairs if scores.get(f"{a}|{b}") is None]
        if missing:
            raise ValueError(f"missing or bad score for pair(s): {', '.join(missing)}")

    return accept


def similarity(conn, client, names: list[str]) -> dict:
    """Returns pairs and spearman, plus `status` (ok | refused | invalid | error) and `error` when not ok."""
    if not 0 < len(names) <= MAX_SIMILARITY:
        raise ValueError(f"similarity takes 1 to {MAX_SIMILARITY} factors, got {len(names)}")
    rows = conn.execute(
        "SELECT name, expression FROM mkt.factors WHERE name = ANY(%s)", (sorted(names),)
    ).fetchall()
    expr = dict(rows)
    unknown = sorted(set(names) - expr.keys())
    if unknown:  # before the paid call
        raise ValueError(f"unknown factors: {', '.join(unknown)}")
    pairs = list(itertools.combinations(sorted(names), 2))
    listing = "\n".join(f"{a}|{b}: {expr[a]}  VS  {expr[b]}" for a, b in pairs)
    reply = llm_client.call(
        conn,
        client,
        "screener",
        SIMILARITY_SYSTEM,
        f"Pairs:\n{listing}",
        SIMILARITY_SCHEMA,
        accept=_pair_accept(pairs),
    )
    if reply.status != "ok":
        out = {
            "pairs": [],
            "spearman": math.nan,
            "status": reply.status,
            "error": reply.error or reply.refusal or reply.status,
        }
    else:
        scores = {p["id"]: p["score"] for p in reply.data["pairs"]}
        rows_out = [
            {
                "a": a,
                "b": b,
                "llm": scores[f"{a}|{b}"],
                "one_minus_nted": 1 - nted(parse(expr[a]), parse(expr[b])),
            }
            for a, b in pairs
        ]
        rho = _spearman([p["llm"] for p in rows_out], [p["one_minus_nted"] for p in rows_out])
        out = {"pairs": rows_out, "spearman": rho, "status": "ok"}
    if reply.call_id is not None:
        llm_client.record_outcome(
            conn, reply.call_id, {**out, "spearman": None if math.isnan(out["spearman"]) else out["spearman"]}
        )
    return out
