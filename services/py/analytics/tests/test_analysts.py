import pytest

from horsemoon_analytics import analysts as an
from horsemoon_common.enums import SectorPhase


def _tech(**kw):
    base = dict(
        close=34_850,
        ma50=32_380,
        ma200=28_890,
        ma200_slope20=0.02,
        rs_rating=81,
        rs_mom=73,
        base_valid=True,
        base_depth=0.053,
        tightness=0.05,
        pivot_dist=0.05,
        dryup=0.9,
        bo_vol_ratio=1.81,
        rsi14=83.6,
    )
    base.update(kw)
    return an.TechInputs(**base)


def test_tech_full_inputs():
    r = an.tech(_tech())
    # trend 25 + RS 25·max(ramp(81,50,95), .8·ramp(73,50,95)) + base 20 + pivot 15 + vol 15·ramp(1.81,1,2) − 5
    rs = 25 * max((81 - 50) / 45, 0.8 * (73 - 50) / 45)
    expected = 25 + rs + 20 + 15 + 15 * 0.81 - 5
    assert r.score == round(expected)
    assert {c.code for c in r.components} >= {"trend", "rs", "base", "pivot", "volume", "overbought"}


def test_tech_no_base_scores_zero_for_base_and_uses_dryup():
    r = an.tech(
        _tech(
            base_valid=False,
            base_depth=None,
            tightness=0.2,
            pivot_dist=None,
            bo_vol_ratio=None,
            dryup=0.6,
            rsi14=55,
        )
    )
    comp = {c.code: c for c in r.components}
    assert comp["base"].points == 0 and not comp["base"].missing
    assert comp["pivot"].points == 0
    assert comp["volume"].points == pytest.approx(15)


def test_missing_component_gets_half_and_flag():
    r = an.tech(_tech(rs_rating=None, rs_mom=None))
    comp = {c.code: c for c in r.components}
    assert comp["rs"].missing and comp["rs"].points == pytest.approx(12.5)
    assert "rs" in r.missing


def test_analyst_null_when_half_or_more_missing():
    r = an.flow(
        an.FlowInputs(
            foreign_net20=None, prop_net20=None, value20sum=1e12, udv50=1.2, share5=0.02, share20=0.02
        )
    )
    assert r.score is None  # foreign 30 + prop 20 = 50 of 100 missing


def test_flow_full():
    r = an.flow(
        an.FlowInputs(
            foreign_net20=5e10, prop_net20=-3e10, value20sum=1e12, udv50=1.5, share5=0.024, share20=0.02
        )
    )
    # foreign 30·ramp(5%,−5%,5%)=30; prop 20·ramp(−3%,−3%,3%)=0; udv 30; share 20·ramp(0.2,−.2,.2)=20
    assert r.score == 30 + 0 + 30 + 20


def test_fund_none_without_any_ratio():
    r = an.fund(an.FundInputs(kind="nonfin"))
    assert r.score is None


def test_fund_nonfin_partial_margin_missing():
    r = an.fund(
        an.FundInputs(
            kind="nonfin",
            eps_q_yoy=0.40,
            eps_ttm_yoy=0.30,
            roe=0.20,
            roe_sector_median=0.15,
            pe=10,
            pe_pct5y=20,
            pe_sector_median=12.5,
            debt_equity=0.5,
        )
    )
    # growth 30, ROE 20, margin missing 7.5, valuation 12.5 + 12.5, leverage 10
    assert r.score == round(30 + 20 + 7.5 + 25 + 10)
    assert "margin" in r.missing


def test_fund_loss_to_profit_gets_full_growth():
    r = an.fund(
        an.FundInputs(
            kind="nonfin",
            eps_q_yoy=None,
            eps_prev_loss=True,
            eps_curr_loss=False,
            eps_ttm_yoy=0.0,
            roe=0.1,
            roe_sector_median=0.1,
            pe=10,
            pe_pct5y=50,
            pe_sector_median=10,
            debt_equity=1.0,
        )
    )
    comp = {c.code: c for c in r.components}
    assert comp["growth_q"].points == 15


