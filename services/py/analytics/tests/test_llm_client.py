"""llm_client: the off switch, the lazy Anthropic adapter and the guarded `call` (cache, budget, ledger).

Expected API of horsemoon_analytics.llm_client (the contract these tests pin):
  ENV = "HM_LLM_ENABLED";  enabled() -> bool   (True only when the env value is exactly "1")
  MODEL = "claude-sonnet-5-5";  BETA = "server-side-fallback-2026-07-01"
  ROLES: dict[str, Role]  keys miner|screener|trader; Role has .budget (tokens/day), .max_tokens, .effort
  class Disabled(RuntimeError);  class BudgetExceeded(RuntimeError)
  @dataclass(frozen=True) Reply(status, data, served_model, usage, refusal, error, cached=False, call_id=None)
      status in ok|refused|invalid|error; usage keys input_tokens, output_tokens, cache_read_tokens,
      cache_write_tokens
  Client protocol: complete(system, user, schema, role) -> Reply
  AnthropicClient(): lazily `import anthropic` and builds `anthropic.Anthropic(timeout=120.0)` (no api_key arg);
      complete() calls client.beta.messages.create(model, max_tokens, betas=[BETA], fallbacks="default",
      system, messages=[{"role": "user", ...}], cache_control={"type": "ephemeral"},
      output_config={"effort", "format": {"type": "json_schema", "schema"}}), no thinking/tool_choice/temperature.
  make_client(): Disabled when off; RuntimeError("ANTHROPIC_API_KEY is empty") when the key is unset/empty.
  prompt_hash(role, system, user, schema) -> sha256 hex;  used_today(conn, role) -> int
  call(conn, client, role, system, user, schema, *, use_cache=True) -> Reply;  record_outcome(conn, call_id, outcome)

SQL contract assumed by the DB stub below (psycopg-like conn.execute(sql, params) -> cursor):
  - cache lookup: a SELECT on mkt.llm_calls that mentions prompt_hash and passes the hash as a param; its row is
    (id, served_model, response, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
  - used_today: a SELECT with sum( ... ) returning one row (int,)
  - insert: INSERT INTO mkt.llm_calls ... RETURNING id, one row (id,); update: UPDATE mkt.llm_calls ... id param
"""

# ruff: noqa: E501
from __future__ import annotations

import json
import re
import subprocess
import sys
import types
from pathlib import Path
from types import SimpleNamespace

import pytest

SRC = Path(__file__).resolve().parents[1] / "src" / "horsemoon_analytics"
SENTINEL = "sk-ant-SENTINEL-do-not-leak-0123456789"


def _lc():
    from horsemoon_analytics import llm_client

    return llm_client


# --------------------------------------------------------------------------- the switch


@pytest.mark.parametrize(
    ("value", "expected"),
    [(None, False), ("", False), ("0", False), ("false", False), ("true", False), (" 1", False), ("1", True)],
)
def test_enabled_is_true_only_for_exactly_1(monkeypatch, value, expected):
    lc = _lc()
    if value is None:
        monkeypatch.delenv("HM_LLM_ENABLED", raising=False)
    else:
        monkeypatch.setenv("HM_LLM_ENABLED", value)
    assert lc.enabled() is expected


def test_constants_and_roles():
    lc = _lc()
    assert lc.MODEL == "claude-sonnet-5-5"
    assert lc.BETA == "server-side-fallback-2026-07-01"
    assert set(lc.ROLES) == {"miner", "screener", "trader"}
    for role in lc.ROLES.values():
        assert role.budget > 0 and role.max_tokens > 0 and role.effort in {"low", "medium", "high"}
        assert role.max_tokens <= role.budget
    assert issubclass(lc.Disabled, RuntimeError) and issubclass(lc.BudgetExceeded, RuntimeError)


# --------------------------------------------------------------------------- fake SDK module


class _FakeMessages:
    def __init__(self, owner):
        self.owner = owner

    def create(self, **kwargs):
        self.owner.requests.append(kwargs)
        if isinstance(self.owner.response, Exception):
            raise self.owner.response
        return self.owner.response


class _FakeSdk:
    """Stands in for `anthropic`: records constructor kwargs and every messages.create call."""

    def __init__(self, response=None):
        self.requests: list[dict] = []
        self.init_kwargs: list[dict] = []
        self.response = response
        outer = self

        class Anthropic:
            def __init__(self, **kw):
                outer.init_kwargs.append(kw)
                self.beta = SimpleNamespace(messages=_FakeMessages(outer))

        self.module = types.ModuleType("anthropic")
        self.module.Anthropic = Anthropic


