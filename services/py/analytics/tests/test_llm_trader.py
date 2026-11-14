"""RED tests for T6: horsemoon_analytics.llm_trader (whitelisted config suggestions, recorded only).

Expected API (from 02-plan.md, T6 / A7; module does not exist yet):
  llm_trader.SCHEMA: dict            JSON schema; properties = jobs._KEYS minus {"start", "nav"}
                                     (grid_top_k, grid_schedule, max_adv, suitability_sessions, max_factors),
                                     each nullable, plus a required "reason".
  llm_trader.suggest(conn, client, day) -> dict
      * reads the measured regime of `day` with a SELECT on mkt.market_info_daily (single column
        regime_state, or a row that also supports ["regime_state"]);
      * calls `llm_client.call(conn, client, role, system, user, schema)` through the module attribute
        (so monkeypatching horsemoon_analytics.llm_client.call works), role = ROLES["trader"] (or "trader");
      * drops null keys, runs jobs.parse_params(dict); ValueError = rejected with its message;
      * stores the verdict with llm_client.record_outcome(conn, reply.call_id, outcome) where outcome is
        {"valid": bool, "params": {...} (valid) | "error": str (rejected), "reason": str};
      * returns that same outcome dict; writes nothing else (no INSERT/UPDATE of its own, no app.jobs,
        no paper book) and never changes pf_params.PARAMS.
  The tests use llm_client.Reply(status, data, served_model, usage, refusal, error,
  cached=False, call_id=None).
"""

from __future__ import annotations

import dataclasses
import datetime as dt

import pytest

from horsemoon_analytics import jobs, llm_client, llm_trader, pf_params

DAY = dt.date(2026, 11, 10)


class _Row(tuple):
    def __getitem__(self, k):
        return "confirmed_uptrend" if isinstance(k, str) else super().__getitem__(k)


class _Cur:
    def __init__(self, db):
        self.db, self.rows = db, []

    def execute(self, sql, params=None):
        s = " ".join(str(sql).split())
        self.db.calls.append((s, params))
        if s.lower().startswith("select") and "market_info_daily" in s:
            self.rows = [_Row(("confirmed_uptrend",))]
        else:
            self.rows = []
        return self

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return list(self.rows)

    def __iter__(self):
        return iter(self.rows)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class _Db:
    def __init__(self):
        self.calls: list[tuple[str, object]] = []

    def execute(self, sql, params=None):
        return _Cur(self).execute(sql, params)

    def cursor(self):
        return _Cur(self)

    def commit(self):
        pass

    def rollback(self):
        pass

    def writes(self):
        return [s for s, _ in self.calls if s.lower().startswith(("insert", "update", "delete"))]


class FakeClient:
    def complete(self, *a, **k):  # call() is patched; the client must never be driven directly here
        raise AssertionError("client driven directly")


@pytest.fixture
def harness(monkeypatch):
    seen = {"calls": [], "outcomes": []}
    box = {"data": {}}

    def fake_call(conn, client, role, system, user, schema, *, use_cache=True, accept=None):
        seen["calls"].append(
            {"role": role, "system": system, "user": user, "schema": schema, "accept": accept}
        )
        return llm_client.Reply("ok", box["data"], llm_client.MODEL, {}, None, None, call_id=42)

    monkeypatch.setattr(llm_client, "call", fake_call)
    monkeypatch.setattr(
        llm_client, "record_outcome", lambda conn, cid, out: seen["outcomes"].append((cid, out))
    )
    seen["reply"] = box
    return seen


def test_a_suggestion_outside_the_whitelist_is_rejected_by_parse_params_and_recorded(harness):
    harness["reply"]["data"] = {"max_adv": 0.9, "grid_top_k": None, "reason": "trade bigger"}
    db = _Db()
    with pytest.raises(ValueError) as expected:
        jobs.parse_params({"max_adv": 0.9})
    out = llm_trader.suggest(db, FakeClient(), DAY)
    assert out["valid"] is False
    assert out["status"] == "invalid"  # a reply the whitelist rejects is not a usable result (CLI exits 1)
    assert str(expected.value) in out["error"]
    assert "params" not in out
    assert harness["outcomes"] == [(42, out)]


def test_an_unknown_key_is_rejected_and_recorded(harness):
    harness["reply"]["data"] = {"leverage": 3, "reason": "more"}
    out = llm_trader.suggest(_Db(), FakeClient(), DAY)
    assert out["valid"] is False
    assert "leverage" in out["error"]
    assert harness["outcomes"][0][0] == 42


