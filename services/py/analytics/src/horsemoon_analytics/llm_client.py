"""Batch LLM layer client: the off switch, the lazy Anthropic adapter and the guarded `call`.

Off unless HM_LLM_ENABLED is exactly "1". `anthropic` is imported only inside AnthropicClient.
The SDK reads ANTHROPIC_API_KEY itself; this module only checks it is non-empty and never
passes, logs or stores it. `call` is the only path to a model: switch, then cache, then daily
budget, then the model, then one ledger row.
"""

from __future__ import annotations

import hashlib
import json
import os
from collections.abc import Callable
from dataclasses import dataclass, replace
from typing import Any, Protocol

from psycopg.types.json import Jsonb

ENV = "HM_LLM_ENABLED"
MODEL = "claude-sonnet-5-5"
BETA = "server-side-fallback-2026-07-01"


def enabled() -> bool:
    return os.environ.get(ENV) == "1"


@dataclass(frozen=True)
class Role:
    budget: int  # tokens per Asia/Ho_Chi_Minh day (input + output + cache), PROVISIONAL
    max_tokens: int
    effort: str


ROLES: dict[str, Role] = {
    "miner": Role(300_000, 16_000, "medium"),
    "screener": Role(100_000, 8_000, "low"),
    "trader": Role(50_000, 8_000, "low"),
}


class Disabled(RuntimeError):
    pass


class BudgetExceeded(RuntimeError):
    pass


@dataclass(frozen=True)
class Reply:
    status: str  # ok | refused | invalid | error
    data: Any
    served_model: str | None
    usage: dict
    refusal: str | None
    error: str | None
    cached: bool = False
    call_id: int | None = None


class Client(Protocol):
    def complete(self, system: str, user: str, schema: dict, role: str) -> Reply: ...


class AnthropicClient:
    def __init__(self) -> None:
        import anthropic  # lazy: the SDK is an optional extra and never loaded while the layer is off

        self._client = anthropic.Anthropic(timeout=120.0)

    def complete(self, system: str, user: str, schema: dict, role: str) -> Reply:
        r = ROLES[role]
        resp = self._client.beta.messages.create(
            model=MODEL,
            max_tokens=r.max_tokens,
            betas=[BETA],
            fallbacks="default",
            system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            messages=[{"role": "user", "content": user}],
            output_config={"effort": r.effort, "format": {"type": "json_schema", "schema": schema}},
        )
        u = resp.usage
        usage = {
            "input_tokens": u.input_tokens or 0,
            "output_tokens": u.output_tokens or 0,
            "cache_write_tokens": u.cache_creation_input_tokens or 0,
            "cache_read_tokens": u.cache_read_input_tokens or 0,
        }

        def reply(status, data=None, refusal=None, error=None):
            return Reply(status, data, resp.model, usage, refusal, error)

        if resp.stop_reason == "refusal":  # before reading content
            return reply("refused", refusal=getattr(resp.stop_details, "category", None))
        if resp.stop_reason == "max_tokens":
            return reply("invalid", error="max_tokens")
        text = next((b.text for b in resp.content if b.type == "text"), None)
        if text is None:
            return reply("invalid", error="no text block")
        try:
            return reply("ok", data=json.loads(text))
        except ValueError as e:
            return reply("invalid", error=f"bad JSON: {e}"[:2000])


def make_client() -> Client:
    if not enabled():
        raise Disabled(f"{ENV} is not 1")
    if not os.environ.get("ANTHROPIC_API_KEY", "").strip():
        raise RuntimeError("ANTHROPIC_API_KEY is empty")
    return AnthropicClient()


def _request(role: str, system: str, user: str, schema: dict) -> dict:
    r = ROLES[role]
    return {
        "model": MODEL,
        "role": role,
        "system": system,
        "user": user,
        "schema": schema,
        "max_tokens": r.max_tokens,
        "effort": r.effort,
    }


