"""The LLM layer is OFF by default (T8 cycle wiring, T9 CLI), DB-free and network-free.

CONTRACT the coder follows (plan 02-plan.md A1, A9, T8, T9):

  Switch      `llm_client.enabled()` is True only when env HM_LLM_ENABLED == "1".
  factor_cycle
              LLM_JOB = "factors_llm"
              active_stages() -> tuple   returns the module-level `STAGES` object itself (identity) when off,
                                         else `STAGES + (("llm", llm_stage),)`. It reads the module global at
                                         call time, so monkeypatching `factor_cycle.STAGES` is honoured.
              run_cycle(..., stages=None)  stages = stages or active_stages(); the default run with the switch
                                         off must record the same SQL and stage calls as stages=STAGES.
              cycle_due(conn)            uses active_stages().
              llm_stage(url, day, state, p, th, log) -> int
                  1. state.pop("ctx", None)
                  2. own connection via psycopg.connect(url); db._start_run(conn, LLM_JOB)
                  3. llm_client.make_client(), then llm_screener.diagnose(conn, client, day), then
                     llm_miner.propose(conn, client, day, log), each reached through its MODULE attribute and
                     each in its own try/except Exception; errors collected as "<step>: <Type>: <msg>"
                     (step names: client, diagnose, propose). A failed make_client skips both calls.
                  4. db._finish_run(conn, rid, n, "; ".join(errors) or None)
                  5. ALWAYS returns 0 (never burns MAX_ATTEMPTS, never fails the cycle).
              The stale-run UPDATE passes list(JOBS) + [LLM_JOB] only when an "llm" stage is in `stages`.
  CLI         hm-analytics llm status
              hm-analytics llm propose|diagnose|suggest [--date D]
              hm-analytics llm stability --what {diagnose,propose} --n N [--date D]
              hm-analytics llm similarity --names A,B,...
              status works when off (prints on/off, model, "key: set|not set", never the key value) and
              survives an unreachable DB. Every other command, when off, prints
              "llm: off (set HM_LLM_ENABLED=1 and ANTHROPIC_API_KEY to enable)" to stderr and returns 1
              BEFORE psycopg.connect and before any client is built.
"""

# ruff: noqa: F811 - `db` and `world` are pytest fixtures imported from test_factor_cycle and used as arguments
import importlib
import importlib.util
import sys
import types

import psycopg
import pytest

# DB stub, world fixtures and helpers of the cycle tests (same directory)
from test_factor_cycle import DAY, TH, URL, P, _Db, _finishes, _opened, _World, db, world  # noqa: F401

from horsemoon_analytics import __main__ as cli
from horsemoon_analytics import factor_cycle

SENTINEL_KEY = "sk-ant-SENTINEL-do-not-leak-0123456789"
OFF_LINE = "llm: off (set HM_LLM_ENABLED=1 and ANTHROPIC_API_KEY to enable)"


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    monkeypatch.delenv("HM_LLM_ENABLED", raising=False)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)


class _FakeAnthropic:
    """A sys.modules stand-in for the SDK: counts constructions, and nothing may construct it here."""

    def __init__(self, monkeypatch):
        self.built = 0
        mod = types.ModuleType("anthropic")

        def ctor(*a, **k):
            self.built += 1
            raise AssertionError("the Anthropic SDK client must not be built")

        mod.Anthropic = ctor
        monkeypatch.setitem(sys.modules, "anthropic", mod)


@pytest.fixture
def sdk(monkeypatch):
    return _FakeAnthropic(monkeypatch)


def _llm(name):
    return importlib.import_module(f"horsemoon_analytics.{name}")


def _stub_stages(calls):
    def mk(n):
        def stage(url, day, state, p, th, log):
            calls.append(n)
            return 0

        return stage

    return tuple((n, mk(n)) for n in ("miner", "screener", "trader"))


def _run_finishes(stub):
    """The run bookings (rows, status, error, id); the 3-parameter stale sweep comes first in _finishes."""
    return [f for f in _finishes(stub) if len(f) == 4]


