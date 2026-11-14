# services/py

The Python services form a **uv workspace**. The root is `/pyproject.toml`, with members `services/py/*`. None of them is exposed to the internet (docs/02-architecture.md §4, §9).

| Package | Import | Role |
|---|---|---|
| `common` | `horsemoon_common` | Canonical pydantic v2 models that mirror `packages/contracts`, plus the label enums from doc 10 §1. `enums` is stdlib-only |
| `ingest` | `horsemoon_ingest` | Batch jobs (registry + scheduler) that load the whole HOSE/HNX/UPCOM universe and the 5 indices into `mkt.*` as role `hm_ingest`. See [ingest](#ingest) below |
| `analytics` | `horsemoon_analytics` | docs/10 v0.2 end to end: indicators, bases/pivot/stage, trade plan, six analysts, convergence/verdict, Early Score, sector RRG (ICB 1–3, weekly), regime, breadth, brief, signals, `mkt.screener_daily` (screens Hiệu suất / Tích lũy / Hồi & Điều chỉnh, `screener.py`, docs/14), rule-based Vietnamese rationale. `hm-analytics` CLI writes `mkt.*` analytics tables as `hm_analytics`; internal FastAPI app (`/healthz`, `/v1/rrg/phase`). `backtest.py`: pure §11 signal backtest (fills, costs, R, equal-weight equity, Sharpe/MDD/turnover, walk-forward splitter, release gate). `backtest_runner.py` + `hm-analytics backtest`: read-only DB runner for score rules. Factor library (docs/10 §15): `panel.py` (point-in-time panel), `factor_dsl.py` (parser, AST, NTED), `factor_ops.py` (numpy operators), `factor_library.py` (170 seed factors, Alpha158 + flow/ratio), `factor_eval.py` (forward returns, IC/RankIC, thresholds), `factors_runner.py` + `hm-analytics factors` (validate / maintain into `mkt.factors`, `factor_metrics`, `factor_ic_daily`). Factor screener and portfolio backtest (docs/10 §16, no LLM): `pf_params.py` (every number in one `Params`), `pf_market.py` (trend, volatility, correlation, breadth, regime recomputed from the panel), `factor_select.py` (point-in-time selection on a purged training window, correlation de-duplication), `factor_ensemble.py` (lagged suitability, weights, composite score), `pf_construct.py` (three constructions `topk` / `exclude_bottom` / `tilt` with a rank buffer), `pf_sim.py` (long-only simulator: lots, T+2 lock, inferred ceiling/floor, costs, caps; metrics incl. information ratio vs equal weight), `pf_walkforward.py` (session-based folds, 32-config grid, per-fold choice by train information ratio with an equal-weight fallback, full/regime exposure variants, opt-in hold-out), `pf_report.py`, `pf_runner.py` (`factors screen` / `factors backtest` into `mkt.market_info_daily`, `factor_ensemble_daily`, `portfolio_backtests`, `portfolio_backtest_nav`) |

Adapters for VCI and KBS are written clean-room with httpx. **Do not add vnstock** (docs/08-api-providers.md §3).

## Run

```bash
uv sync                                   # from repo root: one .venv for all members
uv run pytest                             # or: task test:py
uv run ruff check services/py
uv run python -m horsemoon_ingest list
task ingest:slice                         # symbols + eod_bars for 8 symbols from VCI into Postgres (live, 1 req/s)
task ingest:all                           # full backfill (hours; resumable, rerun picks up what is missing)
task ingest:daily                         # incremental daily run
task ingest:schedule                      # long-running scheduler (docs/04 §2)
uv run uvicorn horsemoon_analytics.app:app --port 8090
task analytics:daily                      # hm-analytics run daily (latest session); -- --date D --symbols A,B --days N
                                          # the daily run also writes mkt.stock_waves (migration 0019): weekly RRG per ticker vs VN-Index, last 12 weeks, same maths as the sector RRG; a ticker needs >= 116 weeks of closes or it gets no row; no VNINDEX bars = skipped with a note
task analytics:backfill                   # last 260 sessions of scores, regime, breadth, brief, signals, screener_daily (run once after migration 0011)
task analytics:test:db                    # end-to-end on a throwaway database (needs DATABASE_URL superuser)
uv run hm-analytics backtest --rule 'verdict=entry'  # read-only report; also early>=70, convergence>=70; --from D --to D --max-hold N --limit-days N --include-illiquid
```

Factor library: apply migration 0013 (`task db:migrate`) **before the first run**; it adds `mkt.factors`, `mkt.factor_metrics`, `mkt.factor_ic_daily` and `mkt.symbols.delisted_at`. Then:

```bash
task analytics:factors:validate           # hm-analytics factors validate; -- --start D --end D (default start 2017-01-01); prints a text report
task analytics:factors:maintain           # hm-analytics factors maintain: re-validates active factors not checked for 90 days (last 504 sessions), retires the ones that fail
```

Factor screener and portfolio backtest (docs/10 §16): apply migration 0014 (`task db:migrate`) **before the first run**; it adds `mkt.market_info_daily`, `mkt.factor_ensemble_daily`, `mkt.portfolio_backtests` and `mkt.portfolio_backtest_nav`. The default factor thresholds are the calibrated set B (`FACTORS_VERSION 1.1.0`; the paper's set is `PAPER_THRESHOLDS`), so the next `factors validate` can change many `status` values. Run the dry run first, then the real run:

```bash
task analytics:factors:screen             # hm-analytics factors screen: market information + factor ensemble at a session, prints the top 20 names; -- --date D --horizon 5|10|20
task analytics:factors:backtest -- --dry-run   # hm-analytics factors backtest --dry-run: read-only, prints the report and "would write: N backtest rows, M NAV rows"
task analytics:factors:backtest           # walk-forward backtest (3y train / 1y test in sessions, no hold-out); -- --start D --end D --nav VND; writes 2 backtest rows (full / regime-scaled exposure, config.method_version 2) + NAV rows in one transaction
task analytics:factors:backtest -- --holdout   # adds the 2-year hold-out (4 rows): run it once, after the method is frozen; refused with --dry-run
```

Factor cycle and job queue (docs/10 §17): apply migrations 0015 (`mkt.factor_cycles`, `mkt.paper_book_daily`, `mkt.factors.review_requested_at`) and 0016 (`app.jobs`) (`task db:migrate`) **before the first run**. The cycle follows the frozen walk-forward book, so run `factors backtest` first; it refuses a session on or before the frozen `panel_end` (no paper day exists until the session after it).

```bash
task analytics:factors:cycle              # hm-analytics factors cycle: miner, screener, paper trader for one session under an advisory lock; -- --date D (default latest, never before the newest cycle)
task analytics:worker                     # hm-analytics worker [--once]: runs queued custom backtests from app.jobs read-only, 30 min lease; part of dev:pipeline
task analytics:jobs:enqueue -- --owner USER_ID --params '{"nav": 5e9}'   # hm-analytics jobs enqueue: whitelisted params only, one active job per owner; prints the job id
```

`analytics:watch` runs the cycle after the daily step when the latest session has none (a stage that raises is retried on the next tick, 3 attempts per session; a stage that returns 1 is final). `dev:pipeline` now also starts `analytics:worker`. The heavy `factors backtest` stays a manual monthly step, and after a library change.

Optional LLM layer (docs/10 §18), **off by default**: it runs only when `HM_LLM_ENABLED` is exactly `1`; anything else (unset, `0`, `true`) is off, and nothing imports the SDK. Apply migration 0017 (`mkt.llm_calls`: audit, cache, daily token budget ledger). Batch and internal only; the web Hỏi AI/Agents stay without LLM (D3). The model is `claude-sonnet-5-5` with server-side fallback; budgets per role per day are provisional. It never writes text for end users.

```bash
uv sync --package horsemoon-analytics --extra llm   # installs the optional `anthropic` SDK (not needed while off)
# infra/.env only, never committed: HM_LLM_ENABLED=1 and ANTHROPIC_API_KEY=...
uv run hm-analytics llm status            # works when off; on/off, model, key set or not (never the value); with a reachable ANALYTICS_DATABASE_URL also today's tokens used / budget per role and the 60-day regime coherence, else `db: unreachable (<ExceptionType>)` or `ledger: <ExceptionType>`
uv run hm-analytics llm propose|diagnose|suggest [--date D]   # miner / screener / trader; exit 1 when off or when the result status is not ok (a refused or invalid suggestion included)
uv run hm-analytics llm stability --what diagnose|propose --n N [--date D]   # exit 1 when no repeat was usable
uv run hm-analytics llm similarity --names A,B,...
```

When on, the cycle adds an `llm` stage after the trader (booked as `factors_llm`); it always returns 0, so a failure never fails the cycle.

Both jobs book `factors_screen` / `factors_backtest` in `mkt.ingestion_runs` and exit 1 on `failed` (docs/10 §16.8).

`hm-analytics` requires `ANALYTICS_DATABASE_URL`, books each run in `mkt.ingestion_runs` (`analytics_daily` / `analytics_backfill`) and exits 1 when any output table got zero rows (for example no `VNINDEX` bars yet). Implementation notes and data fallbacks: docs/10 §14.

`hm-ingest run eod_bars --symbols HPG,FPT` limits a run to some symbols. It requires `INGEST_DATABASE_URL`; `DATABASE_URL` is never used by ingest. Prices from VCI are adjusted and stored with `adj_factor=1`. Integration tests that need a database run when `HM_TEST_DATABASE_URL` is set.

Models are hand-written until `task gen` generates them from the JSON Schemas (datamodel-code-generator).

## ingest

| Job | Writes | Source | Cadence (ICT) | Incremental |
|---|---|---|---|---|
| `symbols` | `mkt.symbols` (tên, `short_name`, ICB L1–L3, `sector_code` = ICB L2, `is_vn30`), `mkt.sectors` (ICB L1–L3; L2 có `slug`/`short`) | VCI `getAll` + iq `search-bar`, `icb-codes`, `getByGroup?group=VN30` | CN 01:00 | full refresh; on a full-universe, non-dry run a stored `listed` name VCI no longer returns gets `status='delisted'`, `delisted_at` (never deleted; a returning name is set back to `listed`; the run fails if > 5% would be retired) |
| `eod_bars` | `mkt.ohlcv_daily` (cổ phiếu, đồng; 5 chỉ số ×100) | VCI `gap-chart` | T2–T6 02:00 | from last stored date − 3 sessions, but the full history is refetched for a symbol when its oldest overlapping close differs from VCI by > 0.5% or it has an adjusting `corporate_actions` event (cash/stock dividend, bonus, rights) with last stored session < `ex_date` ≤ today ICT (VCI re-adjusts the whole history; the 02:00 run loads the previous session, so the window is anchored on the stored date, which also covers Monday ex-dates and missed runs); `--full` = 2,600 sessions |
| `trading_calendar` | `mkt.trading_calendar` | past: VNINDEX sessions; future: DNSE `/market/working-dates` | CN 00:30 | full refresh |
| `flows_daily` | `mkt.flows_daily` (khối ngoại ròng KL/GT, đồng) | VCI iq `price-history` (pages of 1,000) | T2–T6 15:30, 18:00 | from last stored date |
| `company` | `mkt.company_profile`, `mkt.shareholders`, `symbols.shares_out/free_float/listed_at` | VCI iq `company/{sym}`, `shareholder` | CN 03:00 | full refresh |
| `financials` | `mkt.financial_statements` (BS/IS/CF, `published_at`), `mkt.ratios_quarterly` (TTM, decimals, `published_at`) | VCI iq `financial-statement`, `statistics-financial` | T2–T6 03:00 | symbols missing the expected latest quarter |
| `corporate_actions` | `mkt.corporate_actions` | VCI iq `events` | T2–T6 02:30 | window −60/+180 days; full history for a new symbol |
| `news_crawl` | `mkt.news` (+`news_symbols`) | RSS CafeF, Vietstock, VnEconomy | every 3 min | upsert by URL |
| `macro_scrape` | `mkt.macro_series`, `mkt.macro_meta` | Vietcombank, SBV, World Bank | 09:00 | from last stored day |

Every run writes one `mkt.ingestion_runs` row: `ok`, `partial` (a universe run where some symbols legitimately have nothing, listed in `error`) or `failed` (no input, zero rows, an exception for some symbol, or a symbol asked for by name returned nothing). `hm-ingest` exits 1 on `failed`. Groups: `hm-ingest run all` (backfill order) and `run daily`. `hm-ingest schedule` runs due jobs as tasks; jobs that share a source run one at a time and a job never overlaps itself.

Contract details: corporate action `type` ∈ `cash_dividend` (`cash` đồng/cp), `stock_dividend`, `bonus`, `rights`, `issue` (`ratio` = tỷ lệ, 0.1 = 10%), `agm`, `listing`. Shareholder `type` ∈ `state`, `foreign`, `insider`, `institution`, `other`; `pct` 0–100, `chg` = điểm % so với lần công bố trước mà ingest đã lưu. News: `body_text` chỉ là sapo (≤ 400 ký tự) + link, `sentiment` ∈ [−1, 1] và `impact` 1–3 theo luật từ khoá (`news_rules.py`), `category` theo nhóm của UI. `ratios_quarterly.eps` = lợi nhuận cổ đông mẹ 4 quý / số cổ phiếu; `eps_yoy`, `rev_yoy` = TTM so với TTM cùng kỳ (ngân hàng: doanh thu = tổng thu nhập hoạt động `isb38`).

VCI quirks covered by regression tests: banks carry a custom ICB level 1 `8301` (normalised to `8000`); index symbols differ (`HNXIndex`, `HNXUpcomIndex`); index `accumulatedValue` is in đồng in older rows and million đồng in recent ones; stock traded value that disagrees with close × volume is dropped to NULL (share by year: docs/10 §14 row 8b); statements send `0.0` for unreported items (dropped); `statistics-financial` quarter 5 is the annual row; `price-history` caps pages at 1,000; events need `fromDate/toDate`. RSS: CafeF two-digit years, Vietstock `http://` links, "TP.HCM" is not the ticker HCM.
