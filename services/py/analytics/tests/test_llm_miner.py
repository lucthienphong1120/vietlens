"""llm_miner (T4), DB-free and network-free: a FakeClient-free design, `llm_client.call` is faked.

CONTRACT the coder follows (module `horsemoon_analytics.llm_miner`):

  Constants   MAX_PROPOSALS = 5, MINE_START = date(2017, 1, 1), SCHEMA (json schema: {"expressions": [str]},
              required, additionalProperties false).
  Pure        system_prompt() -> str                 deterministic: same bytes on every call; lists every
                                                     OPERATORS name, every panel.FIELDS name, MAX_WINDOW,
                                                     MAX_NODES, MAX_DEPTH and ACCEPTED_SYNTAX; no metric,
                                                     status or hold-out wording.
              user_prompt(day, existing) -> str      existing = list of canonical expression strings; the
                                                     text has the ISO date, the canonicals SORTED, and
                                                     MAX_PROPOSALS.
              name_for(canonical) -> str             "LLM_" + sha256(canonical utf-8).hexdigest()[:10].upper()
              screen(raw, existing) -> (accepted, rejected)
                  raw: list (items may be non-strings); existing: {name: canonical}
                  accepted: {name_for(canonical): Node}
                  rejected: list of {"expression": <the raw item>, "reason": <str>}; a parse failure's reason
                  is str(ValueError) of factor_dsl.parse VERBATIM; duplicates (canonical equal to a stored one
                  or to an earlier item of the batch, or a generated name already in existing) and items
                  beyond
                  MAX_PROPOSALS valid ones are rejected too (one entry each, "expression" = the raw item).
  DB          holdout_start(conn) -> date | None     SELECT min(window_start) FROM mkt.portfolio_backtests
                                                     WHERE kind = 'holdout'
              ask(conn, client, day, *, use_cache=True) -> (reply, accepted, rejected)
                  reads `SELECT name, expression FROM mkt.factors` only (no status/metric tables), calls
                  `llm_client.call(conn, client, <miner role>, system, user, SCHEMA, use_cache=use_cache)`
                  through the MODULE (`llm_client.call`), writes nothing. Unparseable stored rows are skipped
                  from the prompt/dedup but their names still count for name clashes. A reply whose status is
                  not "ok" gives ({}, []) . reply.data = {"expressions": [...]}.
              propose(conn, client, day, log) -> dict
                  1 ask; 2 not ok / nothing accepted -> early return, nothing stored; 3 no hold-out row ->
                  {"stored": 0, "error": "...hold-out..."} and no panel is loaded; 4 `panel.load(conn,
                  start=MINE_START - timedelta(WARMUP_DAYS), end=holdout_start - 1 day)` then
                  `factors_runner.validate_all(panel, accepted, MINE_START, end)`; 5
                  `factors_runner.store_factors(conn, results, "llm")` +
                  `factors_runner._store(conn, results)`
                  + conn.commit(); 6 `llm_client.record_outcome(conn, reply.call_id, {"proposed", "rejected",
                  "stored", "active", "window"})`. Seams are called through their modules (panel.load,
                  factors_runner.*, llm_client.*) so tests can patch them.
"""

import datetime as dt
import hashlib

import pytest

from horsemoon_analytics import factor_dsl, factors_runner, llm_client, llm_miner, panel
from horsemoon_analytics.factor_dsl import MAX_DEPTH, MAX_NODES, MAX_WINDOW, OPERATORS, canonical, parse

DAY = dt.date(2026, 11, 12)
HOLDOUT = dt.date(2024, 3, 4)
LOOKAHEAD = "ref($close, -1)"


def _canon(text):
    return canonical(parse(text))


class _Cursor:
    def __init__(self, db):
        self.db = db
        self.rows = []

    def execute(self, sql, params=None):
        self.rows = self.db.record(sql, params)
        return self

    def executemany(self, sql, seq):
        for params in seq:
            self.execute(sql, params)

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
    def __init__(self, factors=(), holdout=HOLDOUT):
        self.factors = list(factors)  # (name, expression)
        self.holdout = holdout
        self.calls = []
        self.commits = 0

    def record(self, sql, params):
        s = " ".join(str(sql).split())
        self.calls.append(s)
        low = s.lower()
        if "portfolio_backtests" in low:
            return [(self.holdout,)]
        if "from mkt.factors" in low:
            return list(self.factors)
        return []

    def execute(self, sql, params=None):
        return _Cursor(self).execute(sql, params)

    def cursor(self):
        return _Cursor(self)

    def commit(self):
        self.commits += 1

    def sql(self):
        return " ".join(self.calls).lower()


