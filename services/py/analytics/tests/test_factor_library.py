"""Seed factor library: Alpha158 (Qlib, MIT) in our DSL plus flow and ratio seeds (docs/10 §15)."""

import numpy as np
import pytest

from horsemoon_analytics import factor_library, factor_ops, panel
from horsemoon_analytics.factor_dsl import Call, Field, canonical, parse

# fmt: off
FAMILIES = [
    "ROC", "MA", "STD", "BETA", "RSQR", "RESI", "MAX", "MIN", "QTLU", "QTLD", "RANK", "RSV", "IMAX", "IMIN",
    "IMXD", "CORR", "CORD", "CNTP", "CNTN", "CNTD", "SUMP", "SUMN", "SUMD", "VMA", "VSTD", "WVMA", "VSUMP",
    "VSUMN", "VSUMD",
]
# fmt: on
KBAR = ["KMID", "KLEN", "KMID2", "KUP", "KUP2", "KLOW", "KLOW2", "KSFT", "KSFT2"]
PRICE = ["OPEN0", "HIGH0", "LOW0", "VWAP0"]
EXTRAS = ["FNET5", "FNET20", "FNET60", "EP", "BP", "ROE", "ROA", "EPSG", "REVG", "LEV", "REV5", "MOM60"]
ALPHA158 = KBAR + PRICE + [f"{f}{d}" for f in FAMILIES for d in (5, 10, 20, 30, 60)]

S, T, CUT = 40, 160, 110  # symbols, sessions, "today" for the no-future test


# --- helpers ------------------------------------------------------------------------------------
def _walk(rng, shape, start, vol):
    return start * np.cumprod(1 + rng.normal(0, vol, shape), axis=1)


def _panel(seed=3, t=T):
    """Plausible raw fields for S names over t sessions; every field of panel.FIELDS is filled."""
    rng = np.random.default_rng(seed)
    close = _walk(rng, (S, t), 20_000.0, 0.015)
    open_ = close * (1 + rng.normal(0, 0.004, (S, t)))
    high = np.maximum(open_, close) * (1 + np.abs(rng.normal(0, 0.004, (S, t))))
    low = np.minimum(open_, close) * (1 - np.abs(rng.normal(0, 0.004, (S, t))))
    volume = rng.uniform(5e5, 3e6, (S, t))
    fields = {
        "open": open_,
        "high": high,
        "low": low,
        "close": close,
        "volume": volume,
        "value": close * volume,
        "vwap": (high + low + close) / 3,
        "fnet": rng.normal(0, 2e9, (S, t)),
        "pe": rng.uniform(8, 20, (S, t)),
        "pb": rng.uniform(1, 3, (S, t)),
        "roe": rng.uniform(0.05, 0.25, (S, t)),
        "roa": rng.uniform(0.01, 0.1, (S, t)),
        "eps_yoy": rng.normal(0.1, 0.2, (S, t)),
        "rev_yoy": rng.normal(0.1, 0.1, (S, t)),
        "debt_equity": rng.uniform(0.2, 2.5, (S, t)),
    }
    assert set(fields) == set(panel.FIELDS)
    dates = np.busday_offset("2024-01-01", np.arange(t)).astype("datetime64[D]")
    return panel.Panel(
        symbols=tuple(f"S{i:02d}" for i in range(S)),
        dates=dates,
        fields=fields,
        universe=rng.random((S, t)) < 0.9,
        bench=np.full(t, np.nan),
    )


def _cut(p, t):
    """The same panel with every date after index t dropped."""
    return panel.Panel(
        symbols=p.symbols,
        dates=p.dates[: t + 1],
        fields={k: v[:, : t + 1] for k, v in p.fields.items()},
        universe=p.universe[:, : t + 1],
        bench=p.bench[: t + 1],
    )


def _fields_used(node):
    if isinstance(node, Field):
        return {node.name}
    if isinstance(node, Call):
        return set().union(set(), *(_fields_used(a) for a in node.args))
    return set()


def _same(a, b):
    return canonical(a) == canonical(b)


# --- shape of the library -----------------------------------------------------------------------
def test_windows_are_the_alpha158_windows():
    assert factor_library.WINDOWS == (5, 10, 20, 30, 60)


def test_every_seed_parses():
    lib = factor_library.library()
    assert set(lib) == set(factor_library.SEEDS)
    for name, expr in factor_library.SEEDS.items():
        assert isinstance(expr, str) and expr.strip(), name
        assert parse(expr) == lib[name], name  # library() is just parse over SEEDS


def test_158_alpha158_names_plus_flow_and_ratio_seeds_names_unique():
    names = list(factor_library.SEEDS)
    assert len(names) == len(set(names))
    assert len(ALPHA158) == 158 and len(set(ALPHA158)) == 158
    missing = [n for n in ALPHA158 if n not in factor_library.SEEDS]
    assert missing == []
    assert [n for n in EXTRAS if n not in factor_library.SEEDS] == []
    assert len(factor_library.SEEDS) == 158 + len(EXTRAS) == 170