def _default_run(**kw):
    return factor_cycle.run_cycle(URL, p=P, th=TH, log=lambda *a: None, **kw)


# --- T8: switch off ------------------------------------------------------------------------------
def test_active_stages_is_the_stages_object_itself_when_off():
    assert factor_cycle.active_stages() is factor_cycle.STAGES
    assert [n for n, _ in factor_cycle.STAGES] == ["miner", "screener", "trader"]


@pytest.mark.parametrize("value", [None, "0", "true", "", " 1"])
def test_with_the_switch_off_a_default_run_cycle_records_exactly_the_calls_of_stages_equals_STAGES(
    monkeypatch, db, world, sdk, value  # noqa: F811
):
    assert callable(factor_cycle.active_stages)  # RED anchor: the seam must exist
    if value is not None:
        monkeypatch.setenv("HM_LLM_ENABLED", value)
    monkeypatch.delitem(sys.modules, "horsemoon_analytics.llm_client", raising=False)

    calls_explicit: list[str] = []
    stub = _stub_stages(calls_explicit)
    monkeypatch.setattr(factor_cycle, "STAGES", stub)
    assert _default_run(stages=stub) == 0
    explicit_sql, explicit_rows = list(db.calls), dict(world.rows)

    # a fresh world, then the default (stages not given)
    db.calls.clear()
    world.rows.clear()
    world.saved.clear()
    calls_default: list[str] = []
    monkeypatch.setattr(factor_cycle, "STAGES", _stub_stages(calls_default))
    assert _default_run() == 0

    assert calls_default == calls_explicit == ["miner", "screener", "trader"]
    assert db.calls == explicit_sql
    assert list(world.rows[DAY]["stages"]) == list(explicit_rows[DAY]["stages"]) == [
        "miner", "screener", "trader",
    ]  # fmt: skip
    assert sdk.built == 0


def test_with_the_switch_off_the_sdk_is_never_imported_and_no_job_is_booked_for_llm(monkeypatch, db, world):
    monkeypatch.delitem(sys.modules, "anthropic", raising=False)
    calls: list[str] = []
    monkeypatch.setattr(factor_cycle, "STAGES", _stub_stages(calls))
    assert callable(factor_cycle.active_stages)
    assert _default_run() == 0
    assert "anthropic" not in sys.modules
    assert [j for j, _ in _opened(db)] == ["factors_cycle"]
    stale = [p for s, p in db.calls if s.lower().startswith("update mkt.ingestion_runs") and "stale" in str(p)]  # noqa: E501
    assert stale and "factors_llm" not in stale[0][1]
    assert not any("llm_calls" in s for s, _ in db.calls)


def test_with_the_switch_off_the_llm_stage_returns_0_and_builds_no_client(monkeypatch, db, sdk):
    state = {"ctx": object()}
    _llm("llm_client")  # the module exists; make_client must refuse while off
    for mod, fn in (("llm_screener", "diagnose"), ("llm_miner", "propose")):
        monkeypatch.setattr(
            _llm(mod), fn, lambda *a, **k: pytest.fail("no model step may run while off"), raising=False
        )
    assert factor_cycle.llm_stage(URL, DAY, state, P, TH, lambda *a: None) == 0
    assert "ctx" not in state
    assert sdk.built == 0
    assert "anthropic" in sys.modules and sys.modules["anthropic"].Anthropic.__name__ == "ctor"  # noqa: E501


