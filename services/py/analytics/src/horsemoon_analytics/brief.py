"""Rule-based market texts: market_regime.rationale and market_brief.lines (no LLM, docs/02 §7).

market_regime.rationale shape (same as the UI's `regime` block in apps/web/src/data/market.json):
{"since": "YYYY-MM-DD", "sessions": int, "distributionDays": int, "distributionWindow": 25,
 "distributionThreshold": 4, "reasons": [{"k": str, "v": str, "text": str}] × 3}
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date

from horsemoon_common.enums import Regime, SectorPhase

from .rationale import fmt_bn
from .regime import DD_PRESSURE, DD_WINDOW


def _vn_num(x: float) -> str:
    return f"{x:,.2f}"


def regime_rationale(
    *,
    since: date,
    sessions: int,
    dd: int,
    breadth: float | None,
    breadth_prev: float | None,
    foreign_days: list[float] | None,
) -> dict:
    reasons = []
    if breadth is None:
        reasons.append(
            {"k": "Độ rộng", "v": "—", "text": "chưa đủ dữ liệu để tính tỷ lệ cổ phiếu trên MA50."}
        )
    else:
        trend = ""
        if breadth_prev is not None:
            word = "tăng" if breadth >= breadth_prev else "giảm"
            trend = f", {word} từ {breadth_prev * 100:.0f}% hai tuần trước"
        reasons.append(
            {"k": "Độ rộng", "v": f"{breadth * 100:.0f}%", "text": f"cổ phiếu nằm trên MA50{trend}."}
        )
    level = "dưới" if dd < DD_PRESSURE else "đã chạm"
    reasons.append(
        {
            "k": "Ngày phân phối",
            "v": f"{dd} / {DD_WINDOW}",
            "text": f"phiên phân phối trong {DD_WINDOW} phiên, {level} ngưỡng cảnh báo {DD_PRESSURE}.",
        }
    )
    if foreign_days:
        buys = sum(1 for x in foreign_days if x > 0)
        total = sum(foreign_days)
        reasons.append(
            {
                "k": "Khối ngoại",
                "v": f"{buys} / {len(foreign_days)}",
                "text": f"phiên mua ròng gần nhất, tổng {'+' if total >= 0 else '-'}{fmt_bn(abs(total))} tỷ.",
            }
        )
    else:
        reasons.append({"k": "Khối ngoại", "v": "—", "text": "chưa có dữ liệu giao dịch khối ngoại."})
    return {
        "since": since.isoformat(),
        "sessions": sessions,
        "distributionDays": dd,
        "distributionWindow": DD_WINDOW,
        "distributionThreshold": DD_PRESSURE,
        "reasons": reasons,
    }


@dataclass
class SectorLine:
    name: str
    phase: SectorPhase
    score: int
    delta: int | None
    foreign_net: float | None


def brief_lines(
    *,
    index_close: float | None,
    index_change: float | None,
    regime: Regime | None,
    exposure: int | None,
    adv: int,
    dec: int,
    above_ma50: float,
    sectors: list[SectorLine],
    breakouts: list[str],
    new_early: list[str],
) -> list[str]:
    """3–5 lines: index + regime, breadth, leading/improving sectors, signals, sector risk."""
    lines: list[str] = []
    if index_close is not None and index_change is not None:
        s = f"VN-Index đóng cửa tại {_vn_num(index_close)} ({index_change * 100:+.2f}%)"
        if regime is not None:
            s += f"; thị trường ở trạng thái {regime.label}, tỷ trọng cổ phiếu khuyến nghị {exposure}%"
        lines.append(s + ".")
    lines.append(f"Độ rộng: {adv} mã tăng, {dec} mã giảm; {above_ma50:.0f}% cổ phiếu nằm trên MA50.")
    lead = [s for s in sectors if s.phase is SectorPhase.LEADING]
    lead.sort(key=lambda s: -s.score)
    if lead:
        parts = ", ".join(
            f"{s.name} ({s.score} điểm{f', {s.delta:+d}' if s.delta else ''})" for s in lead[:3]
        )
        lines.append(f"Ngành dẫn sóng: {parts}.")
    imp = sorted((s for s in sectors if s.phase is SectorPhase.IMPROVING), key=lambda s: -s.score)
    if imp:
        lines.append("Ngành ở pha Khởi sóng: " + ", ".join(s.name for s in imp[:3]) + ", nên theo dõi sát.")
    if breakouts or new_early:
        parts = []
        if breakouts:
            parts.append(f"{len(breakouts)} mã vừa vượt nền ({', '.join(breakouts[:5])})")
        if new_early:
            parts.append(f"{len(new_early)} mã chuyển sang Mua sớm ({', '.join(new_early[:5])})")
        lines.append("Tín hiệu: " + "; ".join(parts) + ".")
    else:
        lines.append("Tín hiệu: chưa có mã nào vượt nền hay chuyển sang Mua sớm trong phiên.")
    weak = [
        s
        for s in sectors
        if s.phase is SectorPhase.LAGGING and s.foreign_net is not None and s.foreign_net < 0
    ]
    if weak:
        w = min(weak, key=lambda s: s.foreign_net)
        lines.append(
            f"Rủi ro cần để ý: {w.name} vẫn Ngoài sóng và bị khối ngoại bán ròng "
            f"{fmt_bn(abs(w.foreign_net))} tỷ trong 5 phiên."
        )
    return lines
