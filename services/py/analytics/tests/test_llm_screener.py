"""llm_screener (T5), DB-free and network-free: `llm_client.call` / `record_outcome` are faked.

CONTRACT the coder follows (module `horsemoon_analytics.llm_screener`):

  diagnose(conn, client, day, *, use_cache=True) -> dict
      reads, in this shape, through conn.execute / conn.cursor():
        market_info_daily (SQL mentions `mkt.market_info_daily`, WHERE d = day): ONE row
            (trend, volatility, correlation, breadth, regime_state)   -- exposure_pct is never selected
        the day's ensemble (SQL mentions `mkt.factor_ensemble_daily`): rows (name, expression)
      no row of market_info for `day` -> ValueError (message has the ISO date) BEFORE any call.
      calls `llm_client.call(conn, client, <screener role>, system, user, SCHEMA, use_cache=use_cache)`
      through the MODULE. The prompt (system + user) has the ISO date, the words trend / volatility /
      correlation /
      breadth with the four values, and never `regime_state`, `exposure` or the measured state's value
      alongside it. reply.data = {"regime", "confidence", "reason", "relevance": [{"name", "score"}]}.
      outcome = {"regime", "measured", "coherent", "confidence", "relevance"}; coherent = (regime ==
      measured); relevance keeps only names of the day's ensemble (input order) and a score outside 0..1
      becomes None. A reply whose status is not "ok" -> outcome with coherent None, regime None, relevance [].
      `llm_client.record_outcome(conn, reply.call_id, outcome)` is called and the SAME dict is returned.
      diagnose writes nothing else: no INSERT/UPDATE/DELETE, so relevance never changes ensemble weights.

  similarity(conn, client, names) -> dict
      0 < len(names) <= 8 else ValueError before any SQL/call. Reads `SELECT name, expression FROM mkt.factors
      WHERE name = ANY(...)`. Pair id = f"{a}|{b}" for a, b in itertools.combinations(sorted(names), 2).
      reply.data = {"pairs": [{"id", "score"}]}. Returns {"pairs": [{"a", "b", "llm", "one_minus_nted"}],
      "spearman": float} in combination order; spearman = rank correlation (numpy ranks, average on ties)
      of llm vs one_minus_nted, NaN under 3 pairs.
"""

import datetime as dt
import itertools
import math

import pytest

from horsemoon_analytics import llm_client, llm_screener
from horsemoon_analytics.factor_dsl import nted, parse

DAY = dt.date(2026, 11, 12)
INFO = (0.4412, 0.1234, 0.3311, 0.7722, "correction")
ENSEMBLE = [("F1", "ts_mean($close, 5)"), ("F2", "rank($volume)")]
STORED = {"A": "ts_mean($close, 5)", "B": "ts_mean($close, 10)", "C": "rank($volume)"}


class _Cursor:
    def __init__(self, db):
        self.db = db
        self.rows = []

    def execute(self, sql, params=None):
        self.rows = self.db.record(sql, params)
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
    def __init__(self, info=INFO, ensemble=ENSEMBLE, stored=None):
        self.info, self.ensemble, self.stored = info, ensemble, stored or {}
        self.calls = []
        self.commits = 0

    def record(self, sql, params):
        s = " ".join(str(sql).split())
        self.calls.append(s)
        low = s.lower()
        if "market_info_daily" in low:
            return [self.info] if self.info else []
        if "factor_ensemble_daily" in low:
            return list(self.ensemble)
        if "from mkt.factors" in low:
            return list(self.stored.items())
        return []

    def execute(self, sql, params=None):
        return _Cursor(self).execute(sql, params)

    def cursor(self):
        return _Cursor(self)

    def commit(self):
        self.commits += 1

    def writes(self):
        return [s for s in self.calls if s.lower().startswith(("insert", "update", "delete"))]


class _Spy:
    def __init__(self, monkeypatch, data, status="ok"):
        self.calls, self.outcomes = [], []
        self.data, self.status = data, status
        monkeypatch.setattr(llm_client, "call", self._call)
        monkeypatch.setattr(
            llm_client, "record_outcome", lambda conn, cid, out: self.outcomes.append((cid, out))
        )

    def _call(self, conn, client, role, system, user, schema, *, use_cache=True, accept=None):
        self.calls.append(
            {"role": role, "system": system, "user": user, "schema": schema, "use_cache": use_cache,
             "accept": accept}
        )  # fmt: skip
        ok = self.status == "ok"
        data = self.data(user) if callable(self.data) else self.data
        return llm_client.Reply(
            status=self.status, data=data if ok else None, served_model="m", usage={},
            refusal=None if ok else "cyber", error=None, call_id=77,
        )  # fmt: skip


def _data(regime="correction", relevance=None, confidence=0.8):
    return {
        "regime": regime, "confidence": confidence, "reason": "r",
        "relevance": relevance if relevance is not None else [{"name": "F1", "score": 0.9}],
    }  # fmt: skip