class _Spy:
    """Patches llm_client.call/record_outcome, panel.load and the factors_runner seams; records calls."""

    def __init__(self, monkeypatch, expressions=None, status="ok"):
        self.calls, self.outcomes, self.loads = [], [], []
        self.validated, self.stored, self.raw_stored = [], [], []
        self.expressions, self.status = expressions or [], status
        monkeypatch.setattr(llm_client, "call", self._call)
        monkeypatch.setattr(
            llm_client, "record_outcome", lambda conn, cid, out: self.outcomes.append((cid, out))
        )
        monkeypatch.setattr(panel, "load", self._load)
        monkeypatch.setattr(factors_runner, "validate_all", self._validate)
        monkeypatch.setattr(
            factors_runner, "store_factors", lambda conn, res, src: self.stored.append((res, src))
        )
        monkeypatch.setattr(
            factors_runner, "_store", lambda conn, res: self.raw_stored.append(res) or 0
        )

    def _call(self, conn, client, role, system, user, schema, *, use_cache=True, accept=None):
        self.calls.append(
            {"role": role, "system": system, "user": user, "schema": schema, "use_cache": use_cache,
             "accept": accept}
        )  # fmt: skip
        ok = self.status == "ok"
        return llm_client.Reply(
            status=self.status, data={"expressions": self.expressions} if ok else None, served_model="m",
            usage={}, refusal=None if ok else "cyber", error=None, call_id=41,
        )  # fmt: skip

    def _load(self, conn, *, start, end):
        self.loads.append((start, end))
        return "PANEL"

    def _validate(self, pan, factors, start, end):
        self.validated.append((pan, dict(factors), start, end))
        return [
            factors_runner.Result(n, canonical(node), {}, {}, accepted=i == 0)
            for i, (n, node) in enumerate(factors.items())
        ]


# --- screen: parse, look-ahead, limits, dedup, names, cap -------------------------------------------
def test_a_proposal_that_fails_parse_is_rejected_with_the_parsers_message():
    with pytest.raises(ValueError) as err:
        parse("ts_mean($close,")
    accepted, rejected = llm_miner.screen(["ts_mean($close,", "rank($volume)"], {})
    assert [r["expression"] for r in rejected] == ["ts_mean($close,"]
    assert rejected[0]["reason"] == str(err.value)
    assert list(accepted) == [llm_miner.name_for(_canon("rank($volume)"))]


@pytest.mark.parametrize(
    "bad",
    [
        LOOKAHEAD,
        "shift($close, 1)",
        f"ts_mean($close, {MAX_WINDOW + 1})",
        "ts_mean(" * 40 + "$close" + ", 2)" * 40,
    ],
)
def test_lookahead_unknown_operator_and_limit_breaches_are_rejected_verbatim(bad):
    with pytest.raises(ValueError) as err:
        parse(bad)
    accepted, rejected = llm_miner.screen([bad], {})
    assert accepted == {}
    assert rejected[0]["reason"] == str(err.value)


def test_non_string_items_are_rejected_not_raised():
    accepted, rejected = llm_miner.screen([None, 5, {"a": 1}, "rank($volume)"], {})
    assert len(accepted) == 1
    assert [r["expression"] for r in rejected] == [None, 5, {"a": 1}]


def test_a_proposal_equal_in_canonical_form_to_a_stored_expression_is_a_duplicate():
    stored = {"SEED_MOM": _canon("ts_mean($close, 5)"), "SEED_SUM": _canon("add($close, $open)")}
    raw = ["ts_mean( $close ,5.0 )", "$close + $open", "rank($volume)"]
    accepted, rejected = llm_miner.screen(raw, stored)
    assert len(accepted) == 1
    assert [r["expression"] for r in rejected] == ["ts_mean( $close ,5.0 )", "$close + $open"]
    assert all("duplicate" in r["reason"].lower() for r in rejected)


def test_two_spellings_of_one_expression_in_a_batch_keep_the_first_only():
    accepted, rejected = llm_miner.screen(["add($close, $open)", "$close + $open"], {})
    assert len(accepted) == 1
    assert [r["expression"] for r in rejected] == ["$close + $open"]


def test_names_are_llm_plus_the_canonical_hash():
    c = _canon("rank($volume)")
    assert llm_miner.name_for(c) == "LLM_" + hashlib.sha256(c.encode()).hexdigest()[:10].upper()
    accepted, _ = llm_miner.screen(["rank($volume)"], {})
    assert accepted[llm_miner.name_for(c)] == parse("rank($volume)")


def test_a_generated_name_that_already_exists_is_never_accepted():
    c = _canon("rank($volume)")
    accepted, rejected = llm_miner.screen(["rank($volume)"], {llm_miner.name_for(c): _canon("rank($close)")})
    assert accepted == {}
    assert [r["expression"] for r in rejected] == ["rank($volume)"]