# --- T8: switch on (fake client, fake model steps) -----------------------------------------------
class _Steps:
    """Records the model steps the llm stage reaches through the module attributes."""

    def __init__(
        self,
        monkeypatch,
        *,
        client_error=None,
        diagnose_error=None,
        propose_error=None,
        diagnose_result=None,
        propose_result=None,
    ):
        self.log: list[str] = []
        self.client = object()
        self.clients_seen: list[object] = []
        steps = self

        def make_client():
            steps.log.append("client")
            if client_error:
                raise client_error
            return steps.client

        def diagnose(conn, client, day, **kw):
            steps.log.append("diagnose")
            steps.clients_seen.append(client)
            if diagnose_error:
                raise diagnose_error
            return diagnose_result or {}

        def propose(conn, client, day, log, **kw):
            steps.log.append("propose")
            steps.clients_seen.append(client)
            if propose_error:
                raise propose_error
            return propose_result or {}

        monkeypatch.setattr(_llm("llm_client"), "make_client", make_client)
        monkeypatch.setattr(_llm("llm_screener"), "diagnose", diagnose)
        monkeypatch.setattr(_llm("llm_miner"), "propose", propose)


@pytest.fixture
def on(monkeypatch):
    monkeypatch.setenv("HM_LLM_ENABLED", "1")


def test_when_on_active_stages_appends_llm_after_trader_and_leaves_STAGES_alone(on):
    stages = factor_cycle.active_stages()
    assert [n for n, _ in stages] == ["miner", "screener", "trader", "llm"]
    assert stages[:3] == factor_cycle.STAGES
    assert stages[3][1] is factor_cycle.llm_stage
    assert [n for n, _ in factor_cycle.STAGES] == ["miner", "screener", "trader"]
    assert factor_cycle.LLM_JOB == "factors_llm"


def test_when_on_llm_runs_after_the_trader_and_the_cycle_is_ok(monkeypatch, db, world, on):  # noqa: F811
    steps = _Steps(monkeypatch)
    calls: list[str] = []
    monkeypatch.setattr(factor_cycle, "STAGES", _stub_stages(calls))
    # the stub trader has already "written the paper book" when the llm stage starts
    monkeypatch.setattr(factor_cycle.db, "_start_run", lambda conn, job: calls.append(f"open:{job}") or 7)
    assert _default_run() == 0
    assert calls == [
        "open:factors_cycle", "miner", "screener", "trader", "open:factors_llm",
    ]  # fmt: skip
    assert steps.log == ["client", "diagnose", "propose"]
    assert steps.clients_seen == [steps.client, steps.client]
    assert list(world.rows[DAY]["stages"]) == ["miner", "screener", "trader", "llm"]
    assert world.rows[DAY]["status"] == "ok" and world.rows[DAY]["attempts"] == 1


def test_when_on_the_stale_sweep_also_covers_the_llm_job(monkeypatch, db, world, on):  # noqa: F811
    _Steps(monkeypatch)
    monkeypatch.setattr(factor_cycle, "STAGES", _stub_stages([]))
    assert _default_run() == 0
    stale = [p for s, p in db.calls if s.lower().startswith("update mkt.ingestion_runs") and "stale" in str(p)]  # noqa: E501
    assert "factors_llm" in stale[0][1]


def test_the_llm_stage_frees_the_loaded_context_first(monkeypatch, db, on):  # noqa: F811
    _Steps(monkeypatch)
    state = {"ctx": object(), "other": 1}
    assert factor_cycle.llm_stage(URL, DAY, state, P, TH, lambda *a: None) == 0
    assert state == {"other": 1}


def test_an_llm_stage_whose_steps_raise_returns_0_books_factors_llm_failed_and_the_cycle_is_ok(
    monkeypatch, db, world, on  # noqa: F811
):
    steps = _Steps(
        monkeypatch, diagnose_error=RuntimeError("quota gone"), propose_error=ValueError("bad json")
    )
    calls: list[str] = []
    monkeypatch.setattr(factor_cycle, "STAGES", _stub_stages(calls))
    assert _default_run() == 0
    assert steps.log == ["client", "diagnose", "propose"]  # a failed diagnose does not skip the miner
    assert world.rows[DAY]["status"] == "ok"
    assert world.rows[DAY]["stages"]["llm"]["status"] == "ok"
    assert [j for j, _ in _opened(db)] == ["factors_cycle", "factors_llm"]
    rows, status, error, rid = _run_finishes(db)[0]  # the llm run is finished before the cycle run
    assert status == "failed"
    assert "diagnose: RuntimeError: quota gone" in error and "propose: ValueError: bad json" in error