# --- diagnose --------------------------------------------------------------------------------------
def test_the_diagnose_prompt_carries_the_four_measures_and_never_regime_state_or_exposure(monkeypatch):
    spy = _Spy(monkeypatch, _data())
    llm_screener.diagnose(_Db(), object(), DAY)
    (call,) = spy.calls
    text = call["system"] + "\n" + call["user"]
    low = text.lower()
    assert DAY.isoformat() in text
    for word in ("trend", "volatility", "correlation", "breadth"):
        assert word in low
    for value in ("0.44", "0.12", "0.33", "0.77"):
        assert value in text
    assert "regime_state" not in low and "exposure" not in low
    assert call["role"] in ("screener", llm_client.ROLES["screener"])
    assert call["schema"] == llm_screener.SCHEMA


def test_the_diagnose_schema_has_the_four_states_confidence_and_relevance():
    props = llm_screener.SCHEMA["properties"]
    states = {"confirmed_uptrend", "uptrend_pressure", "correction", "downtrend"}
    assert set(props["regime"]["enum"]) == states
    assert {"confidence", "reason", "relevance"} <= set(props)


@pytest.mark.parametrize(("label", "coherent"), [("correction", True), ("downtrend", False)])
def test_coherent_is_true_only_when_the_label_equals_the_measured_regime_state(monkeypatch, label, coherent):
    spy = _Spy(monkeypatch, _data(regime=label))
    out = llm_screener.diagnose(_Db(), object(), DAY)
    assert (out["regime"], out["measured"], out["coherent"]) == (label, "correction", coherent)
    assert out["confidence"] == 0.8
    assert spy.outcomes == [(77, out)]


def test_a_missing_market_info_row_fails_before_any_call(monkeypatch):
    spy = _Spy(monkeypatch, _data())
    with pytest.raises(ValueError, match=DAY.isoformat()):
        llm_screener.diagnose(_Db(info=None), object(), DAY)
    assert spy.calls == [] and spy.outcomes == []


def test_relevance_names_outside_the_sessions_ensemble_are_dropped_and_bad_scores_nulled(monkeypatch):
    rel = [
        {"name": "F1", "score": 0.9}, {"name": "GHOST", "score": 0.5},
        {"name": "F2", "score": 1.7}, {"name": "F1", "score": -0.2},
    ]  # fmt: skip
    _Spy(monkeypatch, _data(relevance=rel))
    out = llm_screener.diagnose(_Db(), object(), DAY)
    assert out["relevance"] == [
        {"name": "F1", "score": 0.9}, {"name": "F2", "score": None}, {"name": "F1", "score": None},
    ]  # fmt: skip


def test_relevance_is_recorded_only_and_nothing_is_written_to_the_database(monkeypatch):
    db = _Db()
    _Spy(monkeypatch, _data(relevance=[{"name": "F1", "score": 1.0}, {"name": "F2", "score": 0.0}]))
    llm_screener.diagnose(db, object(), DAY)
    assert db.writes() == [] and db.commits == 0


def test_diagnose_forwards_use_cache(monkeypatch):
    spy = _Spy(monkeypatch, _data())
    llm_screener.diagnose(_Db(), object(), DAY, use_cache=False)
    llm_screener.diagnose(_Db(), object(), DAY)
    assert [c["use_cache"] for c in spy.calls] == [False, True]


def test_a_refusal_records_no_coherence_verdict(monkeypatch):
    spy = _Spy(monkeypatch, _data(), status="refused")
    out = llm_screener.diagnose(_Db(), object(), DAY)
    assert out["coherent"] is None and out["regime"] is None and out["relevance"] == []
    assert all(o["coherent"] is None for _, o in spy.outcomes)


# --- similarity ------------------------------------------------------------------------------------
def _pairs(names=STORED):
    return list(itertools.combinations(sorted(names), 2))


def _reply_for(transform):
    def make(_user):
        return {
            "pairs": [
                {"id": f"{a}|{b}", "score": transform(1 - nted(parse(STORED[a]), parse(STORED[b])))}
                for a, b in _pairs()
            ]
        }

    return make


def test_similarity_reports_one_minus_nted_beside_the_llm_score_and_their_rank_correlation(monkeypatch):
    spy = _Spy(monkeypatch, _reply_for(lambda s: s))
    out = llm_screener.similarity(_Db(stored=STORED), object(), ["C", "A", "B"])
    assert [(p["a"], p["b"]) for p in out["pairs"]] == _pairs()
    for p in out["pairs"]:
        assert p["one_minus_nted"] == pytest.approx(1 - nted(parse(STORED[p["a"]]), parse(STORED[p["b"]])))
        assert p["llm"] == pytest.approx(p["one_minus_nted"])
    assert out["spearman"] == pytest.approx(1.0)
    assert len(spy.calls) == 1
    assert spy.calls[0]["role"] in ("screener", llm_client.ROLES["screener"])


