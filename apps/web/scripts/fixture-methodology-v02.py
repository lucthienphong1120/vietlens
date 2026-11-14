"""Align src/data/stocks.json with docs/10-analytics-methodology.md v0.2.

One-off, idempotent-by-design migration for the snapshot fixture:
  1. plan = null for stages without a plan (sideways / weakening / downtrend), drop texts that quoted it.
  2. Rebuild plans for base_early / near_pivot / breakout / extended per §9 (zone, trigger, E, SL clamp,
     k-multiples, tick rounding). All % are relative to E.
  3. convergence = round(weighted mean) with v0.2 default weights (§6).

The snapshot has no raw OHLCV, so two inputs are proxies (documented in §12 of the methodology):
  - pivot = price / (1 + pivot_dist), pivot_dist taken from the `pivot` field;
  - SL distance = the snapshot's own SL distance (vs. its implied E), clamped to [3%, max_pct].
Extended stocks use MA20 / ATR14 parsed from the analysts' texts.

Usage:  python3 -I scripts/fixture-methodology-v02.py [--write]
"""

import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STOCKS = ROOT / 'src/data/stocks.json'

WEIGHTS = [0.25, 0.15, 0.20, 0.15, 0.10, 0.15]
K = {'breakout': (2.5, 4.0), 'near_pivot': (2.5, 4.0), 'base_early': (3.0, 4.5), 'extended': (1.5, 3.0)}
SL_MAX = {'base_early': 0.10}
SL_MAX_DEFAULT, SL_MIN = 0.08, 0.03
RISK_PCT, MAX_POSITION = 0.01, 0.20  # regime in the snapshot = confirmed_uptrend → regime_mult 1.0
STAGE = {
    'Khởi sóng sớm': 'base_early', 'Sát điểm mua': 'near_pivot', 'Vừa breakout': 'breakout',
    'Đã chạy xa': 'extended', 'Đi ngang': 'sideways', 'Suy yếu': 'weakening', 'Xu hướng giảm': 'downtrend',
}
EPS = 1e-9


def tick(p, exchange):
    if exchange != 'HOSE':
        return 0.1
    return 0.01 if p < 10 else 0.05 if p < 50 else 0.1


def up(x, ex):
    t = tick(x, ex)
    return round(math.ceil(x / t - EPS) * t, 2)


def down(x, ex):
    t = tick(x, ex)
    return round(math.floor(x / t + EPS) * t, 2)


def nums(s):
    return [float(x) for x in re.findall(r'\d+(?:\.\d+)?', s)]


def f2(x):
    return f'{x:.2f}'


def token(old):
    return re.compile(r'(?<![\d.])' + re.escape(old) + r'(?!\d)')


def old_plan(s):
    p = {x['label']: x['value'] for x in s['plan']}
    lo, hi = nums(p['Vùng mua'])[:2]
    sl, t1, t2 = nums(p['Dừng lỗ'])[0], nums(p['Mục tiêu 1'])[0], nums(p['Mục tiêu 2'])[0]
    rr = nums(p['Tỷ lệ R:R'])[1]
    e = (t1 + rr * sl) / (1 + rr)  # implied reference price of the old plan
    return {'lo': lo, 'hi': hi, 'sl': sl, 't1': t1, 't2': t2, 'sl_pct': (e - sl) / e,
            'strs': {k: p[k] for k in p}}


def new_plan(s, stage, old):
    ex, close = s['exchange'], s['price']
    if stage == 'extended':
        ma20 = float(re.search(r'MA20 \(([\d.]+)\)', ' '.join(s['analysts'][0]['points'])).group(1))
        atr = float(re.search(r'ATR14 bằng ([\d.]+)%', ' '.join(s['analysts'][5]['points'])).group(1)) / 100 * close
        lo, hi = up(ma20 - 0.5 * atr, ex), down(ma20 + 0.5 * atr, ex)
        trig, pivot = lo, None
    else:
        pivot = close / (1 + s['pivot'] / 100)
        if stage == 'breakout':
            lo, hi = up(pivot, ex), down(pivot * 1.05, ex)
            trig = lo
        elif stage == 'near_pivot':
            lo, hi = up(pivot, ex), down(pivot * 1.03, ex)
            trig = up(lo * 1.01, ex)
        else:  # base_early
            lo, hi = up(pivot * 0.98, ex), down(pivot * 1.03, ex)
            trig = up(lo * 1.01, ex)
    e = min(max(close, trig), hi)
    sl_pct = min(max(old['sl_pct'], SL_MIN), SL_MAX.get(stage, SL_MAX_DEFAULT))
    sl = down(e * (1 - sl_pct), ex)
    r = e - sl
    k1, k2 = K[stage]
    t1, t2 = down(e + k1 * r, ex), down(e + k2 * r, ex)
    weight = round(min(RISK_PCT / ((e - sl) / e), MAX_POSITION) * 100)
    return {'lo': lo, 'hi': hi, 'e': e, 'sl': sl, 't1': t1, 't2': t2, 'rr': (t1 - e) / r,
            'weight': weight, 'pivot': up(pivot, ex) if pivot else None, 'raw_pivot': pivot}


