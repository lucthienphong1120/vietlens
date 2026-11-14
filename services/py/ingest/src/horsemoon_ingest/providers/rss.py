"""RSS 2.0 feeds (CafeF, Vietstock, VnEconomy): title, link, short plain-text summary, time, image.

Quirks seen live (08/11/2026): CafeF writes 2-digit years ("Sun, 08 Nov 26 20:54:00 +0700");
Vietstock links are http:// and its description carries an HTML-escaped <img>.
We keep only the summary (sapo) and link to the article — never the full text (docs/04 §3.5).
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from html import unescape

from ..news_rules import SUMMARY_MAX

FEEDS: dict[str, tuple[str, ...]] = {
    "cafef": (
        "https://cafef.vn/thi-truong-chung-khoan.rss",
        "https://cafef.vn/doanh-nghiep.rss",
        "https://cafef.vn/vi-mo-dau-tu.rss",
    ),
    "vietstock": (
        "https://vietstock.vn/830/chung-khoan/co-phieu.rss",
        "https://vietstock.vn/737/doanh-nghiep/hoat-dong-kinh-doanh.rss",
    ),
    "vneconomy": ("https://vneconomy.vn/chung-khoan.rss",),
}


@dataclass(frozen=True, slots=True)
class FeedItem:
    source: str
    title: str
    url: str
    summary: str
    published_at: datetime
    image_url: str | None


def parse_date(raw: str) -> datetime:
    raw = raw.strip()
    # "08 Nov 26 20:54:00" -> "08 Nov 2026 20:54:00"
    raw = re.sub(r"(\d{1,2} [A-Za-z]{3}) (\d{2}) (\d{2}:)", r"\1 20\2 \3", raw)
    dt = parsedate_to_datetime(raw)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def clean_summary(html: str) -> str:
    text = unescape(re.sub(r"<[^>]+>", " ", unescape(html or "")))
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > SUMMARY_MAX:
        text = text[: SUMMARY_MAX - 1].rsplit(" ", 1)[0] + "…"
    return text


def _image(html: str) -> str | None:
    m = re.search(r"<img[^>]+src=['\"]([^'\"]+)['\"]", unescape(html or ""), re.I)
    return m.group(1) if m else None


def parse(xml: str, *, source: str) -> list[FeedItem]:
    root = ET.fromstring(xml.strip().encode("utf-8"))
    out = []
    for it in root.iter("item"):
        title = unescape((it.findtext("title") or "").strip())
        link = (it.findtext("link") or it.findtext("guid") or "").strip()
        when = it.findtext("pubDate")
        if not title or not link or not when:
            continue
        if link.startswith("http://"):
            link = "https://" + link[len("http://") :]
        if not link.startswith("https://"):  # never store javascript:/data: links from a feed
            continue
        desc = it.findtext("description") or ""
        enclosure = it.find("enclosure")
        image = _image(desc) or (enclosure.get("url") if enclosure is not None else None)
        if image and not image.startswith(("https://", "http://")):
            image = None
        out.append(FeedItem(source, title, link, clean_summary(desc), parse_date(when), image))
    return out