def test_a_missing_client_is_recorded_and_skips_both_model_steps_without_failing(monkeypatch, db, world, on):  # noqa: F811
    steps = _Steps(monkeypatch, client_error=RuntimeError("ANTHROPIC_API_KEY is empty"))
    monkeypatch.setattr(factor_cycle, "STAGES", _stub_stages([]))
    assert _default_run() == 0
    assert steps.log == ["client"]
    assert "ANTHROPIC_API_KEY is empty" in _run_finishes(db)[0][2]
    assert world.rows[DAY]["status"] == "ok"


def test_a_failing_llm_stage_never_burns_attempts_and_is_not_retried(monkeypatch, db, world, on):  # noqa: F811
    steps = _Steps(monkeypatch, diagnose_error=RuntimeError("x"), propose_error=RuntimeError("y"))
    calls: list[str] = []
    monkeypatch.setattr(factor_cycle, "STAGES", _stub_stages(calls))
    assert _default_run() == 0
    assert world.rows[DAY]["attempts"] == 1
    calls.clear()
    steps.log.clear()
    opened = len(_opened(db))
    assert _default_run() == 0  # status ok: a no-op, no second model call, nothing booked
    assert calls == [] and steps.log == [] and len(_opened(db)) == opened
    assert world.rows[DAY]["attempts"] == 1


def test_a_crash_before_the_llm_stage_still_retries_without_running_llm_early(monkeypatch, db, world, on):  # noqa: F811
    steps = _Steps(monkeypatch)
    calls: list[str] = []
    stub = list(_stub_stages(calls))

    def boom(url, day, state, p, th, log):
        raise RuntimeError("trader down")

    monkeypatch.setattr(factor_cycle, "STAGES", (stub[0], stub[1], ("trader", boom)))
    assert _default_run() == 1
    assert steps.log == []  # the paper book failed first, so the LLM never runs ahead of it


def test_cycle_due_counts_the_llm_stage_only_when_on(monkeypatch, db):  # noqa: F811
    ok = {n: {"status": "ok"} for n in ("miner", "screener", "trader")}
    done = {"status": "failed", "attempts": 1, "stages": ok}
    monkeypatch.setattr(factor_cycle.db, "latest_session", lambda conn: DAY)
    monkeypatch.setattr(factor_cycle, "_loaded", lambda conn, day: True)
    monkeypatch.setattr(factor_cycle, "_read_cycle", lambda conn, day: done)
    assert factor_cycle.cycle_due(db) is None  # off: three stages recorded, nothing left
    monkeypatch.setenv("HM_LLM_ENABLED", "1")
    assert factor_cycle.cycle_due(db) == DAY  # on: the llm stage is still missing


# --- round 2: R1 failures booked, R6 BaseException and lost connection, R8 stage job ------------------
def test_a_non_ok_model_result_is_booked_as_an_error_on_the_llm_run_and_the_stage_still_returns_0(
    monkeypatch, db, on
):
    _Steps(
        monkeypatch,
        diagnose_result={"status": "invalid", "error": "rejected: regime must be one of x"},
        propose_result={"status": "skipped", "error": "no hold-out recorded"},
    )
    assert factor_cycle.llm_stage(URL, DAY, {}, P, TH, lambda *a: None) == 0
    rows, status, error, _rid = _run_finishes(db)[0]
    assert status == "failed" and rows == 0
    assert "diagnose: invalid: rejected: regime must be one of x" in error
    assert "propose: skipped: no hold-out recorded" in error


def test_an_ok_run_books_stored_rows_plus_one_diagnosis(monkeypatch, db, on):
    _Steps(monkeypatch, diagnose_result={"status": "ok"}, propose_result={"status": "ok", "stored": 3})
    assert factor_cycle.llm_stage(URL, DAY, {}, P, TH, lambda *a: None) == 0
    rows, status, error, _rid = _run_finishes(db)[0]
    assert (rows, status, error) == (4, "ok", None)


