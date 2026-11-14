"""VCI DTOs -> canonical rows: ICT date, integer VND (half-up), value million -> dong.

Clean-room: mappings below come from observing VCI responses (docs/08 §3), not from vnstock.
"""

from __future__ import annotations

import re
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal
from html import unescape

from horsemoon_common.enums import Exchange
from horsemoon_common.models import OhlcvBar, Symbol

from .dto import BarsDaily, SymbolRow

SOURCE = "vci"
_BOARDS = {"HSX": Exchange.HOSE, "HNX": Exchange.HNX, "UPCOM": Exchange.UPCOM}


def _int(x: float | Decimal) -> int:
    return int(Decimal(str(x)).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def valid_bar(b: OhlcvBar) -> bool:
    return b.l <= min(b.o, b.c) and b.h >= max(b.o, b.c) and b.v >= 0


# Traded value must agree with close x volume. VCI's older stock history carries values off by
# 1-2 orders of magnitude (HPG 2022: ratio 0.013); adjusted closes legitimately push recent rows to ~1.3.
VALUE_RATIO_OK = (0.2, 5.0)
# Index accumulatedValue switches unit mid-series: đồng in older rows, million đồng in recent ones.
# A whole-market day in million đồng stays far below 1e9 (= 1 quadrillion đồng).
INDEX_VALUE_DONG_FROM = 1e9


def _stock_value(val: float | None, c: int, v: int) -> int | None:
    if val is None:
        return None
    dong = _int(Decimal(str(val)) * 1_000_000)
    if v == 0 or c == 0:
        return dong if dong == 0 else None
    lo, hi = VALUE_RATIO_OK
    return dong if lo <= dong / (c * v) <= hi else None


def _index_value(val: float | None) -> int | None:
    if val is None:
        return None
    return _int(val) if val >= INDEX_VALUE_DONG_FROM else _int(Decimal(str(val)) * 1_000_000)


def to_bars(dto: BarsDaily, *, index: bool = False) -> list[OhlcvBar]:
    bars = []
    for t, o, h, lo, c, v, val in zip(
        dto.t, dto.o, dto.h, dto.l, dto.c, dto.v, dto.accumulated_value, strict=True
    ):
        if None in (o, h, lo, c, v):  # incomplete session from VCI: skip, never invent a price
            continue
        # model_construct: bad rows (e.g. v < 0) must reach valid_bar, not raise.
        bars.append(
            OhlcvBar.model_construct(
                symbol=dto.symbol,
                t=datetime.fromtimestamp(int(t), UTC).date(),
                o=_int(o),
                h=_int(h),
                l=_int(lo),
                c=_int(c),
                v=v,
                value=_index_value(val) if index else _stock_value(val, _int(c), v),
                adj_factor=1.0,
            )
        )
    return [b for b in bars if valid_bar(b)]


def to_bars_1h(dto: BarsDaily) -> list[OhlcvBar]:
    """Hourly rows: t is the bar-open epoch, kept as a UTC datetime; incomplete/invalid rows dropped."""
    bars = []
    for t, o, h, lo, c, v in zip(dto.t, dto.o, dto.h, dto.l, dto.c, dto.v, strict=True):
        if None in (o, h, lo, c, v):
            continue
        bars.append(
            OhlcvBar.model_construct(
                symbol=dto.symbol,
                t=datetime.fromtimestamp(int(t), UTC),
                o=_int(o),
                h=_int(h),
                l=_int(lo),
                c=_int(c),
                v=v,
                value=None,
                adj_factor=1.0,
            )
        )
    return sorted((b for b in bars if valid_bar(b)), key=lambda b: b.t)


def to_symbols(rows: list[SymbolRow]) -> list[Symbol]:
    return [
        Symbol(
            symbol=r.symbol,
            name=r.organShortName or r.symbol,
            exchange=_BOARDS[r.board],
            icb_l2=r.icbCode2,
        )
        for r in rows
        if r.type == "STOCK" and r.board in _BOARDS
    ]


# --- universe & sectors ----------------------------------------------------------------

# The 5 indices in mkt.indices, keyed by VCI's gap-chart symbol (UPCOMINDEX / HNXINDEX return []).
INDEX_CODES = {
    "VNINDEX": "VNINDEX",
    "VN30": "VN30",
    "HNXIndex": "HNXINDEX",
    "HNX30": "HNX30",
    "HNXUpcomIndex": "UPCOMINDEX",
}

# Display metadata for ICB level 2 (the UI sector). Ids reuse the prototype's where they map 1:1.
SECTOR_DISPLAY: dict[str, tuple[str, str]] = {
    "0500": ("oil", "Dầu khí"),
    "1300": ("chem", "Hóa chất"),
    "1700": ("steel", "Thép"),
    "2300": ("construction", "Xây dựng"),
    "2700": ("industrial", "Công nghiệp"),
    "3300": ("auto", "Ô tô"),
    "3500": ("food", "Thực phẩm"),
    "3700": ("household", "Hàng gia dụng"),
    "4500": ("health", "Y tế"),
    "5300": ("retail", "Bán lẻ"),
    "5500": ("media", "Truyền thông"),
    "5700": ("travel", "Du lịch"),
    "6500": ("telecom", "Viễn thông"),
    "7500": ("utilities", "Tiện ích"),
    "8300": ("bank", "Ngân hàng"),
    "8500": ("insurance", "Bảo hiểm"),
    "8600": ("re", "BĐS"),
    "8700": ("ck", "Chứng khoán"),
    "9500": ("tech", "Công nghệ"),
}


def icb_parent(code: str, level: int) -> str | None:
    """ICB nesting by code: L2 0500 -> L1 0001 (oil & gas industry), L2 x?00 -> x000, L3 xy?0 -> xy00."""
    if level == 1:
        return None
    if level == 2:
        return "0001" if code.startswith("0") else f"{code[0]}000"
    return f"{code[:2]}00"


def _code(node: dict | None) -> str | None:
    return (node or {}).get("code") or None


def to_universe(rows: list[SymbolRow], search: list[dict], vn30: set[str]) -> list[dict]:
    """getAll STOCK rows on the 3 exchanges, enriched with names + ICB from search-bar."""
    info = {r.get("code"): r for r in search}
    out = []
    for r in rows:
        if r.type != "STOCK" or r.board not in _BOARDS:
            continue
        s = info.get(r.symbol, {})
        l2 = _code(s.get("icbLv2"))
        out.append(
            {
                "symbol": r.symbol,
                "name": s.get("name") or r.organShortName or r.symbol,
                "short_name": s.get("shortName") or r.organShortName,
                "exchange": _BOARDS[r.board].value,
                # VCI marks banks with a custom level-1 '8301'; ICB-wise they sit under 8000 Financials.
                "icb_l1": icb_parent(l2, 2) if l2 else None,
                "icb_l2": l2,
                "icb_l3": _code(s.get("icbLv3")),
                "sector_code": l2,
                "is_vn30": r.symbol in vn30,
                "status": "listed",
            }
        )
    return out


def to_sectors(nodes: list[dict]) -> list[dict]:
    """ICB levels 1–3 (VCI custom level-1 nodes dropped), parents first."""
    rows = []
    for n in nodes:
        code, level = n["name"], int(n["icbLevel"])
        if level > 3 or (level == 1 and n.get("isLevel1Custom") and code.endswith("1") and code != "0001"):
            continue
        slug, short = SECTOR_DISPLAY.get(code, (None, None)) if level == 2 else (None, None)
        rows.append(
            {
                "code": code,
                "level": level,
                "name_vi": n["viSector"].strip(),
                "parent": icb_parent(code, level),
                "slug": slug,
                "short": short,
            }
        )
    known = {r["code"] for r in rows}
    for r in rows:
        if r["parent"] not in known:
            r["parent"] = None
    return sorted(rows, key=lambda r: (r["level"], r["code"]))


def to_index_bars(dto: BarsDaily, code: str) -> list[OhlcvBar]:
    """Index points ×100 (0003 contract) under the mkt.indices code."""
    scaled = dto.model_copy(
        update={
            "symbol": code,
            **{k: [None if x is None else x * 100 for x in getattr(dto, k)] for k in ("o", "h", "l", "c")},
        }
    )
    return to_bars(scaled, index=True)


# --- fundamentals ---------------------------------------------------------------------

_STATEMENT = {"BALANCE_SHEET": "BS", "INCOME_STATEMENT": "IS", "CASH_FLOW": "CF"}
_META_KEYS = {"organCode", "ticker", "createDate", "updateDate", "yearReport", "lengthReport", "publicDate"}


def _d(s: str | None) -> date | None:
    return datetime.fromisoformat(s[:10]).date() if s else None


def _period(year: int, length: int) -> str:
    return f"{year}Y" if length == 5 else f"{year}Q{length}"


def to_statements(symbol: str, section: str, payload: dict) -> list[dict]:
    """Long format; VCI sends 0.0 for items a company does not report, so zeros are dropped."""
    stmt = _STATEMENT[section]
    out = []
    for rec in [*(payload.get("quarters") or []), *(payload.get("years") or [])]:
        period = _period(int(rec["yearReport"]), int(rec["lengthReport"]))
        pub = _d(rec.get("publicDate"))
        for k, v in rec.items():
            if k in _META_KEYS or v is None or v == 0 or not isinstance(v, int | float):
                continue
            out.append(
                {"symbol": symbol, "period": period, "statement": stmt, "item_code": k,
                 "value": Decimal(str(v)), "source": SOURCE, "published_at": pub}
            )  # fmt: skip
    return out


def _ttm(series: dict[tuple[int, int], float], y: int, q: int) -> float | None:
    vals = []
    for _ in range(4):
        v = series.get((y, q))
        if v is None:
            return None
        vals.append(v)
        y, q = (y, q - 1) if q > 1 else (y - 1, 4)
    return sum(vals)


def _growth(now: float | None, before: float | None) -> float | None:
    if now is None or before is None or before <= 0:
        return None
    return now / before - 1


def to_ratios(symbol: str, stats: list[dict], income: dict) -> list[dict]:
    """Quarterly TTM ratios (decimals). eps = TTM parent profit / shares; eps_yoy and rev_yoy compare
    TTM vs the TTM a year earlier (profit-based, so stock dividends do not distort it). Banks have no
    net sales (isa3 = 0): revenue = total operating income (isb38)."""
    profit, revenue, pub = {}, {}, {}
    for rec in income.get("quarters") or []:
        key = (int(rec["yearReport"]), int(rec["lengthReport"]))
        if key[1] > 4:
            continue
        profit[key] = rec.get("isa22")
        revenue[key] = rec.get("isa3") or rec.get("isb38") or None
        pub[key] = _d(rec.get("publicDate"))
    profit = {k: v for k, v in profit.items() if v is not None}
    revenue = {k: v for k, v in revenue.items() if v}
    out = []
    for s in stats:
        y, q = int(s["year"]), int(s["quarter"])
        if not 1 <= q <= 4:  # quarter 5 is VCI's annual row
            continue
        ttm_p, ttm_p0 = _ttm(profit, y, q), _ttm(profit, y - 1, q)
        ttm_r, ttm_r0 = _ttm(revenue, y, q), _ttm(revenue, y - 1, q)
        shares = s.get("numberOfSharesMktCap")
        out.append(
            {
                "symbol": symbol,
                "period": f"{y}Q{q}",
                "pe": s.get("pe"),
                "pb": s.get("pb"),
                "roe": s.get("roe"),
                "roa": s.get("roa"),
                "eps": ttm_p / shares if ttm_p is not None and shares else None,
                "eps_yoy": _growth(ttm_p, ttm_p0),
                "rev_yoy": _growth(ttm_r, ttm_r0),
                "debt_equity": s.get("debtToEquity"),
                "published_at": pub.get((y, q)),
            }
        )
    return out


def _text(html: str | None) -> str | None:
    if not html:
        return None
    t = re.sub(r"<(br|/p|/div|/li)\s*/?>", "\n", html, flags=re.I)
    t = unescape(re.sub(r"<[^>]+>", " ", t))
    t = "\n".join(re.sub(r"[ \t\r\xa0]+", " ", line).strip() for line in t.splitlines())
    return re.sub(r"\n{2,}", "\n", t).strip() or None


def to_profile(symbol: str, company: dict) -> dict:
    return {"symbol": symbol, "overview": _text(company.get("profile")), "website": None, "established": None,
            "employees": None}  # fmt: skip


def to_share_facts(company: dict) -> dict:
    shares = company.get("issueShare") or company.get("numberOfSharesMktCap")
    ff = company.get("freeFloatPercentage")
    return {
        "shares_out": int(shares) if shares else None,
        "free_float": round(float(ff), 4) if ff is not None and 0 <= ff <= 1 else None,
        "listed_at": _d(company.get("listingDate")),
    }


_STATE = re.compile(
    r"nhà nước|\bscic\b|bộ tài chính|ủy ban nhân dân|ubnd|tổng công ty đầu tư và kinh doanh vốn", re.I
)
_FOREIGN = re.compile(
    r"\b(ltd|limited|inc|llc|plc|pte|fund|corporation|company|holdings?|bank|capital|partners|investments?|"
    r"management|s\.?a\.?|ag|gmbh|co\.)\b|\(gic\)|quỹ đầu tư chính phủ singapore",
    re.I,
)


def _holder_type(r: dict) -> str:
    name = r.get("ownerName") or ""
    if _STATE.search(name):
        return "state"
    if r.get("ownerType") == "INDIVIDUAL":
        return "insider" if r.get("positionName") else "other"
    if _FOREIGN.search(name) and not re.search(r"việt nam|cổ phần|tnhh|công ty", name, re.I):
        return "foreign"
    return "institution"


def to_shareholders(
    symbol: str, rows: list[dict], previous: dict[str, tuple[float, float, date | None]]
) -> list[dict]:
    """`previous` = stored (pct, chg, as_of) per holder. chg is "vs the previous disclosure": when the
    disclosure date has not moved, the stored chg is kept (a weekly re-read must not reset it to 0)."""
    out = []
    for r in rows:
        name = (r.get("ownerName") or "").strip()
        if not name or r.get("percentage") is None:
            continue
        pct = round(float(r["percentage"]) * 100, 4)
        as_of = _d(r.get("publicDate"))
        chg = 0.0
        if name in previous:
            p_pct, p_chg, p_as_of = previous[name]
            chg = (p_chg or 0.0) if p_as_of is not None and p_as_of == as_of else round(pct - p_pct, 4)
        out.append(
            {"symbol": symbol, "name": name, "type": _holder_type(r), "pct": pct, "chg": chg, "as_of": as_of}
        )
    return out


def _action_type(e: dict) -> str | None:
    code, title = e.get("eventCode"), (e.get("eventTitleVi") or "").lower()
    if code == "DIV":
        return "cash_dividend"
    if code == "ISS":
        if "cổ tức" in title:
            return "stock_dividend"
        if "thưởng" in title:
            return "bonus"
        if "quyền mua" in title or "chào bán" in title and "hiện hữu" in title:
            return "rights"
        return "issue"
    if code in ("AGME", "EGME"):
        return "agm"
    if code in ("AIS", "NLIS"):
        return "listing"
    return None  # insider deals, resolutions, address changes … are not corporate actions


def to_actions(events: list[dict]) -> list[dict]:
    out = []
    for e in events:
        kind = _action_type(e)
        if not kind:
            continue
        ex = _d(e.get("exrightDate"))
        if ex is None and kind in ("agm", "listing"):
            ex = _d(e.get("displayDate1"))
        if ex is None:  # dividend/issue without an ex-right date is not scheduled yet
            continue
        ratio = e.get("exerciseRatio")
        cash = e.get("valuePerShare") if kind == "cash_dividend" else None
        out.append(
            {"symbol": e["ticker"], "ex_date": ex, "type": kind,
             "ratio": Decimal(str(ratio)) if ratio is not None and kind != "cash_dividend" else None,
             "cash": int(cash) if cash else None, "source": SOURCE, "record_date": _d(e.get("recordDate")),
             "detail": (e.get("eventTitleVi") or e.get("eventNameVi") or "").strip() or None}
        )  # fmt: skip
    return out


def to_flows(symbol: str, content: list[dict]) -> list[dict]:
    out = []
    for r in content:
        d = _d(r.get("tradingDate"))
        if d is None:
            continue
        nv, nval = r.get("foreignNetVolumeTotal"), r.get("foreignNetValueTotal")
        out.append(
            {"symbol": symbol, "d": d, "foreign_net_v": None if nv is None else int(nv),
             "foreign_net_val": None if nval is None else int(nval), "prop_net_val": None}
        )  # fmt: skip
    return out
