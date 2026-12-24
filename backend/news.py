"""免費個股近期新聞標題抓取模組（Google News RSS / Yahoo Finance RSS）。"""

from __future__ import annotations

from typing import Any
from urllib.parse import quote_plus

import feedparser
import requests

from config import HTTP_HEADERS


def fetch_stock_news(
    symbol: str,
    name: str,
    market: str,
    max_items: int = 5,
    timeout: int = 8,
) -> list[dict[str, str]]:
    """抓取個股近期免費新聞標題與來源（不依賴付費 API）。"""
    if market == "TW":
        query = quote_plus(f"{symbol} {name} 股")
        url = f"https://news.google.com/rss/search?q={query}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant"
    else:
        query = quote_plus(f"{symbol} stock")
        url = f"https://news.google.com/rss/search?q={query}&hl=en-US&gl=US&ceid=US:en"

    try:
        resp = requests.get(url, headers=HTTP_HEADERS, timeout=timeout)
        resp.raise_for_status()
        parsed = feedparser.parse(resp.content)
    except Exception:
        return []

    items: list[dict[str, str]] = []
    seen_titles: set[str] = set()
    for entry in parsed.entries:
        title = str(getattr(entry, "title", "")).strip()
        if not title or title in seen_titles:
            continue
        seen_titles.add(title)
        source_obj: Any = getattr(entry, "source", None)
        source_name = getattr(source_obj, "title", "") if source_obj else ""
        published = str(getattr(entry, "published", "")).strip()
        link = str(getattr(entry, "link", "")).strip()
        items.append(
            {
                "title": title,
                "source": source_name,
                "published": published,
                "link": link,
            }
        )
        if len(items) >= max_items:
            break
    return items
