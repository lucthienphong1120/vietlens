"""Every new number of the portfolio backtest in one frozen dataclass (plan A2).

Modules take `p: Params = PARAMS`; tests shrink numbers with `dataclasses.replace`.
Tags: PROVISIONAL (our choice, not calibrated), FROM docs/10 §11 (the paper), BACKTEST (shared constant).
"""

from dataclasses import dataclass

from .backtest import SLIPPAGE_PER_SIDE, TRADING_DAYS


@dataclass(frozen=True)
class Params:
    # --- market information (pf_market) ---
    trend_sessions: int = 60  # FROM docs/10 §11: trend look-back (eq. 22)
    trend_sigma_ann: float = 0.2  # FROM docs/10 §11: annual sigma in the trend logistic
    vol_sessions: int = 20  # PROVISIONAL: volatility window
    vol_min_obs: int = 15  # PROVISIONAL: finite returns needed in the window
    corr_sessions: int = 20  # PROVISIONAL: correlation window
    corr_min_names: int = 30  # PROVISIONAL: names needed for a correlation reading

    # --- selection (factor_select) ---
    min_eval_days: int = 60  # equals factors_runner.MIN_EVAL_DAYS
    max_factors: int = 10  # PROVISIONAL: cap on selected factors
    dedup_corr: float = 0.7  # PROVISIONAL: mean |corr| above which a factor is a duplicate
    dedup_every: int = 20  # PROVISIONAL: sample every Nth session for de-dup ranks

    # --- suitability and weights (factor_ensemble) ---
    suitability_sessions: int = 250  # PROVISIONAL: suitability window W
    paper_suitability_sessions: int = 10  # FROM docs/10 §11: paper's short window
    suit_min_frac: float = 0.5  # PROVISIONAL: share of finite RankIC needed in the window
    suit_theta: float = 0.01  # PROVISIONAL: minimum |suitability| for a non-zero weight
    min_score_weight: float = 0.5  # PROVISIONAL: covered weight needed to score a name

    # --- simulator (pf_sim) ---
    nav0: float = 10e9  # PROVISIONAL: starting NAV (VND)
    lot: int = 100  # HOSE board lot
    sell_lock: int = 2  # T+2 settlement: sessions before a bought share can be sold
    buy_fee: float = 0.0015  # BACKTEST: buy broker fee; with sell_fee + sell_tax sums to ROUND_TRIP_FEES
    sell_fee: float = 0.0015  # BACKTEST: sell broker fee
    sell_tax: float = 0.001  # BACKTEST: sell tax
    slippage: float = SLIPPAGE_PER_SIDE  # BACKTEST: slippage per side
    max_adv: float = 0.05  # PROVISIONAL: max share of average daily value per name
    adv_sessions: int = 20  # PROVISIONAL: ADV window
    adv_min_obs: int = 10  # PROVISIONAL: finite values needed for ADV
    limit_tol: float = 0.001  # PROVISIONAL: tolerance when flagging ceiling/floor closes
    max_gross: float = 1.0  # PROVISIONAL: gross exposure cap (fraction of NAV)
    broad_max_weight: float = 0.05  # PROVISIONAL: per-name cap of broad books; equals 1/K at K = 20
    tilt_lambda: float = 1.0  # PROVISIONAL: tilt strength; best weighs 3x the worst, < 2 keeps weights > 0

    # --- metrics ---
    trading_days: int = TRADING_DAYS  # BACKTEST: sessions per year
    min_annual_sessions: int = 60  # PROVISIONAL: fewer sessions than this are not annualised
    rf: float = 0.0  # PROVISIONAL: risk-free rate for Sharpe

    # --- walk-forward (pf_walkforward) ---
    train_sessions: int = 756  # PROVISIONAL: train window (~3y)
    test_sessions: int = 252  # PROVISIONAL: test window (~1y)
    step_sessions: int = 252  # PROVISIONAL: fold step
    holdout_sessions: int = 504  # PROVISIONAL: final hold-out (~2y)
    min_test_sessions: int = 120  # PROVISIONAL: shortest usable test fold
    grid_top_k: tuple[int, ...] = (20, 30)  # PROVISIONAL: names held; K = 10 had the highest turnover
    grid_buffer: tuple[float, ...] = (1.0, 2.0)  # PROVISIONAL: rank buffers tried on topk (1 = none)
    grid_exclude_q: tuple[float, ...] = (0.2, 0.4)  # PROVISIONAL: bottom fractions dropped by exclude_bottom
    grid_tilt_f: tuple[float, ...] = (0.3, 0.5)  # PROVISIONAL: top fractions held by tilt
    # (h, R) pairs with R in {h, 2h}
    grid_schedule: tuple[tuple[int, int], ...] = ((10, 10), (10, 20), (20, 20), (20, 40))
    ew_rebalance: int = 20  # PROVISIONAL: rebalance period of the equal-weight benchmark
    min_train_ir: float = 0.0  # PROVISIONAL: a config needs a train IR above this to be chosen
    grid_horizons: tuple[int, ...] = (5, 10, 20)  # equals factor_eval.HORIZONS (the screen's horizons)
    screen_top: int = 20  # PROVISIONAL: top-ranked names (not factors) the screen report lists per horizon


PARAMS = Params()