def prompt_hash(role: str, system: str, user: str, schema: dict) -> str:
    blob = json.dumps(_request(role, system, user, schema), sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(blob.encode()).hexdigest()


_DAY = "date_trunc('day', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh'"


def used_today(conn, role: str) -> int:
    row = conn.execute(
        "SELECT COALESCE(sum(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens), 0) "
        f"FROM mkt.llm_calls WHERE role = %s AND created_at >= {_DAY}",
        (role,),
    ).fetchone()
    return int(row[0])


def _cached(conn, h: str) -> Reply | None:
    row = conn.execute(
        "SELECT id, served_model, response, input_tokens, output_tokens, cache_read_tokens, "
        "cache_write_tokens FROM mkt.llm_calls WHERE prompt_hash = %s AND status = 'ok' "
        "AND outcome->>'stability' IS NULL "
        "ORDER BY id DESC LIMIT 1",
        (h,),
    ).fetchone()
    if row is None:
        return None
    usage = dict(
        zip(
            ("input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens"),
            row[3:],
            strict=True,
        )
    )
    return Reply("ok", row[2], row[1], usage, None, None, cached=True, call_id=row[0])


def _insert(conn, role, h, request, reply: Reply) -> int:
    u = reply.usage
    row = conn.execute(
        "INSERT INTO mkt.llm_calls (role, model, served_model, prompt_hash, status, refusal, input_tokens, "
        "output_tokens, cache_read_tokens, cache_write_tokens, request, response, error) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id",
        (
            role,
            MODEL,
            reply.served_model,
            h,
            reply.status,
            reply.refusal,
            u.get("input_tokens", 0),
            u.get("output_tokens", 0),
            u.get("cache_read_tokens", 0),
            u.get("cache_write_tokens", 0),
            Jsonb(request),
            None if reply.data is None else Jsonb(reply.data),
            reply.error,
        ),
    ).fetchone()
    conn.commit()  # spend is committed here so a caller's later rollback cannot erase it
    return row[0]


def _rejected(accept: Callable[[Any], None] | None, data: Any) -> str | None:
    """The reason `accept` gives for refusing a reply's data (it raises), or None."""
    if accept is None:
        return None
    try:
        accept(data)
    except Exception as e:  # noqa: BLE001 - the reply is paid for; any failure of the check must still be stored
        return f"rejected: {type(e).__name__}: {e}"[:2000]
    return None


def call(
    conn,
    client: Client,
    role: str,
    system: str,
    user: str,
    schema: dict,
    *,
    use_cache: bool = True,
    accept: Callable[[Any], None] | None = None,
) -> Reply:
    """Switch, cache, budget, model, ledger. `accept` checks the reply's shape (raise ValueError to refuse);
    a refused reply is stored `invalid` with the reason, so it is never served from the cache."""
    if not enabled():
        raise Disabled(f"{ENV} is not 1")
    h = prompt_hash(role, system, user, schema)
    if use_cache and (hit := _cached(conn, h)) is not None and _rejected(accept, hit.data) is None:
        return hit
    r = ROLES[role]
    if used_today(conn, role) + len(system + user) // 3 + r.max_tokens > r.budget:
        raise BudgetExceeded(f"{role} daily token budget {r.budget} would be exceeded")
    request = _request(role, system, user, schema)
    try:
        reply = client.complete(system, user, schema, role)
    except Exception as e:
        _insert(
            conn, role, h, request, Reply("error", None, None, {}, None, f"{type(e).__name__}: {e}"[:2000])
        )
        raise
    if reply.status == "ok" and (why := _rejected(accept, reply.data)) is not None:
        reply = replace(reply, status="invalid", data=None, error=why)
    call_id = _insert(conn, role, h, request, reply)
    return Reply(**{**reply.__dict__, "call_id": call_id})


def record_outcome(conn, call_id: int, outcome: dict) -> None:
    conn.execute("UPDATE mkt.llm_calls SET outcome = %s WHERE id = %s", (Jsonb(outcome), call_id))
    conn.commit()
