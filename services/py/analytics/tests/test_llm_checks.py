"""RED tests for T7: horsemoon_analytics.llm_checks (stability and regime coherence).

Expected API (from 02-plan.md, T7 / A8; module does not exist yet):
  llm_checks.label_agreement(labels) -> float   mode share of the labels; NaN for no labels.
  llm_checks.set_overlap(sets) -> float         mean pairwise Jaccard; NaN for fewer than 2 sets;
                                                two empty sets count as 1.0 (identical).
  llm_checks.stability(conn, client, what, n, day) -> dict
      what in {"diagnose", "propose"}, n in 2..10 else ValueError BEFORE any call.
      Repeats, through the module attributes (so monkeypatching works):
        "diagnose": llm_screener.diagnose(conn, client, day, use_cache=False) -> outcome dict
                    ({"regime", "measured", "coherent", "confidence", "relevance"}); a raise, or
                    regime None (a refusal), is a failed repeat.
        "propose":  llm_miner.ask(conn, client, day, use_cache=False) -> (reply, accepted, rejected)
                    (accepted: dict name -> Node; names are hashes of the canonical form); a raise, or
                    reply.status != "ok", is a failed repeat.
      Failed repeats are counted in n_failed, never raised. Result keys: n_ok, n_failed, plus
        diagnose: "agreement" (label_agreement of the ok labels), "confidence_variance"
                  (population variance of the ok confidences);
        propose:  "jaccard" (set_overlap of the accepted-name sets of the ok repeats).
      Nothing is validated or stored: no panel.load, validate_all, store_factors, and no INSERT/UPDATE.
  llm_checks.coherence_rate(conn, days=60) -> (rate, n)
      one SELECT over mkt.llm_calls (screener, status ok, last `days` days); rows carry an outcome dict;
      only outcomes with a boolean "coherent" count. The stub answers that SELECT with rows
      (outcome_dict,) and the function must filter, so refusal rows (outcome None) and rows without
      a verdict are ignored. No rows -> (NaN, 0).
"""

from __future__ import annotations

import datetime as dt
import math

import pytest

from horsemoon_analytics import factor_dsl, llm_checks, llm_client, llm_miner, llm_screener

DAY = dt.date(2026, 11, 10)


def test_agreement_of_a_a_b_is_two_thirds_and_jaccard_of_identical_sets_is_one():
    assert llm_checks.label_agreement(["a", "a", "b"]) == pytest.approx(2 / 3)
    assert llm_checks.label_agreement(["a", "a"]) == 1.0
    assert llm_checks.set_overlap([{"x", "y"}, {"x", "y"}]) == 1.0


def test_agreement_and_overlap_edge_cases():
    assert math.isnan(llm_checks.label_agreement([]))
    assert llm_checks.label_agreement(["a"]) == 1.0
    assert llm_checks.label_agreement(["a", "b", "c", "d"]) == 0.25
    assert math.isnan(llm_checks.set_overlap([{"x"}]))
    assert llm_checks.set_overlap([{"x"}, {"y"}]) == 0.0
    assert llm_checks.set_overlap([set(), set()]) == 1.0


def test_set_overlap_is_the_mean_pairwise_jaccard():
    # pairs: ab/bc = 1/3, ab/cd = 0, bc/cd = 1/3  -> mean 2/9
    sets = [{"a", "b"}, {"b", "c"}, {"c", "d"}]
    assert llm_checks.set_overlap(sets) == pytest.approx(2 / 9)
    assert llm_checks.set_overlap([{"a", "b", "c"}, {"a", "b"}]) == pytest.approx(2 / 3)


class _Cur:
    def __init__(self, db):
        self.db, self.rows = db, []

    def execute(self, sql, params=None):
        s = " ".join(str(sql).split())
        self.db.calls.append((s, params))
        self.rows = list(self.db.llm_rows) if s.lower().startswith("select") and "llm_calls" in s else []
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
    def __init__(self, llm_rows=()):
        self.calls: list[tuple[str, object]] = []
        self.llm_rows = list(llm_rows)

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
    def complete(self, *a, **k):
        raise AssertionError("client driven directly")


def _outcome(regime, conf=0.5):
    return {"regime": regime, "measured": "confirmed_uptrend", "coherent": regime == "confirmed_uptrend",
            "confidence": conf, "relevance": []}