def test_no_two_seeds_share_a_canonical_form():
    seen: dict[str, str] = {}
    for name, node in factor_library.library().items():
        c = canonical(node)
        assert c not in seen, f"{name} duplicates {seen.get(c)}"
        seen[c] = name


def test_seeds_read_only_raw_panel_fields():
    for name, node in factor_library.library().items():
        assert _fields_used(node) <= set(panel.FIELDS), name


def test_library_returns_a_fresh_dict():
    a = factor_library.library()
    a.pop("KMID")
    assert "KMID" in factor_library.library()


# --- the seeds are what the docs say they are ---------------------------------------------------
def test_named_ratio_flow_and_control_seeds():
    lib = factor_library.library()
    expected = {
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
    for d in (5, 20, 60):
        expected[f"FNET{d}"] = f"ts_sum($fnet, {d}) / ts_sum($value, {d})"
    for name, text in expected.items():
        assert _same(lib[name], parse(text)), name


def test_rolling_families_are_expanded_for_every_window():
    lib = factor_library.library()
    for d in factor_library.WINDOWS:
        assert _same(lib[f"ROC{d}"], parse(f"ref($close, {d}) / $close"))
        assert _same(lib[f"BETA{d}"], parse(f"ts_slope($close, {d}) / $close"))


def test_seeds_evaluate_to_their_textbook_values():
    p = _panel()
    lib = factor_library.library()
    o, h, lo, c = (p.field(k) for k in ("open", "high", "low", "close"))

    def ev(name):
        return factor_ops.evaluate(lib[name], p)

    np.testing.assert_allclose(ev("KMID"), (c - o) / o, rtol=1e-9)
    np.testing.assert_allclose(ev("KLEN"), (h - lo) / o, rtol=1e-9)
    np.testing.assert_allclose(ev("OPEN0"), o / c, rtol=1e-9)
    np.testing.assert_allclose(ev("VWAP0"), p.field("vwap") / c, rtol=1e-9)
    mom = ev("MOM60")
    np.testing.assert_allclose(mom[:, 60:], c[:, 60:] / c[:, :-60] - 1, rtol=1e-9)
    assert np.isnan(mom[:, :60]).all()  # strict warm-up
    rev = ev("REV5")
    np.testing.assert_allclose(rev[:, 5:], -(c[:, 5:] / c[:, :-5] - 1), rtol=1e-9)


# --- the point: no seed can see the future ------------------------------------------------------
def test_every_seed_at_t_is_unchanged_when_inputs_after_t_are_dropped():
    full = _panel()
    short = _cut(full, CUT)
    assert short.dates.shape == (CUT + 1,)
    for name, node in factor_library.library().items():
        a = factor_ops.evaluate(node, full)[:, : CUT + 1]
        b = factor_ops.evaluate(node, short)
        assert b.shape == (S, CUT + 1), name
        np.testing.assert_array_equal(a, b, err_msg=name, strict=True)
        assert np.isfinite(b).any(), f"{name} is NaN everywhere: the check would prove nothing"


def test_every_seed_at_t_is_unchanged_when_inputs_after_t_are_rewritten():
    full = _panel()
    rng = np.random.default_rng(99)
    fields = {k: v.copy() for k, v in full.fields.items()}
    for v in fields.values():
        v[:, CUT + 1 :] = rng.uniform(1, 5, v[:, CUT + 1 :].shape) * np.nanmean(v)
    scrambled = panel.Panel(
        symbols=full.symbols,
        dates=full.dates,
        fields=fields,
        universe=full.universe,
        bench=full.bench,
    )
    changed = 0
    for name, node in factor_library.library().items():
        a = factor_ops.evaluate(node, full)
        b = factor_ops.evaluate(node, scrambled)
        np.testing.assert_array_equal(a[:, : CUT + 1], b[:, : CUT + 1], err_msg=name, strict=True)
        changed += not np.array_equal(a[:, CUT + 1 :], b[:, CUT + 1 :], equal_nan=True)
    assert changed > 100  # the rewrite is visible after t, so the equality above is not vacuous


@pytest.mark.parametrize("name", ["KMID", "ROC5", "MOM60", "FNET20", "CORR20", "IMAX60"])
def test_a_seed_value_depends_on_the_past_only_when_one_old_bar_changes(name):
    """Changing the close at index k can only move values at index >= k (never earlier)."""
    full = _panel()
    fields = {k: v.copy() for k, v in full.fields.items()}
    k = 70
    for key in ("open", "high", "low", "close", "vwap"):
        fields[key][:, k] *= 1.5
    edited = panel.Panel(full.symbols, full.dates, fields, full.universe, full.bench)
    node = factor_library.library()[name]
    a = factor_ops.evaluate(node, full)
    b = factor_ops.evaluate(node, edited)
    np.testing.assert_array_equal(a[:, :k], b[:, :k], strict=True)