def test_a_reversed_llm_ranking_gives_a_negative_rank_correlation(monkeypatch):
    _Spy(monkeypatch, _reply_for(lambda s: 1 - s))
    out = llm_screener.similarity(_Db(stored=STORED), object(), list(STORED))
    assert out["spearman"] == pytest.approx(-1.0)


def test_under_three_pairs_the_rank_correlation_is_nan(monkeypatch):
    two = {k: STORED[k] for k in ("A", "B")}
    _Spy(monkeypatch, {"pairs": [{"id": "A|B", "score": 0.5}]})
    out = llm_screener.similarity(_Db(stored=two), object(), ["A", "B"])
    assert len(out["pairs"]) == 1 and out["pairs"][0]["llm"] == 0.5
    assert math.isnan(out["spearman"])


def test_more_than_eight_factors_are_refused_before_any_call(monkeypatch):
    spy = _Spy(monkeypatch, {"pairs": []})
    db = _Db()
    with pytest.raises(ValueError):
        llm_screener.similarity(db, object(), [f"F{i}" for i in range(9)])
    assert spy.calls == [] and db.calls == []


# --- round 2: status and error on every path (R1), shape checks and early name check (R2), R7 -------
def test_diagnose_outcome_carries_status_ok_and_a_failure_carries_status_and_error(monkeypatch):
    _Spy(monkeypatch, _data())
    assert llm_screener.diagnose(_Db(), object(), DAY)["status"] == "ok"
    spy = _Spy(monkeypatch, _data(), status="invalid")
    out = llm_screener.diagnose(_Db(), object(), DAY)
    assert out["status"] == "invalid" and out["error"]
    assert spy.outcomes[0][1] is out


def test_a_stability_repeat_marks_its_outcome(monkeypatch):
    spy = _Spy(monkeypatch, _data())
    llm_screener.diagnose(_Db(), object(), DAY, use_cache=False, stability=True)
    llm_screener.diagnose(_Db(), object(), DAY)
    assert spy.outcomes[0][1]["stability"] is True
    assert not spy.outcomes[1][1].get("stability")


def test_the_diagnose_shape_check(monkeypatch):
    spy = _Spy(monkeypatch, _data())
    llm_screener.diagnose(_Db(), object(), DAY)
    accept = spy.calls[0]["accept"]
    accept(_data())
    for bad in (
        _data(regime="sideways"),
        {**_data(), "relevance": "F1"},
        {**_data(), "relevance": [{"name": "F1"}]},
        {k: v for k, v in _data().items() if k != "regime"},
        _data(confidence="high"),
    ):
        with pytest.raises(ValueError):
            accept(bad)


def test_similarity_checks_unknown_names_before_the_paid_call(monkeypatch):
    spy = _Spy(monkeypatch, {"pairs": []})
    with pytest.raises(ValueError, match="GHOST"):
        llm_screener.similarity(_Db(stored={"A": STORED["A"], "B": STORED["B"]}), object(), ["A", "GHOST"])
    assert spy.calls == []


def test_the_similarity_shape_check_needs_every_expected_pair_id(monkeypatch):
    spy = _Spy(monkeypatch, _reply_for(lambda s: s))
    llm_screener.similarity(_Db(stored=STORED), object(), list(STORED))
    accept = spy.calls[0]["accept"]
    good = _reply_for(lambda s: s)("")
    accept(good)
    for bad in (
        {"pairs": good["pairs"][:-1]},
        {"pairs": [{"id": "A|B", "score": "x"}, *good["pairs"][1:]]},
        {"pairs": "none"},
        {},
    ):
        with pytest.raises(ValueError):
            accept(bad)


def test_similarity_returns_status_ok_and_records_an_outcome(monkeypatch):
    spy = _Spy(monkeypatch, _reply_for(lambda s: s))
    out = llm_screener.similarity(_Db(stored=STORED), object(), list(STORED))
    assert out["status"] == "ok"
    assert [cid for cid, _ in spy.outcomes] == [77]


def test_similarity_on_a_reply_that_is_not_ok_returns_status_and_error(monkeypatch):
    spy = _Spy(monkeypatch, {"pairs": []}, status="refused")
    out = llm_screener.similarity(_Db(stored=STORED), object(), list(STORED))
    assert out["status"] == "refused" and out["error"] and out["pairs"] == []
    assert [cid for cid, _ in spy.outcomes] == [77]


def test_a_cache_hit_never_rewrites_the_stored_outcome(monkeypatch):
    spy = _Spy(monkeypatch, _data())
    cached = llm_client.Reply("ok", _data(), "m", {}, None, None, cached=True, call_id=5)
    monkeypatch.setattr(llm_client, "call", lambda *a, **k: cached)
    out = llm_screener.diagnose(_Db(), object(), DAY)
    assert out["status"] == "ok" and spy.outcomes == []
