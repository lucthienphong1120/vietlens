# VCI fixtures

Raw payloads recorded from the unofficial VCI endpoints (internal dev use only, 2026-11-08), each
with an `*.expected.json` written by hand from the translate rules (ADR 0004). Tests in
`services/py/ingest/tests/test_vci_translate.py` read them offline.

Rules behind the expected files:
- `t` is epoch seconds at 00:00 UTC, which equals the ICT trading date.
- Prices are back-adjusted VND, rounded to integer đồng. `adj_factor = 1.0`, `source = "vci"`.
- `value` = `accumulatedValue` (million VND) x 1,000,000 rounded, or `null` when VCI sends null.
- Symbols: board HSX maps to HOSE; DELISTED rows and non-STOCK types are dropped. `name` = `organShortName`,
  `icb_l2` = `icbCode2`.

## Recording

One symbol per call, 1 request per second, always `--compressed`, with browser headers.

```sh
UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
bars() { # symbol to-epoch countBack
  curl -sS --compressed -X POST https://trading.vietcap.com.vn/api/chart/OHLCChart/gap-chart \
    -H 'Content-Type: application/json' -H "User-Agent: $UA" \
    -H 'Referer: https://trading.vietcap.com.vn/' -H 'Origin: https://trading.vietcap.com.vn' \
    -d "{\"timeFrame\":\"ONE_DAY\",\"symbols\":[\"$1\"],\"to\":$2,\"countBack\":$3}"
}
bars HPG 1794009600 20 > bars_daily/HPG.json        # to = 2026-11-07
bars FPT 1794009600 20 > bars_daily/FPT.json
bars SSI 1794009600 20 > bars_daily/SSI.json
bars HPG 1214784000 5  > bars_daily/HPG-2008.json   # 2008-06-30: fractional prices, null accumulatedValue
# hourly bars (ONE_HOUR): `t` is the real bar-open epoch (09:00 ICT = 02:00 UTC), not midnight; 30 bars
# recorded 2026-11-09 as bars_1h/HPG.json (same call with "timeFrame":"ONE_HOUR", to = now, countBack 30)
curl -sS --compressed https://trading.vietcap.com.vn/api/price/symbols/getAll \
  -H "User-Agent: $UA" -H 'Referer: https://trading.vietcap.com.vn/' -H 'Origin: https://trading.vietcap.com.vn'
```

`symbols/getAll.sample.json` is that response cut to 8 rows: HPG, FPT, SSI (HSX), SHS (HNX), ACV (UPCOM),
XDC (STOCK, DELISTED), CVRE2614 (CW, HSX), FUEVN50G (ETF, HSX).