def _response(
    text='{"ok": true}',
    *,
    stop_reason="end_turn",
    category=None,
    model="claude-sonnet-5-5",
    usage=(11, 22, 33, 44),
    blocks=None,
):
    inp, out, write, read = usage
    content = (
        blocks
        if blocks is not None
        else [
            SimpleNamespace(type="thinking", thinking="hmm"),
            SimpleNamespace(type="text", text=text),
        ]
    )
    return SimpleNamespace(
        content=content,
        stop_reason=stop_reason,
        stop_details=SimpleNamespace(category=category, explanation="x")
        if stop_reason == "refusal"
        else None,
        model=model,
        usage=SimpleNamespace(
            input_tokens=inp,
            output_tokens=out,
            cache_creation_input_tokens=write,
            cache_read_input_tokens=read,
        ),
    )


@pytest.fixture
def sdk(monkeypatch):
    fake = _FakeSdk(_response())
    monkeypatch.setitem(sys.modules, "anthropic", fake.module)
    return fake


def _on(monkeypatch, key="sk-test"):
    monkeypatch.setenv("HM_LLM_ENABLED", "1")
    monkeypatch.setenv("ANTHROPIC_API_KEY", key)


SCHEMA = {"type": "object", "properties": {"x": {"type": "string"}}, "required": ["x"]}


def test_make_client_refuses_when_off_and_never_constructs_the_sdk(monkeypatch):
    lc = _lc()

    class Boom:
        def __init__(self, **kw):
            raise AssertionError("the SDK constructor was reached while the layer is off")

    mod = types.ModuleType("anthropic")
    mod.Anthropic = Boom
    monkeypatch.setitem(sys.modules, "anthropic", mod)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    for value in (None, "0", "false", ""):
        if value is None:
            monkeypatch.delenv("HM_LLM_ENABLED", raising=False)
        else:
            monkeypatch.setenv("HM_LLM_ENABLED", value)
        with pytest.raises(lc.Disabled):
            lc.make_client()


@pytest.mark.parametrize("key", [None, "", "   "])
def test_make_client_refuses_an_empty_key(monkeypatch, sdk, key):
    lc = _lc()
    monkeypatch.setenv("HM_LLM_ENABLED", "1")
    if key is not None:
        monkeypatch.setenv("ANTHROPIC_API_KEY", key)
    with pytest.raises(RuntimeError, match="ANTHROPIC_API_KEY is empty"):
        lc.make_client()
    assert sdk.init_kwargs == []


def test_make_client_builds_the_adapter_without_passing_the_key(monkeypatch, sdk):
    lc = _lc()
    _on(monkeypatch, SENTINEL)
    client = lc.make_client()
    assert isinstance(client, lc.AnthropicClient)
    assert sdk.init_kwargs == [{"timeout": 120.0}]
    assert SENTINEL not in repr(sdk.init_kwargs)


def test_the_request_uses_sonnet_5_5_the_fallback_beta_a_json_schema_format_and_no_thinking_tool_choice_or_temperature(
    monkeypatch, sdk
):
    lc = _lc()
    _on(monkeypatch)
    lc.AnthropicClient().complete("SYSTEM TEXT", "USER TEXT", SCHEMA, "screener")
    (kw,) = sdk.requests
    role = lc.ROLES["screener"]
    assert kw["model"] == "claude-sonnet-5-5"
    assert kw["max_tokens"] == role.max_tokens
    assert kw["betas"] == ["server-side-fallback-2026-07-01"]
    assert kw["fallbacks"] == "default"
    assert "cache_control" not in kw, "the marker sits on the stable system block, not the whole request"
    assert kw["system"] == [{"type": "text", "text": "SYSTEM TEXT", "cache_control": {"type": "ephemeral"}}]
    assert kw["output_config"]["effort"] == role.effort
    assert kw["output_config"]["format"] == {"type": "json_schema", "schema": SCHEMA}
    assert "SYSTEM TEXT" in json.dumps(kw["system"])
    assert kw["messages"][0]["role"] == "user" and "USER TEXT" in json.dumps(kw["messages"][0]["content"])
    assert len(kw["messages"]) == 1, "no prefill"
    for banned in ("thinking", "tool_choice", "temperature", "tools", "api_key"):
        assert banned not in kw, banned


