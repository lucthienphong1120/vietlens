-- Dev seed (never run in production). Usage via `task db:seed`:
--   psql -v gw_pw=... -v ingest_pw=... -v web_pw=... -f db/seed/dev.sql
ALTER ROLE hm_gateway LOGIN PASSWORD :'gw_pw';
ALTER ROLE hm_ingest LOGIN PASSWORD :'ingest_pw';
ALTER ROLE hm_web LOGIN PASSWORD :'web_pw';
ALTER ROLE hm_analytics LOGIN PASSWORD :'analytics_pw';
ALTER ROLE hm_rt LOGIN PASSWORD :'rt_pw';
ALTER ROLE hm_alerter LOGIN PASSWORD :'alerter_pw';

-- Analytics is a stub, so HPG's plan is seeded. Prices are display strings around
-- the last close (21.20) and differ from the web snapshot fixture on purpose.
INSERT INTO mkt.scores_daily
    (symbol, d, tech, fund, flow, macro, news, risk, convergence, early_score, verdict, stage, plan, model_version)
VALUES
    ('HPG', '2026-11-06', 78, 70, 66, 60, 58, 72, 74, 76, 'early', 'base_early',
     '[{"label":"Vùng mua","value":"20.80 – 21.40"},
       {"label":"Dừng lỗ","value":"19.60-7.5%"},
       {"label":"Mục tiêu 1","value":"24.40+15.1%"},
       {"label":"Mục tiêu 2","value":"27.10+27.8%"},
       {"label":"Tỷ lệ R:R","value":"1 : 2.00"},
       {"label":"Tỷ trọng gợi ý","value":"10% vốn"}]'::jsonb,
     'seed-dev')
ON CONFLICT (symbol, d) DO UPDATE SET
    tech = EXCLUDED.tech, fund = EXCLUDED.fund, flow = EXCLUDED.flow, macro = EXCLUDED.macro,
    news = EXCLUDED.news, risk = EXCLUDED.risk, convergence = EXCLUDED.convergence,
    early_score = EXCLUDED.early_score, verdict = EXCLUDED.verdict, stage = EXCLUDED.stage,
    plan = EXCLUDED.plan, model_version = EXCLUDED.model_version;
