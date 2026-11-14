"""Rule-based news enrichment (no LLM): symbol tags, category, sentiment [-1, 1], impact 1–3, slug.

Categories match the UI (apps/web news): Doanh nghiệp, Ngành, Vĩ mô, Chính sách, Quốc tế, Dòng tiền,
plus Thị trường for general market commentary.
"""

from __future__ import annotations

import hashlib
import re
import unicodedata

SUMMARY_MAX = 400

# Upper-case 3-letter words that are also tickers but usually mean something else.
STOP = {
    "CEO",
    "CFO",
    "USD",
    "VND",
    "EUR",
    "GDP",
    "CPI",
    "FDI",
    "ETF",
    "IPO",
    "ESG",
    "M&A",
    "ROE",
    "EPS",
    "FED",
    "IMF",
    "WTO",
    "NHNN",
    "BCTC",
    "KQKD",
    "HSX",
    "HNX",
    "TPP",
    "EVN",
    "PMI",
    "AGM",
    "HOT",
    "TOP",
    "NEW",
    "DXY",
    "OPEC",
    "API",
    "BOT",
    "BOD",
    "TTF",
    "LNG",
    "VAT",
    "KCN",
    "BĐS",
    "ASEAN",
    "FTA",
    "GIC",
    "AI",
}
_TOKEN = re.compile(r"(?<![A-Za-z0-9])([A-Z][A-Z0-9]{2})(?![A-Za-z0-9])")

_POS = (
    "tăng mạnh",
    "tăng trưởng",
    "lãi kỷ lục",
    "kỷ lục",
    "lợi nhuận tăng",
    "vượt kế hoạch",
    "mua ròng",
    "bứt phá",
    "khởi sắc",
    "tích cực",
    "cổ tức",
    "trúng thầu",
    "mở rộng",
    "hồi phục",
    "phục hồi",
    "nâng hạng",
    "lãi lớn",
    "tăng vốn",
    "đột biến",
    "báo lãi",
    "lãi ròng",
    "doanh thu tăng",
    "tăng điểm",
)
_NEG = (
    "lỗ",
    "giảm mạnh",
    "bán ròng",
    "xử phạt",
    "vi phạm",
    "thao túng",
    "khởi tố",
    "bắt",
    "phá sản",
    "nợ xấu",
    "cảnh báo",
    "kiểm soát",
    "đình chỉ",
    "hủy niêm yết",
    "huỷ niêm yết",
    "sụt giảm",
    "lao dốc",
    "giảm sàn",
    "tiêu cực",
    "thua lỗ",
    "chậm trả",
    "vỡ nợ",
    "kỷ luật",
    "giảm điểm",
    "suy yếu",
)
_HIGH = (
    "thao túng",
    "khởi tố",
    "bắt",
    "xử phạt",
    "hủy niêm yết",
    "huỷ niêm yết",
    "phá sản",
    "lãi kỷ lục",
    "kết quả kinh doanh",
    "báo lãi",
    "báo lỗ",
    "sáp nhập",
    "m&a",
    "thoái vốn",
    "phát hành",
    "chia cổ tức",
    "nâng hạng",
    "lãi suất điều hành",
    "đình chỉ",
    "kiểm soát",
    "vỡ nợ",
)
_LOW = ("hội thảo", "tọa đàm", "vinh danh", "giải thưởng", "ra mắt", "thay đổi địa chỉ", "đại hội cổ đông")

_CATEGORY = (
    (
        "Dòng tiền",
        ("khối ngoại", "tự doanh", "mua ròng", "bán ròng", "dòng tiền", "thanh khoản", "etf", "quỹ ngoại"),
    ),
    (
        "Quốc tế",
        (
            "fed",
            "phố wall",
            "mỹ",
            "trung quốc",
            "châu âu",
            "nhật bản",
            "thế giới",
            "toàn cầu",
            "dow jones",
            "nasdaq",
            "ecb",
            "opec",
        ),
    ),
    (
        "Chính sách",
        (
            "nghị định",
            "thông tư",
            "luật",
            "quốc hội",
            "chính phủ",
            "bộ tài chính",
            "ubck",
            "quy định",
            "dự thảo",
            "chính sách",
            "thuế",
        ),
    ),
    (
        "Vĩ mô",
        (
            "lãi suất",
            "tỷ giá",
            "lạm phát",
            "cpi",
            "gdp",
            "tín dụng",
            "nhnn",
            "ngân hàng nhà nước",
            "xuất khẩu",
            "nhập khẩu",
            "fdi",
            "đầu tư công",
            "kinh tế",
        ),
    ),
    (
        "Ngành",
        (
            "ngành",
            "giá thép",
            "giá dầu",
            "bất động sản",
            "xi măng",
            "phân bón",
            "cảng biển",
            "dệt may",
            "thủy sản",
            "điện",
        ),
    ),
)


# "TP.HCM", "TP HCM", "TPHCM": Ho Chi Minh City, not the HCM ticker (HSC).
_CITY = re.compile(r"\bTP\.?\s*HCM\b|\bTPHCM\b", re.I)


def tag_symbols(title: str, summary: str, known: set[str]) -> dict[str, float]:
    """Tickers in the title count 1.0, only in the summary 0.5. Upper-case tokens only."""
    out: dict[str, float] = {}
    for text, rel in ((summary, 0.5), (title, 1.0)):
        for tok in _TOKEN.findall(_CITY.sub(" ", text)):
            if tok in known and tok not in STOP:
                out[tok] = max(out.get(tok, 0.0), rel)
    return out


def _count(text: str, words: tuple[str, ...]) -> int:
    t = text.lower()
    return sum(1 for w in words if re.search(rf"(?<!\w){re.escape(w)}(?!\w)", t))


def sentiment(text: str) -> float:
    pos, neg = _count(text, _POS), _count(text, _NEG)
    if pos == neg == 0:
        return 0.0
    return round((pos - neg) / (pos + neg), 3)


def impact(text: str) -> int:
    if _count(text, _HIGH):
        return 3
    if _count(text, _LOW):
        return 1
    return 2


def category(title: str, summary: str, source: str, *, has_symbols: bool = False) -> str:
    text = f"{title} {summary}"
    for name, words in _CATEGORY:
        if name == "Dòng tiền" and _count(text, words):
            return name
    if has_symbols:
        return "Doanh nghiệp"
    for name, words in _CATEGORY:
        if _count(text, words):
            return name
    return "Thị trường"


def slugify(title: str, url: str) -> str:
    ascii_ = unicodedata.normalize("NFKD", title.replace("đ", "d").replace("Đ", "D"))
    ascii_ = ascii_.encode("ascii", "ignore").decode().lower()
    base = re.sub(r"[^a-z0-9]+", "-", ascii_).strip("-")[:80].rstrip("-")
    return f"{base}-{hashlib.sha1(url.encode()).hexdigest()[:8]}"


def content_hash(title: str, summary: str) -> str:
    norm = re.sub(r"\W+", " ", f"{title} {summary}".lower()).strip()
    return hashlib.sha1(norm.encode()).hexdigest()