def test_a_good_reply_is_parsed_from_the_first_text_block_with_the_served_model_and_four_usage_counts(
    monkeypatch, sdk
):
    lc = _lc()
    _on(monkeypatch)
    sdk.response = _response('{"x": "hi"}', model="claude-sonnet-5", usage=(1, 2, 3, 4))
    r = lc.AnthropicClient().complete("s", "u", SCHEMA, "miner")
    assert r.status == "ok" and r.data == {"x": "hi"}
    assert r.served_model == "claude-sonnet-5", "a fallback may answer on another model"
    assert r.usage == {"input_tokens": 1, "output_tokens": 2, "cache_write_tokens": 3, "cache_read_tokens": 4}
    assert r.cached is False


def test_a_refusal_reply_is_read_before_content_and_keeps_its_category(monkeypatch, sdk):
    lc = _lc()
    _on(monkeypatch)
    sdk.response = _response('{"x": "looks fine"}', stop_reason="refusal", category="cyber")
    r = lc.AnthropicClient().complete("s", "u", SCHEMA, "miner")
    assert r.status == "refused" and r.refusal == "cyber"
    assert r.data is None


@pytest.mark.parametrize(
    "resp",
    [
        _response("this is not json"),
        _response('{"x": "cut off', stop_reason="max_tokens"),
        _response('{"x": "complete but truncated by the limit"}', stop_reason="max_tokens"),
        _response(blocks=[SimpleNamespace(type="thinking", thinking="only thoughts")]),
    ],
)
def test_max_tokens_or_bad_json_is_invalid(monkeypatch, sdk, resp):
    lc = _lc()
    _on(monkeypatch)
    sdk.response = resp
    r = lc.AnthropicClient().complete("s", "u", SCHEMA, "miner")
    assert r.status == "invalid" and r.data is None


def test_sdk_exceptions_propagate_from_the_adapter(monkeypatch, sdk):
    lc = _lc()
    _on(monkeypatch)

    sdk.response = TimeoutError("slow")
    with pytest.raises(TimeoutError):
        lc.AnthropicClient().complete("s", "u", SCHEMA, "miner")


def test_importing_every_llm_module_does_not_import_anthropic():
    mods = sorted(p.stem for p in SRC.glob("llm_*.py"))
    assert "llm_client" in mods, "llm_client.py is missing"
    code = (
        "import importlib, sys\n"
        f"for m in {mods!r}:\n"
        "    importlib.import_module('horsemoon_analytics.' + m)\n"
        "assert 'anthropic' not in sys.modules, 'anthropic was imported at module load'\n"
    )
    env = {
        k: v for k, v in __import__("os").environ.items() if k not in ("HM_LLM_ENABLED", "ANTHROPIC_API_KEY")
    }
    r = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, env=env, check=False)
    assert r.returncode == 0, r.stderr[-800:]


# --------------------------------------------------------------------------- guarded call


class _FakeClient:
    """A Client that never touches the network. `reply` is what complete() returns (or raises when an Exception)."""

    def __init__(self, db, reply=None):
        self.db = db
        self.reply = reply
        self.n = 0

    def complete(self, system, user, schema, role):
        self.n += 1
        if isinstance(self.reply, Exception):
            raise self.reply
        self.db.last = self.reply
        return self.reply