@pytest.fixture
def diag(monkeypatch):
    state = {"calls": [], "script": []}

    def fake(conn, client, day, *, use_cache=True, stability=False):
        state["calls"].append(use_cache)
        state.setdefault("stability", []).append(stability)
        item = state["script"][len(state["calls"]) - 1]
        if isinstance(item, Exception):
            raise item
        return item

    monkeypatch.setattr(llm_screener, "diagnose", fake)
    return state


def _ok_reply(status="ok"):
    return llm_client.Reply(status, {"expressions": []}, llm_client.MODEL, {}, None, None, call_id=1)


def _nodes(*texts):
    return {llm_miner.name_for(factor_dsl.canonical(factor_dsl.parse(t))): factor_dsl.parse(t) for t in texts}


@pytest.fixture
def ask(monkeypatch):
    state = {"calls": [], "script": []}

    def fake(conn, client, day, *, use_cache=True, stability=False):
        state["calls"].append(use_cache)
        state.setdefault("stability", []).append(stability)
        item = state["script"][len(state["calls"]) - 1]
        if isinstance(item, Exception):
            raise item
        return item

    monkeypatch.setattr(llm_miner, "ask", fake)
    # nothing may be validated or stored by a stability run
    from horsemoon_analytics import factors_runner, panel

    def boom(*a, **k):
        raise AssertionError("stability must not validate or store")

    monkeypatch.setattr(panel, "load", boom)
    monkeypatch.setattr(factors_runner, "validate_all", boom)
    monkeypatch.setattr(factors_runner, "store_factors", boom, raising=False)
    return state


def test_diagnose_stability_bypasses_the_cache_n_times(diag):
    diag["script"] = [_outcome("a", 0.4), _outcome("a", 0.6), _outcome("b", 0.8)]
    db = _Db()
    out = llm_checks.stability(db, FakeClient(), "diagnose", 3, DAY)
    assert diag["calls"] == [False, False, False]
    assert out["n_ok"] == 3 and out["n_failed"] == 0
    assert out["agreement"] == pytest.approx(2 / 3)
    mean = (0.4 + 0.6 + 0.8) / 3
    assert out["confidence_variance"] == pytest.approx(sum((c - mean) ** 2 for c in (0.4, 0.6, 0.8)) / 3)
    assert db.writes() == []


def test_propose_stability_bypasses_the_cache_and_stores_no_factor(ask):
    s1 = (_ok_reply(), _nodes("$close", "-$volume"), [])
    s2 = (_ok_reply(), _nodes("$close", "$open"), [])
    ask["script"] = [s1, s2]
    db = _Db()
    out = llm_checks.stability(db, FakeClient(), "propose", 2, DAY)
    assert ask["calls"] == [False, False]
    assert out["n_ok"] == 2 and out["n_failed"] == 0
    assert out["jaccard"] == pytest.approx(1 / 3)  # {close, -volume} vs {close, open}
    assert db.writes() == []


def test_identical_propose_repeats_have_jaccard_one(ask):
    r = (_ok_reply(), _nodes("$close"), [])
    ask["script"] = [r, r, r]
    assert llm_checks.stability(_Db(), FakeClient(), "propose", 3, DAY)["jaccard"] == 1.0


@pytest.mark.parametrize("n", [-1, 0, 1, 11, 100])
@pytest.mark.parametrize("what", ["diagnose", "propose"])
def test_n_outside_2_to_10_is_refused_before_any_call(n, what, diag, ask):
    db = _Db()
    with pytest.raises(ValueError):
        llm_checks.stability(db, FakeClient(), what, n, DAY)
    assert diag["calls"] == [] and ask["calls"] == [] and db.calls == []


def test_an_unknown_what_is_refused(diag):
    with pytest.raises(ValueError):
        llm_checks.stability(_Db(), FakeClient(), "mine", 3, DAY)
    assert diag["calls"] == []


@pytest.mark.parametrize("n", [2, 10])
def test_the_bounds_are_allowed(n, diag):
    diag["script"] = [_outcome("a")] * n
    assert llm_checks.stability(_Db(), FakeClient(), "diagnose", n, DAY)["n_ok"] == n


