"""Seed factor library: Alpha158 re-expressed in our DSL, plus flow, ratio and control seeds.

The 158 Alpha158 names and their formulas come from Qlib's Alpha158 (https://github.com/microsoft/qlib,
MIT licence, (c) Microsoft Corporation); only the expressions are re-written in the factor DSL
(Ref->ref, Mean->ts_mean, IdxMax->ts_argmax, ...). The `1e-12` guards of the original are kept.
"""

from .factor_dsl import Node, parse

WINDOWS = (5, 10, 20, 30, 60)

_RANGE = "($high - $low + 1e-12)"
_TOP = "($high - greater($open, $close))"
_BOTTOM = "(less($open, $close) - $low)"
_UP = "greater($close - ref($close, 1), 0)"
_DOWN = "greater(ref($close, 1) - $close, 0)"
_MOVE = "abs($close - ref($close, 1))"
_VUP = "greater($volume - ref($volume, 1), 0)"
_VDOWN = "greater(ref($volume, 1) - $volume, 0)"
_VMOVE = "abs($volume - ref($volume, 1))"
_WMOVE = "abs($close / ref($close, 1) - 1) * $volume"

_SINGLE = {
    "KMID": "($close - $open) / $open",
    "KLEN": "($high - $low) / $open",
    "KMID2": f"($close - $open) / {_RANGE}",
    "KUP": f"{_TOP} / $open",
    "KUP2": f"{_TOP} / {_RANGE}",
    "KLOW": f"{_BOTTOM} / $open",
    "KLOW2": f"{_BOTTOM} / {_RANGE}",
    "KSFT": "(2 * $close - $high - $low) / $open",
    "KSFT2": f"(2 * $close - $high - $low) / {_RANGE}",
    "OPEN0": "$open / $close",
    "HIGH0": "$high / $close",
    "LOW0": "$low / $close",
    "VWAP0": "$vwap / $close",
}

_ROLLING = {  # {d} is the window
    "ROC": "ref($close, {d}) / $close",
    "MA": "ts_mean($close, {d}) / $close",
    "STD": "ts_std($close, {d}) / $close",
    "BETA": "ts_slope($close, {d}) / $close",
    "RSQR": "ts_rsquare($close, {d})",
    "RESI": "ts_resi($close, {d}) / $close",
    "MAX": "ts_max($high, {d}) / $close",
    "MIN": "ts_min($low, {d}) / $close",
    "QTLU": "ts_quantile($close, {d}, 0.8) / $close",
    "QTLD": "ts_quantile($close, {d}, 0.2) / $close",
    "RANK": "ts_rank($close, {d})",
    "RSV": "($close - ts_min($low, {d})) / (ts_max($high, {d}) - ts_min($low, {d}) + 1e-12)",
    "IMAX": "ts_argmax($high, {d}) / {d}",
    "IMIN": "ts_argmin($low, {d}) / {d}",
    "IMXD": "(ts_argmax($high, {d}) - ts_argmin($low, {d})) / {d}",
    "CORR": "ts_corr($close, log($volume + 1), {d})",
    "CORD": "ts_corr($close / ref($close, 1), log($volume / ref($volume, 1) + 1), {d})",
    "CNTP": "ts_mean($close > ref($close, 1), {d})",
    "CNTN": "ts_mean($close < ref($close, 1), {d})",
    "CNTD": "ts_mean($close > ref($close, 1), {d}) - ts_mean($close < ref($close, 1), {d})",
    "SUMP": f"ts_sum({_UP}, {{d}}) / (ts_sum({_MOVE}, {{d}}) + 1e-12)",
    "SUMN": f"ts_sum({_DOWN}, {{d}}) / (ts_sum({_MOVE}, {{d}}) + 1e-12)",
    "SUMD": f"(ts_sum({_UP}, {{d}}) - ts_sum({_DOWN}, {{d}})) / (ts_sum({_MOVE}, {{d}}) + 1e-12)",
    "VMA": "ts_mean($volume, {d}) / ($volume + 1e-12)",
    "VSTD": "ts_std($volume, {d}) / ($volume + 1e-12)",
    "WVMA": f"ts_std({_WMOVE}, {{d}}) / (ts_mean({_WMOVE}, {{d}}) + 1e-12)",
    "VSUMP": f"ts_sum({_VUP}, {{d}}) / (ts_sum({_VMOVE}, {{d}}) + 1e-12)",
    "VSUMN": f"ts_sum({_VDOWN}, {{d}}) / (ts_sum({_VMOVE}, {{d}}) + 1e-12)",
    "VSUMD": f"(ts_sum({_VUP}, {{d}}) - ts_sum({_VDOWN}, {{d}})) / (ts_sum({_VMOVE}, {{d}}) + 1e-12)",
}

_EXTRAS = {
    **{f"FNET{d}": f"ts_sum($fnet, {d}) / ts_sum($value, {d})" for d in (5, 20, 60)},
    "EP": "1 / $pe",
    "BP": "1 / $pb",
    "ROE": "$roe",
    "ROA": "$roa",
    "EPSG": "$eps_yoy",
    "REVG": "$rev_yoy",
    "LEV": "$debt_equity",
    "REV5": "-($close / ref($close, 5) - 1)",
    "MOM60": "$close / ref($close, 60) - 1",
}

SEEDS: dict[str, str] = {
    **_SINGLE,
    **{f"{name}{d}": text.format(d=d) for name, text in _ROLLING.items() for d in WINDOWS},
    **_EXTRAS,
}


def library() -> dict[str, Node]:
    return {name: parse(text) for name, text in SEEDS.items()}
