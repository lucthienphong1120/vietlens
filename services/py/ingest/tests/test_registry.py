from horsemoon_ingest.registry import load_jobs
from horsemoon_ingest.schedule import TZ


def test_all_jobs_registered():
    jobs = load_jobs()
    assert {
        "eod_bars",
        "financials",
        "news_crawl",
        "macro_scrape",
        "symbols",
        "flows_daily",
        "company",
        "corporate_actions",
        "trading_calendar",
    } <= set(jobs)


def test_crons_are_five_fields():
    for j in load_jobs().values():
        assert len(j.schedule.cron.split()) == 5, j.name
        assert j.sources, j.name


def test_schedule_matches_doc_04():
    jobs = load_jobs()
    assert TZ == "Asia/Ho_Chi_Minh"
    assert jobs["eod_bars"].schedule.cron.startswith("0 2 ")
    assert jobs["eod_bars"].schedule.window_end == "04:30"
    assert jobs["financials"].schedule.cron.startswith("0 3 ")
    assert not jobs["news_crawl"].schedule.trading_days_only
    assert jobs["macro_scrape"].schedule.cron == "0 9 * * *"


def test_symbols_job_registered_for_vci():
    job = load_jobs()["symbols"]
    assert "vci" in job.sources
    assert job.schedule.cron.split()[4].isdigit()  # weekly


def test_groups_list_known_jobs_in_dependency_order():
    from horsemoon_ingest.registry import GROUPS

    jobs = load_jobs()
    for name, members in GROUPS.items():
        assert set(members) <= set(jobs), name
    full = GROUPS["all"]
    assert full.index("symbols") < full.index("eod_bars") < full.index("trading_calendar")
    assert full.index("eod_bars") < full.index("flows_daily")
    assert "news_crawl" in GROUPS["daily"] and "symbols" not in GROUPS["daily"]