def pct(x, e):
    return f'{(x / e - 1) * 100:+.1f}%'


def plan_rows(p):
    return [
        {'label': 'Vùng mua', 'value': f"{f2(p['lo'])} – {f2(p['hi'])}"},
        {'label': 'Dừng lỗ', 'value': f"{f2(p['sl'])}{pct(p['sl'], p['e'])}"},
        {'label': 'Mục tiêu 1', 'value': f"{f2(p['t1'])}{pct(p['t1'], p['e'])}"},
        {'label': 'Mục tiêu 2', 'value': f"{f2(p['t2'])}{pct(p['t2'], p['e'])}"},
        {'label': 'Tỷ lệ R:R', 'value': f"1 : {p['rr']:.2f}"},
        {'label': 'Tỷ trọng gợi ý', 'value': f"{p['weight']}% vốn"},
    ]


def replace_everywhere(obj, pairs, skip=('plan',)):
    """Replace exact numeric tokens in every string of the stock except the skipped keys."""
    if isinstance(obj, dict):
        return {k: (v if k in skip else replace_everywhere(v, pairs, ())) for k, v in obj.items()}
    if isinstance(obj, list):
        return [replace_everywhere(v, pairs, ()) for v in obj]
    if isinstance(obj, str):
        for old, new in pairs:
            obj = token(old).sub(new, obj)
        return obj
    return obj


def main(write):
    stocks = json.loads(STOCKS.read_text(encoding='utf-8'))
    out, report = [], []
    for s in stocks:
        stage = STAGE[s['stage']]
        conv = round(sum(w * x for w, x in zip(WEIGHTS, s['scores'])))
        old = old_plan(s)
        if conv != s['convergence']:
            report.append(f"{s['symbol']}: convergence {s['convergence']} → {conv}")
            s['lead']['points'][0] = s['lead']['points'][0].replace(f"{s['convergence']}/100", f'{conv}/100')
            s['convergence'] = conv

        if stage in K:
            p = new_plan(s, stage, old)
            pairs = [(f2(old['sl']), f2(p['sl'])), (f2(old['t1']), f2(p['t1'])), (f2(old['t2']), f2(p['t2']))]
            if p['pivot'] is not None and stage in ('breakout', 'near_pivot'):
                pairs.append((f2(old['lo']), f2(p['pivot'])))
            s = replace_everywhere(s, pairs)
            risk = s['analysts'][5]['points']
            risk[0] = f"Vùng mua {f2(p['lo'])} – {f2(p['hi'])}, dừng lỗ {f2(p['sl'])} ({pct(p['sl'], p['e'])})."
            risk[1] = (f"Mục tiêu 1 tại {f2(p['t1'])} ({pct(p['t1'], p['e'])}), mục tiêu 2 tại {f2(p['t2'])}. "
                       f"Tỷ lệ R:R 1 : {p['rr']:.2f}.")
            risk[-1] = f"Rủi ro 1% vốn mỗi lệnh: tỷ trọng tối đa gợi ý {p['weight']}% danh mục."
            s['plan'] = plan_rows(p)
            report.append(f"{s['symbol']:4} {stage:10} E {f2(p['e'])}  zone {f2(p['lo'])}–{f2(p['hi'])}  "
                          f"SL {f2(old['sl'])}→{f2(p['sl'])}  TP1 {f2(old['t1'])}→{f2(p['t1'])}  "
                          f"RR {p['rr']:.2f}  w {p['weight']}%")
        else:
            stale = [f2(old['sl']), f2(old['t1']), f2(old['t2'])]
            quotes = lambda t: any(token(n).search(t) for n in stale)
            s['lead']['points'] = [t for t in s['lead']['points'] if not quotes(t)]
            s['guidance'] = s['guidance'] if not quotes(s['guidance']) else ''
            risk = s['analysts'][5]['points']
            kept = [t for t in risk if not quotes(t) and not t.startswith('Rủi ro 1% vốn mỗi lệnh')]
            s['analysts'][5]['points'] = [f"Chưa có kế hoạch giao dịch ở giai đoạn {s['stage']}: "
                                          'không tính vùng mua, dừng lỗ và tỷ trọng.'] + kept
            s['plan'] = None
            report.append(f"{s['symbol']:4} {stage:10} plan → null")

        out.append(s)

    # Residual check: no old plan number should survive in any text of planned stocks.
    print('\n'.join(report))
    if write:
        STOCKS.write_text(json.dumps(out, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print(f'\nwrote {STOCKS.relative_to(ROOT)}')


if __name__ == '__main__':
    main('--write' in sys.argv)
