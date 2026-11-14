import json
from pathlib import Path

from horsemoon_analytics.sectors_rrg import classify_phase, classify_series, sector_score
from horsemoon_common.enums import SectorPhase

SNAPSHOT = Path(__file__).resolve().parents[4] / "apps" / "web" / "src" / "data" / "sectors.json"


def test_quadrants():
    assert classify_phase(98.5, 105.7) is SectorPhase.IMPROVING
    assert classify_phase(108.0, 106.4) is SectorPhase.LEADING
    assert classify_phase(106.3, 96.5) is SectorPhase.WEAKENING
    assert classify_phase(94.5, 96.0) is SectorPhase.LAGGING


def test_boundary_is_inclusive_at_100():
    assert classify_phase(100.0, 100.0) is SectorPhase.LEADING
    assert classify_phase(99.99, 100.0) is SectorPhase.IMPROVING


def test_hysteresis_keeps_previous_side_inside_band():
    # Leading sector dips just under 100 on RS-Mom: still leading until < 99.5.
    assert classify_phase(103.0, 99.7, previous=SectorPhase.LEADING) is SectorPhase.LEADING
    assert classify_phase(103.0, 99.4, previous=SectorPhase.LEADING) is SectorPhase.WEAKENING
    # Lagging sector needs ≥ 100.5 on RS-Mom to become improving.
    assert classify_phase(97.0, 100.3, previous=SectorPhase.LAGGING) is SectorPhase.LAGGING
    assert classify_phase(97.0, 100.5, previous=SectorPhase.LAGGING) is SectorPhase.IMPROVING


def test_series_rotation():
    tail = [(97, 96), (97.5, 100.2), (98, 101), (100.3, 102), (101, 101.5), (101.5, 99.8), (101, 99.2)]
    phases = classify_series(tail)
    assert [p.value for p in phases] == [
        "lagging", "lagging", "improving", "improving", "leading", "leading", "weakening",
    ]  # fmt: skip


def test_labels_match_doc_10():
    assert [p.label for p in SectorPhase] == ["Khởi sóng", "Sóng mạnh", "Cuối sóng", "Ngoài sóng"]


def test_snapshot_phases_agree():
    if not SNAPSHOT.exists():
        return
    for s in json.loads(SNAPSHOT.read_text(encoding="utf-8")):
        got = classify_phase(s["relativeStrength"], s["momentum"])
        assert got.label == s["phase"], s["name"]


def test_sector_score_bounds():
    assert sector_score(110, 106, 1.0, 1.2) == 100
    assert sector_score(90, 94, 0.0, 0.8) == 0


# --- §10 computation (T5) -------------------------------------------------------------------------
import numpy as np  # noqa: E402

from horsemoon_analytics.sectors_rrg import cap_weights, rs_ratio_and_momentum, sector_index, week_ends  # noqa: E402


def test_cap_weights_caps_at_15pct_and_sums_to_one():
    w = cap_weights(np.array([50.0, 30, 5, 5, 2, 2, 2, 2, 1, 1]))
    assert abs(w.sum() - 1) < 1e-9
    assert w.max() <= 0.15 + 1e-9
    assert np.allclose(cap_weights(np.array([5.0, 1, 1, 1, 1])), 0.2)  # cap infeasible → equal weights


def test_sector_index_chains_weighted_returns():
    closes = np.array([[100.0, 110, 121], [100.0, 100, 100]])
    idx = sector_index(closes, np.array([1.0, 1.0]))
    assert np.allclose(idx, [100, 105, 110.25])


def test_week_ends_picks_last_session_of_each_week():
    d = np.array(
        ["2026-10-26", "2026-10-28", "2026-10-30", "2026-11-02", "2026-11-04"], dtype="datetime64[D]"
    )
    assert week_ends(d).tolist() == [2, 4]


def test_rrg_flat_relative_strength_centres_on_100():
    n = 120
    bench = np.linspace(100, 200, n)
    ratio, mom = rs_ratio_and_momentum(list(bench * 1.5), list(bench))
    assert abs(ratio[-1] - 100) < 1e-6 and abs(mom[-1] - 100) < 1e-6
    assert np.isnan(ratio[0])


def test_rrg_outperformer_turn_is_leading():
    # Noisy relative strength for 150 weeks, then 5 weeks of +2%/week outperformance.
    for seed in range(4):
        rng = np.random.default_rng(seed)
        rel = np.exp(np.cumsum(np.concatenate([rng.normal(0, 0.01, 150), rng.normal(0.02, 0.005, 5)])))
        ratio, mom = rs_ratio_and_momentum(list(100 * rel), [100.0] * 155)
        assert ratio[-1] > 100 and mom[-1] > 100
        assert classify_phase(ratio[-1], mom[-1]) is SectorPhase.LEADING


def test_cap_weights_with_zero_free_weights_has_no_nan():  # live run: most members without traded value
    w = cap_weights(np.array([10.0] + [0.0] * 9))
    assert not np.isnan(w).any()
    assert abs(w.sum() - 1) < 1e-9 and w.max() <= 0.15 + 1e-9