def test_more_than_max_proposals_are_cut_and_noted():
    raw = [f"ts_mean($close, {w})" for w in range(2, 9)]  # 7 distinct valid
    accepted, rejected = llm_miner.screen(raw, {})
    assert llm_miner.MAX_PROPOSALS == 5
    assert len(accepted) == 5
    assert [r["expression"] for r in rejected] == raw[5:]


# --- prompts ---------------------------------------------------------------------------------------
def test_the_system_prompt_lists_operators_fields_and_limits_and_carries_no_metric_or_status():
    text = llm_miner.system_prompt()
    for op in OPERATORS:
        assert op in text
    for field in panel.FIELDS:
        assert field in text
    for needle in (MAX_WINDOW, MAX_NODES, MAX_DEPTH, factor_dsl.ACCEPTED_SYNTAX):
        assert str(needle) in text
    low = text.lower()
    banned = ("icir", "rank_ic", "turnover", "sharpe", "status", "candidate", "retired", "holdout")
    banned += ("hold-out",)
    for word in banned:
        assert word not in low


def test_the_system_prompt_is_byte_stable_across_calls():
    assert llm_miner.system_prompt() == llm_miner.system_prompt()
    assert isinstance(llm_miner.system_prompt(), str)


def test_the_user_prompt_has_the_date_the_sorted_canonicals_and_the_cap():
    a, b = _canon("ts_mean($close, 5)"), _canon("rank($volume)")
    text = llm_miner.user_prompt(DAY, [a, b])
    assert DAY.isoformat() in text
    first, second = sorted([a, b])
    assert text.index(first) < text.index(second)
    assert str(llm_miner.MAX_PROPOSALS) in text
    assert llm_miner.user_prompt(DAY, [b, a]) == text


# --- ask -------------------------------------------------------------------------------------------
def test_ask_sends_the_miner_prompt_with_stored_canonicals_and_no_metrics_or_names(monkeypatch):
    c = _canon("ts_mean($close, 5)")
    db = _Db(factors=[("SEED_MOM_5", c), ("BROKEN", "ts_mean(")])
    spy = _Spy(monkeypatch, expressions=["rank($volume)", LOOKAHEAD])
    reply, accepted, rejected = llm_miner.ask(db, object(), DAY)
    (call,) = spy.calls
    assert call["role"] in ("miner", llm_client.ROLES["miner"])
    assert call["schema"] == llm_miner.SCHEMA
    assert call["system"] == llm_miner.system_prompt()
    assert call["user"] == llm_miner.user_prompt(DAY, [c])
    assert "SEED_MOM_5" not in call["user"] and "ts_mean(" not in call["user"].replace(c, "")
    sql = db.sql()
    for table in ("factor_metrics", "factor_ic_daily", "portfolio_backtests", "status", "factor_ensemble"):
        assert table not in sql
    assert reply.status == "ok"
    assert list(accepted) == [llm_miner.name_for(_canon("rank($volume)"))]
    assert [r["expression"] for r in rejected] == [LOOKAHEAD]
    assert not [s for s in db.calls if s.lower().startswith(("insert", "update", "delete"))]
    assert db.commits == 0


def test_ask_forwards_use_cache_false_to_call(monkeypatch):
    spy = _Spy(monkeypatch)
    llm_miner.ask(_Db(), object(), DAY, use_cache=False)
    llm_miner.ask(_Db(), object(), DAY)
    assert [c["use_cache"] for c in spy.calls] == [False, True]


def test_ask_on_a_refused_reply_returns_nothing(monkeypatch):
    _Spy(monkeypatch, status="refused")
    reply, accepted, rejected = llm_miner.ask(_Db(), object(), DAY)
    assert (reply.status, accepted, rejected) == ("refused", {}, [])


# --- propose ---------------------------------------------------------------------------------------
def test_the_validation_panel_ends_the_day_before_the_first_holdout_session(monkeypatch):
    db = _Db(holdout=HOLDOUT)
    spy = _Spy(monkeypatch, expressions=["rank($volume)", "rank($close)"])
    llm_miner.propose(db, object(), DAY, lambda *_: None)
    end = HOLDOUT - dt.timedelta(days=1)
    assert spy.loads == [(llm_miner.MINE_START - dt.timedelta(days=factors_runner.WARMUP_DAYS), end)]
    assert dt.date(2017, 1, 1) == llm_miner.MINE_START
    ((pan, factors, start, vend),) = spy.validated
    assert (pan, start, vend) == ("PANEL", llm_miner.MINE_START, end)
    expected = {llm_miner.name_for(_canon("rank($volume)")), llm_miner.name_for(_canon("rank($close)"))}
    assert set(factors) == expected


