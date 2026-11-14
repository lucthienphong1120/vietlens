"""LLM factor miner: asks the model for new expressions, screens them with factor_dsl, validates them.

Hold-out guard: the prompt carries only the grammar, the date and the stored canonical expressions (no
metric, no status). Proposals are validated on a panel that ends the day before the first hold-out
session, and the miner refuses when no hold-out is recorded.
"""

from __future__ import annotations

import datetime as dt
import hashlib

from . import factor_dsl, factors_runner, llm_client, panel
from .factor_dsl import Node, canonical, parse

MAX_PROPOSALS = 5
MINE_START = dt.date(2017, 1, 1)
SCHEMA = {
    "type": "object",
    "properties": {"expressions": {"type": "array", "items": {"type": "string"}}},
    "required": ["expressions"],
    "additionalProperties": False,
}


def _operator_line(op: str, spec: factor_dsl.Spec) -> str:
    line = f"- {op}: {spec.arity} argument(s)"
    if spec.window_pos is not None:
        line += f", argument {spec.window_pos + 1} is an integer window >= {spec.min_window}"
    if spec.quantile_pos is not None:
        line += f", argument {spec.quantile_pos + 1} is a quantile in (0, 1)"
    return line


def system_prompt() -> str:
    ops = "\n".join(_operator_line(op, spec) for op, spec in factor_dsl.OPERATORS.items())
    return (
        "You propose new alpha factor expressions for daily Vietnamese stock data. A factor is a formula"
        " evaluated per stock per day; the score ranks stocks cross-sectionally.\n\n"
        f"Syntax: {factor_dsl.ACCEPTED_SYNTAX}.\n"
        f"Fields: {', '.join('$' + f for f in panel.FIELDS)}.\n"
        f"Operators:\n{ops}\n"
        f"Limits: window at most {factor_dsl.MAX_WINDOW}, at most {factor_dsl.MAX_NODES} nodes, depth at"
        f" most {factor_dsl.MAX_DEPTH}. Never read future data: a ref or delta window must look back.\n\n"
        "Examples: rank(ts_mean($close, 5) / ts_mean($close, 20)); neg(ts_corr($close, $volume, 10)).\n\n"
        "Return only expressions that are new and not equivalent to any listed one."
    )


def user_prompt(day: dt.date, existing: list[str]) -> str:
    stored = "\n".join(sorted(existing)) or "(none)"
    return (
        f"Date: {day.isoformat()}\n"
        f"Propose up to {MAX_PROPOSALS} new expressions.\n"
        f"Expressions already stored:\n{stored}"
    )


def name_for(canon: str) -> str:
    return "LLM_" + hashlib.sha256(canon.encode()).hexdigest()[:10].upper()


def screen(raw: list, existing: dict[str, str]) -> tuple[dict[str, Node], list[dict]]:
    accepted: dict[str, Node] = {}
    rejected: list[dict] = []
    seen = set(existing.values())
    for item in raw:
        if not isinstance(item, str):
            rejected.append({"expression": item, "reason": "not a string"})
            continue
        try:
            node = parse(item)
        except ValueError as e:
            rejected.append({"expression": item, "reason": str(e)})
            continue
        canon = canonical(node)
        name = name_for(canon)
        if canon in seen or name in existing or name in accepted:
            rejected.append({"expression": item, "reason": "duplicate of a stored or earlier expression"})
        elif len(accepted) >= MAX_PROPOSALS:
            rejected.append({"expression": item, "reason": f"over the cap of {MAX_PROPOSALS}"})
        else:
            accepted[name] = node
            seen.add(canon)
    return accepted, rejected


def holdout_start(conn) -> dt.date | None:
    row = conn.execute(
        "SELECT min(window_start) FROM mkt.portfolio_backtests WHERE kind = 'holdout'"
    ).fetchone()
    return row[0] if row else None


def _accept(data) -> None:
    ex = data.get("expressions") if isinstance(data, dict) else None
    if not isinstance(ex, list) or not all(isinstance(e, str) for e in ex):
        raise ValueError("expressions must be a list of strings")


def ask(conn, client, day: dt.date, *, use_cache: bool = True):
    rows = conn.execute("SELECT name, expression FROM mkt.factors").fetchall()
    stored: dict[str, str] = {}
    for name, expression in rows:
        try:
            stored[name] = canonical(parse(expression))
        except ValueError:
            stored[name] = ""  # unparseable: skipped from the prompt, the name still counts for clashes
    reply = llm_client.call(
        conn,
        client,
        "miner",
        system_prompt(),
        user_prompt(day, [c for c in stored.values() if c]),
        SCHEMA,
        use_cache=use_cache,
        accept=_accept,
    )
    if reply.status != "ok":
        return reply, {}, []
    accepted, rejected = screen(reply.data.get("expressions", []), stored)
    return reply, accepted, rejected


def propose(conn, client, day: dt.date, log) -> dict:
    """status: ok | skipped (no hold-out; nothing paid) | refused | invalid | error; `error` when not ok."""
    out = {"proposed": 0, "rejected": [], "stored": 0, "active": 0}
    start = holdout_start(conn)  # before the paid call: no hold-out recorded means no mining
    if start is None:
        return {
            **out,
            "status": "skipped",
            "error": "no hold-out recorded; refusing to mine before the hold-out is run",
        }
    reply, accepted, rejected = ask(conn, client, day)
    out |= {"proposed": len(accepted) + len(rejected), "rejected": rejected, "status": reply.status}
    if reply.status != "ok":
        out["error"] = reply.error or reply.refusal or reply.status
    elif rejected and not accepted:
        out |= {"status": "invalid", "error": f"all {len(rejected)} proposals were rejected"}
    elif accepted:
        end = start - dt.timedelta(days=1)
        pan = panel.load(conn, start=MINE_START - dt.timedelta(days=factors_runner.WARMUP_DAYS), end=end)
        results = factors_runner.validate_all(pan, accepted, MINE_START, end)
        factors_runner.store_factors(conn, results, "llm")
        factors_runner._store(conn, results)
        conn.commit()
        out |= {
            "stored": len(results),
            "active": sum(r.accepted for r in results),
            "window": [MINE_START.isoformat(), end.isoformat()],
        }
        log(f"llm miner: {out['stored']} stored, {out['active']} active, {len(rejected)} rejected")
    if reply.call_id is not None:
        llm_client.record_outcome(conn, reply.call_id, out)
    return out
