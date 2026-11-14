"""Trader role: suggests whitelisted backtest settings, recorded only.

A suggestion is checked by jobs.parse_params and stored on its ledger row. It never replaces the
frozen choice, changes pf_params.PARAMS, queues a job or touches the paper book.
"""

from __future__ import annotations

import datetime as dt

from . import jobs, llm_client
from .pf_params import PARAMS

_INT = {"type": ["integer", "null"]}
SCHEMA: dict = {
    "type": "object",
    "properties": {
        "grid_top_k": {"type": ["array", "null"], "items": {"type": "integer"}},
        "grid_schedule": {
            "type": ["array", "null"],
            "items": {"type": "array", "items": {"type": "integer"}},
        },
        "max_adv": {"type": ["number", "null"]},
        "suitability_sessions": _INT,
        "max_factors": _INT,
        "reason": {"type": "string"},
    },
    "required": ["reason"],
    "additionalProperties": False,
}

SYSTEM = (
    "You suggest settings for a Vietnamese equity factor portfolio backtest. Reply with JSON only. "
    "Use null for any key you would leave unchanged. Allowed keys and ranges: "
    "grid_top_k (list of integers 1..100); grid_schedule (list of [h, R] pairs, h in 5, 10, 20, "
    "R in 1..60); max_adv (number in (0, 0.2]); suitability_sessions (integer 20..500); "
    "max_factors (integer 1..30); reason (short text). The suggestion is only recorded for a person to read."
)


def _accept(data) -> None:
    if not isinstance(data, dict):
        raise ValueError("reply is not an object")
    jobs.parse_params({k: v for k, v in data.items() if k != "reason" and v is not None})


def suggest(conn, client, day: dt.date) -> dict:
    row = conn.execute("SELECT regime_state FROM mkt.market_info_daily WHERE d = %s", (day,)).fetchone()
    regime = row[0] if row is not None else None  # psycopg default rows are tuples
    current = {k: getattr(PARAMS, k) for k in SCHEMA["properties"] if k != "reason"}
    user = f"Date: {day.isoformat()}\nMeasured regime: {regime or 'n/a'}\nCurrent values: {current}"
    reply = llm_client.call(conn, client, "trader", SYSTEM, user, SCHEMA, accept=_accept)
    if reply.status != "ok" or not isinstance(reply.data, dict):
        status = reply.status if reply.status != "ok" else "invalid"
        out: dict = {
            "valid": False,
            "status": status,
            "error": reply.error or reply.refusal or status,
            "reason": "",
        }
    else:
        reason = str(reply.data.get("reason", ""))
        raw = {k: v for k, v in reply.data.items() if k != "reason" and v is not None}
        try:
            jobs.parse_params(raw)
            out = {"valid": True, "status": "ok", "params": raw, "reason": reason}
        except ValueError as e:
            out = {"valid": False, "status": "invalid", "error": str(e), "reason": reason}
    if reply.call_id is not None:
        llm_client.record_outcome(conn, reply.call_id, out)
    return out