def test_a_base_exception_is_booked_on_the_llm_run_then_re_raised(monkeypatch, db, on):
    _Steps(monkeypatch, diagnose_error=KeyboardInterrupt())
    with pytest.raises(KeyboardInterrupt):
        factor_cycle.llm_stage(URL, DAY, {}, P, TH, lambda *a: None)
    rows, status, error, _rid = _run_finishes(db)[0]
    assert status == "failed" and "KeyboardInterrupt" in error


def test_a_lost_connection_is_logged_and_the_stage_still_returns_0(monkeypatch, db, on):
    _Steps(monkeypatch, diagnose_error=RuntimeError("quota gone"))

    def lost():
        raise OSError("connection lost")

    monkeypatch.setattr(db, "rollback", lost)
    monkeypatch.setattr(
        factor_cycle.db, "_finish_run", lambda *a: (_ for _ in ()).throw(OSError("connection lost"))
    )
    booked = []
    monkeypatch.setattr(factor_cycle.db, "_book_failure", lambda url, conn, rid, err: booked.append(err))
    logged: list[str] = []
    assert factor_cycle.llm_stage(URL, DAY, {}, P, TH, lambda *a: logged.append(" ".join(map(str, a)))) == 0
    assert booked and "quota gone" in booked[0]
    assert any("connection lost" in m for m in logged)


def test_an_unknown_stage_name_does_not_map_to_the_llm_job(db):
    with pytest.raises(KeyError):
        factor_cycle._stage_run_id(db, "bogus", 1)
    factor_cycle._stage_run_id(db, "llm", 1)
    assert "factors_llm" in str(db.calls[-1][1])


# --- T9: CLI -------------------------------------------------------------------------------------
def _no_client(*a, **k):
    pytest.fail("no client while off")


@pytest.fixture
def no_net(monkeypatch, sdk):
    """Any database connection or client construction fails the test; the URL env is set."""
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", URL)

    def no_connect(*a, **k):
        pytest.fail("the CLI must not connect to the database while the layer is off")

    monkeypatch.setattr("psycopg.connect", no_connect)
    if importlib.util.find_spec("horsemoon_analytics.llm_client"):
        mod = _llm("llm_client")
        monkeypatch.setattr(mod, "make_client", _no_client, raising=False)
        monkeypatch.setattr(mod, "AnthropicClient", _no_client, raising=False)
    return sdk


OFF_COMMANDS = [
    ["llm", "propose"],
    ["llm", "propose", "--date", "2026-11-12"],
    ["llm", "diagnose"],
    ["llm", "suggest"],
    ["llm", "stability", "--what", "diagnose", "--n", "3"],
    ["llm", "stability", "--what", "propose", "--n", "3", "--date", "2026-11-12"],
    ["llm", "similarity", "--names", "MOM_20,REV_5"],
]


@pytest.mark.parametrize("argv", OFF_COMMANDS, ids=[" ".join(a[1:]) for a in OFF_COMMANDS])
def test_cli_every_llm_subcommand_but_status_exits_1_when_off_without_connecting_or_building_a_client(
    argv, no_net, capsys
):
    assert cli.main(argv) == 1
    err = capsys.readouterr().err
    assert OFF_LINE in err
    assert no_net.built == 0


@pytest.mark.parametrize("value", ["0", "false", "true", ""])
def test_cli_stays_off_for_every_value_but_exactly_1(value, no_net, monkeypatch, capsys):
    monkeypatch.setenv("HM_LLM_ENABLED", value)
    assert cli.main(["llm", "diagnose"]) == 1
    assert OFF_LINE in capsys.readouterr().err