def test_a_valid_suggestion_is_recorded_and_params_is_unchanged(harness):
    before = dataclasses.asdict(pf_params.PARAMS)
    harness["reply"]["data"] = {
        "max_adv": 0.03,
        "max_factors": 8,
        "grid_top_k": None,
        "grid_schedule": None,
        "suitability_sessions": None,
        "reason": "thinner books",
    }
    out = llm_trader.suggest(_Db(), FakeClient(), DAY)
    assert out["valid"] is True
    assert out["reason"] == "thinner books"
    assert out["params"]["max_adv"] == 0.03 and out["params"]["max_factors"] == 8
    assert "grid_top_k" not in out["params"]  # null keys are dropped, not passed on
    assert harness["outcomes"] == [(42, out)]
    assert dataclasses.asdict(pf_params.PARAMS) == before
    assert pf_params.PARAMS.max_adv != 0.03


def test_suggest_writes_only_through_llm_client(harness):
    harness["reply"]["data"] = {"max_factors": 5, "reason": "r"}
    db = _Db()
    llm_trader.suggest(db, FakeClient(), DAY)
    assert db.writes() == []  # the call row and the outcome belong to llm_client (patched here)
    assert not any("app.jobs" in s or "paper_book_daily" in s for s, _ in db.calls)
    assert all(s.lower().startswith("select") for s, _ in db.calls)


def test_a_rejected_suggestion_also_writes_nothing_else(harness):
    harness["reply"]["data"] = {"max_factors": 999, "reason": "r"}
    db = _Db()
    out = llm_trader.suggest(db, FakeClient(), DAY)
    assert out["valid"] is False
    assert db.writes() == []


def test_start_and_nav_are_not_in_the_schema():
    props = llm_trader.SCHEMA["properties"]
    keys = {"grid_top_k", "grid_schedule", "max_adv", "suitability_sessions", "max_factors", "reason"}
    assert set(props) == keys
    assert "start" not in props and "nav" not in props
    assert "reason" in llm_trader.SCHEMA["required"]


def test_the_trader_role_is_used_and_the_prompt_holds_params_and_regime(harness):
    harness["reply"]["data"] = {"reason": "keep"}
    llm_trader.suggest(_Db(), FakeClient(), DAY)
    (c,) = harness["calls"]
    assert getattr(c["role"], "name", c["role"]) in ("trader", llm_client.ROLES["trader"])
    assert "confirmed_uptrend" in c["user"]
    assert str(pf_params.PARAMS.max_adv) in c["user"]
    assert DAY.isoformat() in c["user"]
    assert c["schema"] is llm_trader.SCHEMA or c["schema"] == llm_trader.SCHEMA


def test_a_reply_that_is_not_ok_records_no_params(harness, monkeypatch):
    monkeypatch.setattr(
        llm_client,
        "call",
        lambda *a, **k: llm_client.Reply("refusal", None, llm_client.MODEL, {}, "cyber", None, call_id=9),
    )
    out = llm_trader.suggest(_Db(), FakeClient(), DAY)
    assert out.get("valid") is not True
    assert "params" not in out


@pytest.mark.parametrize("status", ["refused", "invalid", "error"])
def test_a_non_ok_reply_carries_status_and_the_reason(monkeypatch, status):
    seen = []

    def fake_call(conn, client, role, system, user, schema, *, use_cache=True, accept=None):
        return llm_client.Reply(status, None, llm_client.MODEL, {}, "cyber", None, call_id=9)

    monkeypatch.setattr(llm_client, "call", fake_call)
    monkeypatch.setattr(llm_client, "record_outcome", lambda conn, cid, out: seen.append(out))
    out = llm_trader.suggest(_Db(), FakeClient(), DAY)
    assert out["valid"] is False and out["status"] == status and out["error"] == "cyber"
    assert seen == [out]


def test_an_ok_reply_has_status_ok(harness):
    harness["reply"]["data"] = {"max_adv": 0.03, "reason": "r"}
    assert llm_trader.suggest(_Db(), FakeClient(), DAY)["status"] == "ok"


def test_suggest_passes_an_accept_that_rejects_a_whitelist_failure(harness):
    llm_trader.suggest(_Db(), FakeClient(), DAY)
    accept = harness["calls"][0]["accept"]
    assert callable(accept)  # a rejected reply is then stored invalid by llm_client and never replayed
    with pytest.raises(ValueError):
        accept({"max_adv": 0.9, "grid_top_k": None, "reason": "trade bigger"})
    with pytest.raises(ValueError):
        accept({"leverage": 3, "reason": "more"})
    with pytest.raises(ValueError):
        accept(["not", "a", "dict"])
    accept({"max_adv": 0.05, "grid_top_k": None, "reason": "ok"})  # null keys and the reason are ignored
