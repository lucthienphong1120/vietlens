"""RSS parsing quirks and the rule-based news enrichment (symbols, category, sentiment, impact, slug)."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from horsemoon_ingest import db, news_rules
from horsemoon_ingest.jobs import news as news_job
from horsemoon_ingest.providers import rss
from horsemoon_ingest.registry import JobContext

FIX = Path(__file__).parent / "fixtures" / "rss"
KNOWN = {"HPG", "FPT", "STB", "PXI", "SSI", "VCB", "MWG", "TCX", "VND", "CEO", "ACB", "HCM"}


def _items(name: str) -> list[rss.FeedItem]:
    return rss.parse((FIX / f"{name}.xml").read_text(encoding="utf-8"), source=name)


def test_cafef_two_digit_year_pubdate():
    items = _items("cafef")
    assert len(items) == 3  # the channel <title>/<link> is not an item
    assert items[1].published_at == datetime(2026, 11, 8, 13, 54, tzinfo=UTC)  # "Sun, 08 Nov 26 20:54 +0700"
    assert items[1].title == "Xử phạt 2 doanh nghiệp do vi phạm công bố thông tin"
    assert items[1].url.startswith("https://cafef.vn/xu-phat-2-doanh-nghiep")


def test_summary_is_plain_text_without_image_markup():
    cafef = _items("cafef")[1]
    assert cafef.summary.startswith("Phúc Khang và Đầu tư Gia sản IWEALTH")
    assert "<" not in cafef.summary
    assert cafef.image_url and cafef.image_url.startswith("https://cafefcdn.com/")
    vs = _items("vietstock")[0]
    assert "<img" not in vs.summary and "&lt;" not in vs.summary
    assert vs.image_url == "https://image.vietstock.vn/2026/11/07/20261106-PXL-cd_1034986.png"


def test_vietstock_http_links_are_upgraded_to_https():
    assert _items("vietstock")[0].url.startswith("https://vietstock.vn/2026/11/pxi-muon-thoai-von")


def test_gmt_pubdate():
    assert _items("vneconomy")[0].published_at == datetime(2026, 11, 8, 3, 45, 20, tzinfo=UTC)


def test_summary_is_capped():
    long = "x " * 1000
    assert len(rss.clean_summary(long)) <= news_rules.SUMMARY_MAX


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ('"Cá mập" Pyn Elite Fund báo lỗ nặng do nắm giữ nhiều FPT, STB', {"FPT": 1.0, "STB": 1.0}),
        ("Hòa Phát (HPG) xuất khẩu 8.000 tấn tôn", {"HPG": 1.0}),
        ("Tỷ giá USD/VND tăng, giá trị 500 tỷ VND", {}),  # VND here is the currency, not VNDirect
        ("CEO của ACB nói về kế hoạch", {"ACB": 1.0}),  # CEO the job title is a stop word
        ("mã hpg tăng", {}),  # only upper-case tickers
        # live 08/11: "TP.HCM" (the city) was tagged as HCM (HSC Securities)
        ("Chủ một khách sạn tại TP.HCM vừa bị bắt", {}),
        ("Đường liên kết TP HCM với Đồng Nai", {}),
        ("Chứng khoán HSC (HCM) báo lãi", {"HCM": 1.0}),
    ],
)
def test_symbol_tagging(text: str, expected: dict[str, float]):
    assert news_rules.tag_symbols(text, "", KNOWN) == expected


def test_symbol_only_in_summary_has_lower_relevance():
    assert news_rules.tag_symbols("Thép tăng giá", "Cổ phiếu HPG dẫn dắt", KNOWN) == {"HPG": 0.5}


@pytest.mark.parametrize(
    ("text", "sign"),
    [
        ("Lợi nhuận quý 3 tăng mạnh, lãi kỷ lục", 1),
        ("Doanh nghiệp bị xử phạt do vi phạm, lỗ nặng", -1),
        ("Tổ chức đại hội cổ đông thường niên", 0),
    ],
)
def test_sentiment_sign(text: str, sign: int):
    s = news_rules.sentiment(text)
    assert -1.0 <= s <= 1.0
    assert (s > 0) - (s < 0) == sign


def test_impact_and_category_rules():
    assert news_rules.impact("Xử phạt 2 doanh nghiệp do thao túng cổ phiếu") == 3
    assert news_rules.impact("Chứng khoán chờ tín hiệu tạo đáy") == 2
    assert news_rules.category("Dự báo lãi suất huy động tiếp tục giảm", "", "vneconomy") == "Vĩ mô"
    assert news_rules.category("Khối ngoại bán ròng 500 tỷ", "", "cafef") == "Dòng tiền"
    assert news_rules.category("Fed giữ nguyên lãi suất, Phố Wall tăng điểm", "", "cafef") == "Quốc tế"
    assert (
        news_rules.category("PXI muốn thoái vốn khỏi dự án", "", "vietstock", has_symbols=True)
        == "Doanh nghiệp"
    )
    assert news_rules.category("Nghị định mới về thuế thu nhập", "", "cafef") == "Chính sách"


def test_slug_is_ascii_unique_and_stable():
    a = news_rules.slugify("Xử phạt 2 doanh nghiệp do vi phạm công bố thông tin", "https://cafef.vn/a.chn")
    b = news_rules.slugify("Xử phạt 2 doanh nghiệp do vi phạm công bố thông tin", "https://cafef.vn/b.chn")
    assert a.startswith("xu-phat-2-doanh-nghiep-do-vi-pham-cong-bo-thong-tin-")
    assert a != b and a == news_rules.slugify(
        "Xử phạt 2 doanh nghiệp do vi phạm công bố thông tin", "https://cafef.vn/a.chn"
    )
    assert a.isascii() and len(a) <= 90
    assert news_rules.slugify("Đường đi", "u").startswith("duong-di-")


def test_news_job_upserts_items_and_symbol_links(monkeypatch: pytest.MonkeyPatch):
    written: dict[str, list[dict]] = {}

    async def fetch(url: str) -> str:
        name = next(n for n in ("cafef", "vietstock", "vneconomy") if n in url)
        return (FIX / f"{name}.xml").read_text(encoding="utf-8")

    def save_news(engine: Any, rows: list[dict], links: dict[str, dict[str, float]]) -> int:
        written.setdefault("news", []).extend(rows)
        written.setdefault("links", [{}])[0].update(links)
        return len(rows)

    monkeypatch.setattr(db, "start_run", lambda engine, job, source: 1)
    monkeypatch.setattr(db, "finish_run", lambda engine, run_id, **kw: None)
    monkeypatch.setattr(db, "listed_symbols", lambda engine: sorted(KNOWN))
    monkeypatch.setattr(db, "save_news", save_news)
    ctx = JobContext(job="news_crawl", started_at=datetime(2026, 11, 8, 15, tzinfo=UTC))
    res = asyncio.run(news_job.news_crawl(ctx, fetch=fetch, engine=object()))
    assert not res.failed
    rows = written["news"]
    assert len(rows) == 9 and len({r["url"] for r in rows}) == 9
    r0 = rows[0]
    assert set(r0) == {
        "source",
        "url",
        "title",
        "published_at",
        "body_text",
        "sentiment",
        "impact",
        "hash",
        "slug",
        "category",
        "image_url",
    }
    links = written["links"][0]
    pyn = next(r for r in rows if "Pyn Elite" in r["title"])
    assert links[pyn["url"]] == {"FPT": 1.0, "STB": 1.0}


def test_non_http_links_and_images_are_rejected():
    # review S8: a spoofed feed must not plant javascript:/data: URLs in mkt.news
    when = "<pubDate>Sun, 08 Nov 2026 10:00:00 +0700</pubDate>"
    xml = (
        "<rss><channel>"
        f"<item><title>A</title><link>javascript:alert(1)</link>{when}</item>"
        "<item><title>B</title><link>https://ok.vn/b</link>"
        f'<description>&lt;img src="data:image/png;base64,xx"&gt;sapo</description>{when}</item>'
        "</channel></rss>"
    )
    items = rss.parse(xml, source="cafef")
    assert [i.url for i in items] == ["https://ok.vn/b"]
    assert items[0].image_url is None