def test_cli_llm_status_works_when_off_with_no_database_and_never_prints_the_key(monkeypatch, sdk, capsys):
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", URL)
    monkeypatch.setenv("ANTHROPIC_API_KEY", SENTINEL_KEY)

    def down(*a, **k):
        raise OSError("database unreachable")

    monkeypatch.setattr("psycopg.connect", down)
    assert cli.main(["llm", "status"]) == 0
    out = capsys.readouterr()
    text = (out.out + out.err).lower()
    assert "off" in text and "claude-sonnet-5-5" in text
    assert "key: set" in text
    assert SENTINEL_KEY.lower() not in text
    assert sdk.built == 0


def test_cli_llm_status_says_key_not_set_when_the_key_is_missing(monkeypatch, sdk, capsys):
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", URL)
    monkeypatch.setattr("psycopg.connect", lambda *a, **k: (_ for _ in ()).throw(OSError("down")))
    assert cli.main(["llm", "status"]) == 0
    out = capsys.readouterr()
    assert "key: not set" in (out.out + out.err).lower()


class _StatusConn:
    """Answers used_today (sum) with 1234 and the coherence SELECT with 3 verdicts, one a stability repeat."""

    def execute(self, sql, params=None):
        self.sql = " ".join(str(sql).split()).lower()
        return self

    def fetchone(self):
        return (1234,)

    def fetchall(self):
        return [({"coherent": True},), ({"coherent": False},), ({"coherent": False, "stability": True},)]

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def test_cli_llm_status_shows_todays_tokens_per_role_and_the_coherence_when_the_db_is_reachable(
    monkeypatch, sdk, capsys
):
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", URL)
    monkeypatch.setenv("ANTHROPIC_API_KEY", SENTINEL_KEY)
    monkeypatch.setattr("psycopg.connect", lambda *a, **k: _StatusConn())
    assert cli.main(["llm", "status"]) == 0
    text = capsys.readouterr().out
    for role, r in _llm("llm_client").ROLES.items():
        assert f"{role}: 1234 / {r.budget}" in text
    assert "coherence" in text and "0.50" in text and "2" in text
    assert "unreachable" not in text
    assert SENTINEL_KEY not in text


def test_cli_llm_status_says_db_unreachable_when_it_cannot_connect(monkeypatch, sdk, capsys):
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", URL)
    monkeypatch.setattr("psycopg.connect", lambda *a, **k: (_ for _ in ()).throw(OSError("down")))
    assert cli.main(["llm", "status"]) == 0
    assert "db: unreachable" in capsys.readouterr().out


def test_cli_llm_status_says_db_unreachable_when_no_url_is_set(monkeypatch, sdk, capsys):
    monkeypatch.delenv("ANALYTICS_DATABASE_URL", raising=False)
    assert cli.main(["llm", "status"]) == 0
    assert "db: unreachable" in capsys.readouterr().out


@pytest.mark.parametrize("status", ["invalid", "refused", "error", "skipped"])
def test_cli_a_model_subcommand_exits_1_when_the_result_status_is_not_ok(monkeypatch, sdk, capsys, status):
    monkeypatch.setenv("HM_LLM_ENABLED", "1")
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", URL)
    monkeypatch.setattr("psycopg.connect", lambda *a, **k: _StatusConn())
    monkeypatch.setattr(_llm("llm_client"), "make_client", lambda: object())
    monkeypatch.setattr(
        _llm("llm_screener"), "diagnose", lambda *a, **k: {"status": status, "error": "why", "regime": None}
    )
    assert cli.main(["llm", "diagnose", "--date", "2026-11-12"]) == 1
    captured = capsys.readouterr()
    assert status in captured.out and "why" in captured.out


def test_cli_a_model_subcommand_exits_0_when_ok(monkeypatch, sdk, capsys):
    monkeypatch.setenv("HM_LLM_ENABLED", "1")
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", URL)
    monkeypatch.setattr("psycopg.connect", lambda *a, **k: _StatusConn())
    monkeypatch.setattr(_llm("llm_client"), "make_client", lambda: object())
    monkeypatch.setattr(_llm("llm_screener"), "diagnose", lambda *a, **k: {"status": "ok", "regime": "x"})
    assert cli.main(["llm", "diagnose", "--date", "2026-11-12"]) == 0