def test_with_no_holdout_row_the_miner_refuses_before_loading_a_panel(monkeypatch):
    db = _Db(holdout=None)
    spy = _Spy(monkeypatch, expressions=["rank($volume)"])
    out = llm_miner.propose(db, object(), DAY, lambda *_: None)
    assert out["stored"] == 0 and "hold-out" in out["error"].lower()
    assert spy.loads == [] and spy.validated == [] and spy.stored == [] and spy.raw_stored == []
    assert db.commits == 0


def test_accepted_proposals_are_stored_with_source_llm_and_the_outcome_recorded(monkeypatch):
    db = _Db(factors=[("SEED", _canon("ts_mean($close, 5)"))])
    spy = _Spy(monkeypatch, expressions=["rank($volume)", "rank($close)", "ts_mean($close, 5)", LOOKAHEAD])
    out = llm_miner.propose(db, object(), DAY, lambda *_: None)
    ((results, source),) = spy.stored
    assert source == "llm"
    assert [r.name for r in results] == list(spy.validated[0][1])
    assert spy.raw_stored == [results]
    assert db.commits >= 1
    ((call_id, outcome),) = spy.outcomes
    assert call_id == 41
    assert out["stored"] == 2 and out["active"] == 1
    assert (outcome["proposed"], outcome["stored"], outcome["active"]) == (4, 2, 1)
    assert len(outcome["rejected"]) == 2 and "window" in outcome


@pytest.mark.parametrize("status", ["refused", "invalid", "error"])
def test_a_reply_that_is_not_ok_stores_nothing(monkeypatch, status):
    db = _Db()
    spy = _Spy(monkeypatch, status=status)
    llm_miner.propose(db, object(), DAY, lambda *_: None)
    assert spy.loads == [] and spy.validated == [] and spy.stored == [] and spy.raw_stored == []
    assert db.commits == 0


def test_when_every_proposal_is_rejected_nothing_is_loaded_or_stored(monkeypatch):
    db = _Db(factors=[("SEED", _canon("rank($volume)"))])
    spy = _Spy(monkeypatch, expressions=["rank($volume)", LOOKAHEAD])
    llm_miner.propose(db, object(), DAY, lambda *_: None)
    assert spy.loads == [] and spy.stored == [] and spy.raw_stored == []


# --- round 2: failures are visible (R1), the hold-out is checked before the paid call, shapes (R2) ----
def test_with_no_holdout_row_no_paid_call_is_made_and_the_result_is_skipped_with_an_error(monkeypatch):
    spy = _Spy(monkeypatch, expressions=["rank($volume)"])
    out = llm_miner.propose(_Db(holdout=None), object(), DAY, lambda *_: None)
    assert spy.calls == []
    assert out["status"] == "skipped" and "hold-out" in out["error"].lower() and out["stored"] == 0


@pytest.mark.parametrize("status", ["refused", "invalid", "error"])
def test_a_reply_that_is_not_ok_is_returned_with_its_status_and_an_error_and_recorded(monkeypatch, status):
    spy = _Spy(monkeypatch, status=status)
    out = llm_miner.propose(_Db(), object(), DAY, lambda *_: None)
    assert out["status"] == status and out["error"]
    assert [cid for cid, _ in spy.outcomes] == [41]
    assert spy.outcomes[0][1]["status"] == status


def test_when_every_proposal_is_rejected_the_result_is_invalid_with_an_error_and_recorded(monkeypatch):
    spy = _Spy(monkeypatch, expressions=[LOOKAHEAD])
    out = llm_miner.propose(_Db(), object(), DAY, lambda *_: None)
    assert out["status"] == "invalid" and "rejected" in out["error"]
    assert [cid for cid, _ in spy.outcomes] == [41]


def test_an_empty_proposal_list_is_ok_and_a_stored_run_is_ok(monkeypatch):
    spy = _Spy(monkeypatch, expressions=[])
    assert llm_miner.propose(_Db(), object(), DAY, lambda *_: None)["status"] == "ok"
    spy = _Spy(monkeypatch, expressions=["rank($volume)"])
    out = llm_miner.propose(_Db(), object(), DAY, lambda *_: None)
    assert out["status"] == "ok" and "error" not in out
    assert spy.outcomes[0][1]["status"] == "ok"


def test_the_miner_passes_a_shape_check_for_a_list_of_strings(monkeypatch):
    spy = _Spy(monkeypatch)
    llm_miner.ask(_Db(), object(), DAY)
    accept = spy.calls[0]["accept"]
    accept({"expressions": ["rank($volume)"]})
    for bad in ({}, {"expressions": "rank($volume)"}, {"expressions": [1]}, {"expressions": None}, []):
        with pytest.raises(ValueError):
            accept(bad)