def test_a_failing_repeat_counts_in_n_failed(diag):
    diag["script"] = [_outcome("a"), RuntimeError("boom"), _outcome("a"), _outcome(None)]
    out = llm_checks.stability(_Db(), FakeClient(), "diagnose", 4, DAY)
    assert len(diag["calls"]) == 4  # a failure does not stop the remaining repeats
    assert out["n_ok"] == 2 and out["n_failed"] == 2
    assert out["agreement"] == 1.0


def test_a_propose_repeat_that_is_not_ok_counts_in_n_failed(ask):
    ask["script"] = [
        (_ok_reply(), _nodes("$close"), []),
        (_ok_reply("refusal"), {}, []),
        RuntimeError("sdk down"),
    ]
    out = llm_checks.stability(_Db(), FakeClient(), "propose", 3, DAY)
    assert out["n_ok"] == 1 and out["n_failed"] == 2


def test_coherence_rate_ignores_refusals_and_rows_without_a_verdict():
    rows = [
        ({"coherent": True},),
        ({"coherent": True},),
        ({"coherent": False},),
        (None,),  # refusal: no outcome
        ({"regime": None},),  # no verdict
    ]
    rate, n = llm_checks.coherence_rate(_Db(rows))
    assert n == 3
    assert rate == pytest.approx(2 / 3)


def test_coherence_rate_with_no_rows_is_nan_and_zero():
    rate, n = llm_checks.coherence_rate(_Db([]))
    assert n == 0 and math.isnan(rate)


def test_coherence_rate_passes_the_window_to_the_query():
    db = _Db([({"coherent": True},)])
    llm_checks.coherence_rate(db, days=30)
    (sql, params), *_ = [c for c in db.calls if "llm_calls" in c[0]]
    assert "30" in str(params) or "30" in sql
    assert sql.lower().startswith("select")


# --- round 2: R4 errors kept and budget stops, R7 stability outcomes are not coherence ----------------
def test_a_failed_repeat_keeps_its_error_type_and_message(diag):
    diag["script"] = [_outcome("a"), RuntimeError("boom"), _outcome("a")]
    out = llm_checks.stability(_Db(), FakeClient(), "diagnose", 3, DAY)
    assert out["errors"] == ["RuntimeError: boom"]
    assert out["n_failed"] == 1


def test_a_non_ok_diagnosis_repeat_keeps_its_reason(diag):
    bad = {**_outcome(None), "status": "invalid", "error": "rejected: regime must be one of x"}
    diag["script"] = [_outcome("a"), bad]
    out = llm_checks.stability(_Db(), FakeClient(), "diagnose", 2, DAY)
    assert out["errors"] == ["invalid: rejected: regime must be one of x"]


def test_budget_exceeded_stops_the_remaining_repeats(diag):
    diag["script"] = [_outcome("a"), llm_client.BudgetExceeded("spent"), _outcome("a"), _outcome("a")]
    out = llm_checks.stability(_Db(), FakeClient(), "diagnose", 4, DAY)
    assert len(diag["calls"]) == 2
    assert out["n_ok"] == 1 and out["n_failed"] == 3
    assert out["errors"] == ["BudgetExceeded: spent"]


def test_diagnose_repeats_are_marked_as_stability(diag):
    diag["script"] = [_outcome("a")] * 2
    llm_checks.stability(_Db(), FakeClient(), "diagnose", 2, DAY)
    assert diag["stability"] == [True, True]


def test_coherence_rate_skips_stability_outcomes():
    rows = [({"coherent": True},), ({"coherent": False, "stability": True},), ({"coherent": False},)]
    rate, n = llm_checks.coherence_rate(_Db(rows))
    assert n == 2 and rate == pytest.approx(0.5)


@pytest.mark.parametrize("what", ["diagnose", "propose"])
def test_stability_with_no_ok_repeat_has_a_failing_status(what, diag, ask):
    diag["script"] = [_outcome(None)] * 2
    ask["script"] = [(_ok_reply("refusal"), {}, [])] * 2
    out = llm_checks.stability(_Db(), FakeClient(), what, 2, DAY)
    assert out["n_ok"] == 0 and out["status"] in ("invalid", "error") and out["error"]


def test_stability_with_an_ok_repeat_has_status_ok(diag):
    diag["script"] = [_outcome("a"), _outcome("a")]
    assert llm_checks.stability(_Db(), FakeClient(), "diagnose", 2, DAY)["status"] == "ok"