def test_cli_llm_help_lists_the_subcommands(capsys):
    with pytest.raises(SystemExit) as e:
        cli.main(["llm", "--help"])
    assert e.value.code == 0
    text = capsys.readouterr().out
    for name in ("status", "propose", "diagnose", "suggest", "stability", "similarity"):
        assert name in text


def test_cli_llm_requires_a_subcommand(capsys):
    with pytest.raises(SystemExit) as e:
        cli.main(["llm"])
    assert e.value.code == 2
    assert "usage" in capsys.readouterr().err.lower()


def test_cli_llm_status_names_the_exception_type_of_a_connect_error_never_its_text(monkeypatch, sdk, capsys):
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", URL)
    monkeypatch.setattr(
        "psycopg.connect", lambda *a, **k: (_ for _ in ()).throw(OSError("host=secret user=u"))
    )
    assert cli.main(["llm", "status"]) == 0
    out = capsys.readouterr().out
    assert "db: unreachable (OSError)" in out and "secret" not in out


def test_cli_llm_status_reports_a_non_connect_error_as_a_ledger_error(monkeypatch, sdk, capsys):
    class Conn(_StatusConn):
        def execute(self, *a, **k):
            raise RuntimeError("relation host=secret missing")

    monkeypatch.setenv("ANALYTICS_DATABASE_URL", URL)
    monkeypatch.setattr("psycopg.connect", lambda *a, **k: Conn())
    assert cli.main(["llm", "status"]) == 0
    out = capsys.readouterr().out
    assert "ledger: RuntimeError" in out and "unreachable" not in out and "secret" not in out


def test_cli_llm_suggest_exits_1_for_a_refused_suggestion_and_shows_the_reason(monkeypatch, sdk, capsys):
    monkeypatch.setenv("HM_LLM_ENABLED", "1")
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", URL)
    monkeypatch.setattr("psycopg.connect", lambda *a, **k: _StatusConn())
    monkeypatch.setattr(_llm("llm_client"), "make_client", lambda: object())
    reply = _llm("llm_client").Reply("refused", None, "m", {}, "cyber", None, call_id=None)
    monkeypatch.setattr(_llm("llm_client"), "call", lambda *a, **k: reply)
    assert cli.main(["llm", "suggest", "--date", "2026-11-12"]) == 1
    assert "cyber" in capsys.readouterr().out


def _on(monkeypatch):
    monkeypatch.setenv("HM_LLM_ENABLED", "1")
    monkeypatch.setenv("ANALYTICS_DATABASE_URL", URL)
    monkeypatch.setattr("psycopg.connect", lambda *a, **k: _StatusConn())
    monkeypatch.setattr(_llm("llm_client"), "make_client", lambda: object())


def test_an_operational_error_in_llm_diagnose_prints_the_type_not_the_message(monkeypatch, sdk, capsys):
    _on(monkeypatch)

    def down(*a, **k):
        raise psycopg.OperationalError("connection to host=db.internal user=hm password=hunter2 failed")

    monkeypatch.setattr(_llm("llm_screener"), "diagnose", down)
    assert cli.main(["llm", "diagnose", "--date", "2026-11-12"]) == 1
    err = capsys.readouterr().err
    assert "OperationalError" in err and "db.internal" not in err and "hunter2" not in err


@pytest.mark.parametrize("exc", [ValueError("no such date"), "budget"])
def test_a_validation_or_budget_error_in_llm_diagnose_keeps_its_message(monkeypatch, sdk, capsys, exc):
    _on(monkeypatch)
    if exc == "budget":
        exc = _llm("llm_client").BudgetExceeded("daily budget used up")

    def fail(*a, **k):
        raise exc

    monkeypatch.setattr(_llm("llm_screener"), "diagnose", fail)
    assert cli.main(["llm", "diagnose", "--date", "2026-11-12"]) == 1
    assert str(exc) in capsys.readouterr().err
