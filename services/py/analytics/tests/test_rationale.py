import json
from pathlib import Path

import pytest

from horsemoon_analytics.rationale import check_shape, fmt_bn, fmt_pct, fmt_price, guidance, lead_title
from horsemoon_common.enums import Stage, Verdict

SNAPSHOT = Path(__file__).resolve().parents[4] / "apps" / "web" / "src" / "data" / "stocks.json"


def test_formatters_match_snapshot_style():
    assert fmt_price(34_850) == "34.85"
    assert fmt_bn(742e9) == "742"
    assert fmt_bn(18_000e9) == "18,000"
    assert fmt_pct(0.0612, signed=True) == "+6.1%"
    assert fmt_pct(-0.075, signed=True) == "-7.5%"


def test_lead_titles_and_guidance_follow_snapshot():
    if not SNAPSHOT.exists():
        pytest.skip("no snapshot")
    rows = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    for r in rows:
        v = Verdict.from_label(r["verdict"])
        st = Stage.from_label(r["stage"])
        assert lead_title(v) == r["lead"]["title"], r["symbol"]
        assert guidance(st) == r["guidance"], r["symbol"]


def test_check_shape_accepts_snapshot_and_rejects_bad():
    if SNAPSHOT.exists():
        for r in json.loads(SNAPSHOT.read_text(encoding="utf-8")):
            r = dict(r)
            for a in r["analysts"]:
                a.setdefault("key", "tech")
            check_shape({k: r[k] for k in ("lead", "guidance", "analysts", "details")})
    with pytest.raises(ValueError):
        check_shape({"lead": {"title": "x", "points": []}, "guidance": "", "analysts": [], "details": []})
    with pytest.raises(ValueError):
        check_shape(
            {
                "lead": {"title": "x", "points": [], "conflict": ""},
                "guidance": "",
                "analysts": [{"key": "bogus"}],
                "details": [],
            }
        )
