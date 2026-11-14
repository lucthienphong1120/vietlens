"""Schedule constants from docs/04-data-sources.md §2 (Vietnam time, cron syntax).

Crons are evaluated in TZ. `trading_days_only` jobs also consult trading_calendar.
"""

from __future__ import annotations

from dataclasses import dataclass

TZ = "Asia/Ho_Chi_Minh"


@dataclass(frozen=True, slots=True)
class Schedule:
    cron: str
    trading_days_only: bool = True
    previous_session: bool = False  # loads the previous session: gate on yesterday being a trading day
    window_end: str | None = None  # HH:MM; job must finish (or checkpoint) by then
    note: str = ""


# 02:00–04:30: incremental EOD bars (max(d) − 3 days), corporate actions, price adjustment.
EOD = Schedule(
    "0 2 * * 2-6",
    window_end="04:30",
    previous_session=True,
    note="SSI V3 / KBS / VCI; spread 1,600 symbols across the window",
)
# 16:40 on session days: the session that just closed, so the dashboard is current the same evening
# (after the 16:05 hourly run, before flows at 18:00; the 02:00 run then only fills gaps).
EOD_CLOSE = Schedule("40 16 * * 1-5", note="VCI; same incremental load as EOD")
# Hourly 10:05-14:05, then 16:05 on session days: closes of the 09:00-14:00 hourly bars (chart 1H / 4H).
# A universe run takes ~27 min at 1 req/s on the shared vci lock, so there is no 15:05 slot (it would
# delay flows_daily at 15:30); 16:05 picks up the closed 14:00 bar. Run `--full` backfills outside
# 09:00-16:30: a manual run does not take the scheduler lock and would double the VCI request rate.
INTRADAY_1H = Schedule("5 10-14,16 * * 1-5", note="VCI gap-chart ONE_HOUR; ~27 min per universe run")
# Sunday 01:00: refresh the listed-stock universe.
SYMBOLS = Schedule("0 1 * * 0", trading_days_only=False, note="VCI symbols/getAll")
# 03:00: financials, only for symbols with new statements; more often in reporting season.
FINANCIALS = Schedule("0 3 * * 1-5", note="KBS / VCI clean-room adapters")
FINANCIALS_SEASON = ((1, 20), (4, 20), (7, 20), (10, 20))  # (month, day) ± a few days
# Every 2–5 minutes, 24/7: RSS → dedupe (URL + simhash) → tag symbols → sentiment.
NEWS = Schedule("*/3 * * * *", trading_days_only=False, note="CafeF / Vietstock / CBTT")
# 09:00 daily: SBV / GSO; GSO follows its early-month release calendar.
MACRO = Schedule("0 9 * * *", trading_days_only=False, note="SBV / GSO")

# 02:30: corporate actions (window around today) in the EOD window.
CORPORATE_ACTIONS = Schedule("30 2 * * 2-6", window_end="04:30", previous_session=True, note="VCI events")
# 15:30 foreign flows; proprietary data is published late, so run again at 18:00 (docs/04 §2).
FLOWS = Schedule("30 15,18 * * 1-5", note="VCI price-history")
# Sunday 03:00: company profile, shares outstanding, free float, shareholders.
COMPANY = Schedule("0 3 * * 0", trading_days_only=False, note="VCI company / shareholder")
# Sunday 00:30: trading calendar (DNSE working dates + VNINDEX sessions).
CALENDAR = Schedule("30 0 * * 0", trading_days_only=False, note="DNSE working-dates")

# Politeness limits (docs/04-data-sources.md §1.1, §3).
VCI_KBS_MAX_RPS = 1.0
BULKHEAD = 8  # concurrent requests per source
INCREMENTAL_LOOKBACK_DAYS = 3
ETL_SLA = "06:00"