def test_fund_ttm_turnaround_and_double_loss():
    base = dict(kind="nonfin", roe=0.1, roe_sector_median=0.1, debt_equity=1.0)
    up = an.fund(an.FundInputs(**base, eps_ttm_yoy=None, ttm_prev_loss=True, ttm_curr_loss=False))
    assert up.comp("growth_ttm").points == 15
    down = an.fund(an.FundInputs(**base, eps_ttm_yoy=-0.5, ttm_prev_loss=True, ttm_curr_loss=True))
    assert down.comp("growth_ttm").points == 0


def test_fund_broker_uses_pb_and_bigger_roe():
    r = an.fund(
        an.FundInputs(
            kind="broker_insurer",
            eps_q_yoy=0.4,
            eps_ttm_yoy=0.3,
            roe=0.2,
            roe_sector_median=0.15,
            pb=1.0,
            pb_pct5y=20,
            pb_sector_median=1.25,
            debt_equity=0.5,
        )
    )
    comp = {c.code: c for c in r.components}
    assert comp["roe"].max == 35 and "margin" not in comp
    assert r.score == round(30 + 35 + 25 + 10)


def test_macro_phase_and_score():
    r = an.macro(an.MacroInputs(phase=SectorPhase.LEADING, sector_score=90))
    assert r.score == round(40 + 27 + 15)
    assert an.macro(an.MacroInputs(phase=None, sector_score=None)).score is None


def test_news_neutral_when_feed_has_no_items():
    r = an.news(
        an.NewsInputs(
            items=[],
            dividend_or_bonus_upcoming=False,
            dilution_upcoming=False,
            insider_net90=0.0,
            market_cap=1e12,
        )
    )
    assert r.score == 50


def test_news_feed_missing_is_null():
    r = an.news(
        an.NewsInputs(
            items=None,
            dividend_or_bonus_upcoming=None,
            dilution_upcoming=None,
            insider_net90=None,
            market_cap=None,
        )
    )
    assert r.score is None


def test_news_positive_items_push_score_up():
    r = an.news(
        an.NewsInputs(
            items=[(0.8, 3, 1.0), (0.6, 2, 3.0)],
            dividend_or_bonus_upcoming=False,
            dilution_upcoming=False,
            insider_net90=None,
            market_cap=None,
        )
    )
    assert r.score > 60 and "insider" in r.missing


def test_risk_components():
    r = an.risk(
        an.RiskInputs(
            sl_pct=0.05,
            atr14=300,
            close=30_000,
            beta=0.8,
            restricted=False,
            earnings_soon=False,
            dilution_upcoming=False,
            value20=60e9,
        )
    )
    assert r.score == 100
    worse = an.risk(
        an.RiskInputs(
            sl_pct=None,
            atr14=1_500,
            close=30_000,
            beta=None,
            restricted=True,
            earnings_soon=None,
            dilution_upcoming=None,
            value20=1e9,
        )
    )
    comp = {c.code: c for c in worse.components}
    assert comp["event_earnings"].points == 0 and comp["event_dilution"].points == 0  # restricted → 0
    assert comp["stop"].points == pytest.approx(30 * 0.02 / 0.07)  # no plan: 2·ATR/close = 10%
    assert comp["beta"].missing


def test_risk_unknown_earnings_is_half_missing():  # review F5
    r = an.risk(
        an.RiskInputs(
            sl_pct=0.05,
            atr14=300,
            close=30_000,
            beta=0.8,
            restricted=False,
            earnings_soon=None,
            dilution_upcoming=False,
            value20=60e9,
        )
    )
    earn, dil = r.comp("event_earnings"), r.comp("event_dilution")
    assert earn.points == pytest.approx(5) and earn.missing and earn.max == 10
    assert dil.points == 10 and not dil.missing
