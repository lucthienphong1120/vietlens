from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any

import httpx

from .. import db, news_rules
from ..providers import rss
from ..registry import JobContext, JobResult, job
from ..runner import env_engine, run_items
from ..schedule import NEWS

UA = {"User-Agent": "Mozilla/5.0 (compatible; VietLensBot/0.1; +https://github.com/lucthienphong1120/vietlens)"}


@job("news_crawl", NEWS, sources=("cafef", "vietstock", "vneconomy"))
async def news_crawl(
    ctx: JobContext, *, fetch: Callable[[str], Awaitable[str]] | None = None, engine: Any = None
) -> JobResult:
    """RSS → dedupe by URL → symbol tags → category / sentiment / impact rules → mkt.news(+symbols)."""
    if engine is None and not ctx.dry_run:
        engine = env_engine()
    if fetch is None:
        async with httpx.AsyncClient(headers=UA, timeout=20, follow_redirects=True) as http:

            async def get(url: str) -> str:
                r = await http.get(url)
                r.raise_for_status()
                return r.text

            return await _crawl(ctx, get, engine)
    return await _crawl(ctx, fetch, engine)


async def _crawl(ctx: JobContext, fetch: Callable[[str], Awaitable[str]], engine: Any) -> JobResult:
    known = set() if ctx.dry_run else set(db.listed_symbols(engine))
    seen: set[str] = set()

    async def handle(feed: str) -> int:
        source = next(s for s, urls in rss.FEEDS.items() if feed in urls)
        rows, links = [], {}
        for it in rss.parse(await fetch(feed), source=source):
            if it.url in seen:  # the same article in two feeds of one source
                continue
            seen.add(it.url)
            tags = news_rules.tag_symbols(it.title, it.summary, known)
            text = f"{it.title}. {it.summary}"
            rows.append(
                {
                    "source": source,
                    "url": it.url,
                    "title": it.title,
                    "published_at": it.published_at,
                    "body_text": it.summary or None,
                    "sentiment": news_rules.sentiment(text),
                    "impact": news_rules.impact(text),
                    "hash": news_rules.content_hash(it.title, it.summary),
                    "slug": news_rules.slugify(it.title, it.url),
                    "category": news_rules.category(it.title, it.summary, source, has_symbols=bool(tags)),
                    "image_url": it.image_url,
                }
            )
            links[it.url] = tags
        if ctx.dry_run:
            return len(rows)
        return db.save_news(engine, rows, links)

    feeds = [u for urls in rss.FEEDS.values() for u in urls]
    return await run_items(ctx, engine=engine, source="rss", items=feeds, handle=handle)