class _Db:
    def __init__(self):
        self.calls: list[tuple[str, object]] = []
        self.events: list[str] = []
        self.used = 0
        self.last = None
        self.by_hash: dict[str, object] = {}
        self.rows: list = []
        self._next = 41

    def execute(self, sql, params=None):
        s = " ".join(str(sql).split())
        self.calls.append((s, params))
        low = s.lower()
        self.rows = []
        if low.startswith("insert into mkt.llm_calls"):
            self._next += 1
            self.events.append("insert")
            for p in _flatten(params):
                is_hash = isinstance(p, str) and re.fullmatch(r"[0-9a-f]{64}", p)
                if is_hash and self.last is not None and "ok" in _flatten(params):
                    self.by_hash[p] = (self._next, self.last)
            self.rows = [(self._next,)]
        elif low.startswith("update mkt.llm_calls"):
            self.events.append("update")
        elif low.startswith("select") and "sum(" in low:
            self.rows = [(self.used,)]
        elif low.startswith("select") and "prompt_hash" in low:
            for p in _flatten(params):
                if p in self.by_hash:
                    cid, rep = self.by_hash[p]
                    u = rep.usage
                    self.rows = [
                        (
                            cid,
                            rep.served_model,
                            rep.data,
                            u["input_tokens"],
                            u["output_tokens"],
                            u["cache_read_tokens"],
                            u["cache_write_tokens"],
                        )
                    ]
        return self

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return list(self.rows)

    def cursor(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def commit(self):
        self.events.append("commit")

    def rollback(self):
        self.events.append("rollback")

    def inserts(self):
        return [(s, p) for s, p in self.calls if s.lower().startswith("insert into mkt.llm_calls")]


def _flatten(params):
    if isinstance(params, dict):
        params = list(params.values())
    out = []
    for p in params or ():
        if isinstance(p, (list, tuple)):
            out.extend(_flatten(p))
        else:
            out.append(p)
    return out


def _ok(data=None, **usage):
    lc = _lc()
    u = {"input_tokens": 10, "output_tokens": 20, "cache_read_tokens": 3, "cache_write_tokens": 4} | usage
    return lc.Reply(
        status="ok",
        data=data or {"x": "answer"},
        served_model="claude-sonnet-5-5",
        usage=u,
        refusal=None,
        error=None,
    )


def test_call_refuses_when_off_and_never_reaches_the_client():
    lc = _lc()
    db = _Db()
    client = _FakeClient(db, _ok())
    with pytest.raises(lc.Disabled):
        lc.call(db, client, "miner", "sys", "user", SCHEMA)
    assert client.n == 0
    assert db.calls == [], "off means no SQL either"


def test_prompt_hash_is_stable_sha256_and_depends_on_every_input():
    lc = _lc()
    h = lc.prompt_hash("miner", "sys", "user", SCHEMA)
    assert re.fullmatch(r"[0-9a-f]{64}", h)
    assert h == lc.prompt_hash("miner", "sys", "user", dict(reversed(list(SCHEMA.items()))))
    assert (
        len(
            {
                h,
                lc.prompt_hash("trader", "sys", "user", SCHEMA),
                lc.prompt_hash("miner", "sys2", "user", SCHEMA),
                lc.prompt_hash("miner", "sys", "user2", SCHEMA),
                lc.prompt_hash("miner", "sys", "user", {}),
            }
        )
        == 5
    )


def test_a_successful_call_inserts_one_row_commits_and_returns_the_call_id(monkeypatch):
    lc = _lc()
    _on(monkeypatch)
    db = _Db()
    client = _FakeClient(db, _ok())
    r = lc.call(db, client, "screener", "sys", "user", SCHEMA)
    assert r.status == "ok" and r.data == {"x": "answer"} and r.cached is False
    assert r.call_id == 42
    assert len(db.inserts()) == 1
    assert db.events.index("insert") < db.events.index("commit"), "spend is committed by call itself"


def test_a_second_identical_prompt_is_served_from_mkt_llm_calls_without_calling_the_client(monkeypatch):
    lc = _lc()
    _on(monkeypatch)
    db = _Db()
    client = _FakeClient(db, _ok({"x": "once"}))
    first = lc.call(db, client, "miner", "sys", "user", SCHEMA)
    second = lc.call(db, client, "miner", "sys", "user", SCHEMA)
    assert client.n == 1
    assert second.cached is True and second.status == "ok" and second.data == first.data == {"x": "once"}
    assert len(db.inserts()) == 1, "a cache hit inserts no row"
    lc.call(db, client, "miner", "sys", "another user prompt", SCHEMA)
    assert client.n == 2, "a different prompt is a miss"


def test_use_cache_false_calls_again_with_the_same_hash(monkeypatch):
    lc = _lc()
    _on(monkeypatch)
    db = _Db()
    client = _FakeClient(db, _ok())
    lc.call(db, client, "miner", "sys", "user", SCHEMA)
    r = lc.call(db, client, "miner", "sys", "user", SCHEMA, use_cache=False)
    assert client.n == 2 and r.cached is False
    first, second = db.inserts()
    hashes = [
        [p for p in _flatten(params) if isinstance(p, str) and re.fullmatch(r"[0-9a-f]{64}", p)]
        for _, params in (first, second)
    ]
    assert hashes[0] and hashes[0] == hashes[1]


def test_a_call_over_the_roles_daily_budget_is_refused_before_the_client_is_called(monkeypatch):
    lc = _lc()
    _on(monkeypatch)
    role = lc.ROLES["trader"]
    db = _Db()
    client = _FakeClient(db, _ok())

    db.used = role.budget - role.max_tokens - len("sysuser") // 3 + 1
    with pytest.raises(lc.BudgetExceeded):
        lc.call(db, client, "trader", "sys", "user", SCHEMA)
    assert client.n == 0 and db.inserts() == []

    db.used = role.budget - role.max_tokens - len("sysuser") // 3  # exactly fits with the input estimate
    assert lc.call(db, client, "trader", "sys", "user", SCHEMA).status == "ok"
    assert client.n == 1


def test_a_cache_hit_is_served_even_when_the_budget_is_spent(monkeypatch):
    lc = _lc()
    _on(monkeypatch)
    db = _Db()
    client = _FakeClient(db, _ok())
    lc.call(db, client, "trader", "sys", "user", SCHEMA)
    db.used = 10**9
    assert lc.call(db, client, "trader", "sys", "user", SCHEMA).cached is True


def test_a_client_error_is_recorded_as_status_error_and_re_raised(monkeypatch):
    lc = _lc()
    _on(monkeypatch)
    db = _Db()
    client = _FakeClient(db, TimeoutError("upstream slow"))
    with pytest.raises(TimeoutError):
        lc.call(db, client, "miner", "sys", "user", SCHEMA)
    ((_, params),) = db.inserts()
    flat = _flatten(params)
    assert "error" in flat
    assert any(isinstance(p, str) and p.startswith("TimeoutError: upstream slow") for p in flat)
    assert db.events == ["insert", "commit"], "the error row is committed before re-raising"


def test_the_api_key_value_never_appears_in_any_recorded_row(monkeypatch):
    lc = _lc()
    _on(monkeypatch, SENTINEL)
    db = _Db()
    lc.call(db, _FakeClient(db, _ok()), "miner", "sys", "user", SCHEMA)
    with pytest.raises(RuntimeError):
        lc.call(db, _FakeClient(db, RuntimeError("401 invalid x-api-key")), "miner", "sys", "other", SCHEMA)
    assert len(db.inserts()) == 2
    assert SENTINEL not in repr(db.calls)


def test_record_outcome_updates_the_row_and_commits(monkeypatch):
    lc = _lc()
    db = _Db()
    lc.record_outcome(db, 42, {"coherent": True})
    ((sql, params),) = [(s, p) for s, p in db.calls if s.lower().startswith("update mkt.llm_calls")]
    assert "outcome" in sql.lower()
    assert 42 in _flatten(params) and "coherent" in repr(params)
    assert db.events == ["update", "commit"]


def test_the_budget_check_counts_an_input_estimate_on_top_of_max_tokens(monkeypatch):
    lc = _lc()
    _on(monkeypatch)
    role = lc.ROLES["trader"]
    db = _Db()
    client = _FakeClient(db, _ok())
    big = "x" * 30_000  # about 10_000 input tokens
    db.used = role.budget - role.max_tokens - 1  # fits max_tokens alone, not the input too
    with pytest.raises(lc.BudgetExceeded):
        lc.call(db, client, "trader", "sys", big, SCHEMA)
    assert client.n == 0


def _only_list(data):
    if not isinstance(data.get("x"), list):
        raise ValueError("x must be a list")


def test_a_reply_the_accept_check_rejects_is_stored_invalid_and_never_served_from_cache(monkeypatch):
    lc = _lc()
    _on(monkeypatch)
    db = _Db()
    client = _FakeClient(db, _ok({"x": "not a list"}))
    r = lc.call(db, client, "miner", "sys", "user", SCHEMA, accept=_only_list)
    assert r.status == "invalid" and r.data is None and "x must be a list" in r.error
    assert r.call_id == 42
    ((_, params),) = db.inserts()
    flat = _flatten(params)
    assert "invalid" in flat and "ok" not in flat
    again = lc.call(db, client, "miner", "sys", "user", SCHEMA, accept=_only_list)
    assert client.n == 2 and again.cached is False, "an invalid row is not a cache hit"


def test_a_reply_the_accept_check_passes_is_stored_ok_and_cached(monkeypatch):
    lc = _lc()
    _on(monkeypatch)
    db = _Db()
    client = _FakeClient(db, _ok({"x": ["a"]}))
    assert lc.call(db, client, "miner", "sys", "user", SCHEMA, accept=_only_list).status == "ok"
    assert lc.call(db, client, "miner", "sys", "user", SCHEMA, accept=_only_list).cached is True
    assert client.n == 1


def test_an_accept_hook_raising_any_exception_stores_the_reply_invalid_with_its_spend(monkeypatch):
    lc = _lc()
    _on(monkeypatch)
    db = _Db()
    client = _FakeClient(db, _ok({"x": 1}))

    def boom(data):
        raise TypeError("bad shape")

    r = lc.call(db, client, "miner", "sys", "user", SCHEMA, accept=boom)
    assert r.status == "invalid" and "rejected: TypeError: bad shape" in r.error
    assert len(db.inserts()) == 1 and r.call_id == 42


def test_the_cache_lookup_skips_stability_rows():
    lc = _lc()
    db = _Db()
    lc._cached(db, "0" * 64)
    ((sql, _),) = [c for c in db.calls if "prompt_hash" in c[0]]
    assert "stability" in sql
