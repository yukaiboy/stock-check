"""美股（S&P 500 ＋ Nasdaq 100 ＋ 熱門 ETF）名單與近 3 年日 K 線抓取模組。"""

from __future__ import annotations

import time
from datetime import datetime, timedelta
from io import StringIO

import pandas as pd
import requests
import yfinance as yf

from config import (
    HISTORY_CALENDAR_DAYS,
    HTTP_HEADERS,
    KEEP_TRADING_DAYS,
    KLINE_DIR,
    TOP_US_LEADERS,
)
from fetch_tw import _save_kline_cache, load_existing_kline


def get_us_universe(demo: bool = False) -> list[dict[str, str]]:
    """取得美股前 10 大影響力風向龍頭清單（聚焦台股連動，不再全掃 600 檔）。"""
    _ = demo
    return [
        {
            "symbol": sym,
            "name": name,
            "market": market,
            "sector": sector,
            "exchange": exch,
        }
        for sym, name, market, sector, exch in TOP_US_LEADERS
    ]


def fetch_us_klines_batch(
    universe: list[dict[str, str]],
    batch_size: int = 30,
) -> dict[str, pd.DataFrame]:
    """透過 yfinance 批次抓取美股近 3 年日 K 線（限制並發防 DNS 逾時，並支援斷點續傳）。"""
    results: dict[str, pd.DataFrame] = {}
    full_start = (datetime.now() - timedelta(days=HISTORY_CALENDAR_DAYS)).strftime("%Y-%m-%d")
    incr_start = (datetime.now() - timedelta(days=20)).strftime("%Y-%m-%d")

    need_full: list[dict[str, str]] = []
    need_incr: list[dict[str, str]] = []
    existing_map: dict[str, pd.DataFrame] = {}

    for stock in universe:
        df_old, _ = load_existing_kline(stock["symbol"], "US")
        if len(df_old) >= 200:
            existing_map[stock["symbol"]] = df_old
            need_incr.append(stock)
        else:
            need_full.append(stock)

    def _download_group(group: list[dict[str, str]], start_date: str, label: str) -> None:
        total = len(group)
        total_batches = (total + batch_size - 1) // batch_size
        for batch_idx, i in enumerate(range(0, total, batch_size), start=1):
            chunk = group[i : i + batch_size]
            tickers = [s["symbol"] for s in chunk]
            raw = None
            for attempt in range(2):
                try:
                    raw = yf.download(
                        tickers=tickers,
                        start=start_date,
                        interval="1d",
                        group_by="ticker",
                        auto_adjust=False,
                        threads=4,
                        progress=False,
                        timeout=20,
                    )
                    break
                except Exception as exc:
                    if attempt == 0:
                        time.sleep(2.0)
                    else:
                        print(f"[US] 批次 {batch_idx}/{total_batches} 抓取失敗：{exc}")

            if raw is None or raw.empty:
                continue

            single_mode = len(tickers) == 1
            batch_ok = 0
            for sym in tickers:
                try:
                    sub = raw if single_mode else raw[sym]
                    sub = sub.dropna(subset=["Close"])
                    if sub.empty:
                        continue
                    df_new = pd.DataFrame(
                        {
                            "date": pd.to_datetime(sub.index).strftime("%Y-%m-%d"),
                            "open": sub["Open"].astype(float).round(2).values,
                            "high": sub["High"].astype(float).round(2).values,
                            "low": sub["Low"].astype(float).round(2).values,
                            "close": sub["Close"].astype(float).round(2).values,
                            "volume": sub["Volume"].fillna(0).astype(int).values,
                        }
                    )
                    if sym in existing_map:
                        merged = pd.concat([existing_map[sym], df_new], ignore_index=True)
                    else:
                        merged = df_new
                    merged = (
                        merged.sort_values("date")
                        .drop_duplicates(subset=["date"], keep="last")
                        .tail(KEEP_TRADING_DAYS)
                        .reset_index(drop=True)
                    )
                    results[sym] = merged
                    _save_kline_cache(sym, "US", merged, [])
                    batch_ok += 1
                except Exception:
                    continue

            done_cnt = min(i + batch_size, total)
            pct = (done_cnt / total) * 100
            print(f"[US] {label} 批次 {batch_idx}/{total_batches}（{done_cnt}/{total} 檔，{pct:.1f}%，本批成功 {batch_ok} 檔）", flush=True)

            if i + batch_size < total:
                time.sleep(1.0)

    if need_full:
        print(f"[US] 首次完整抓取 {len(need_full)} 檔近 3 年日 K（每批 {batch_size} 檔，支援斷點續傳）...", flush=True)
        _download_group(need_full, full_start, "完整抓取")
    if need_incr:
        print(f"[US] 增量更新 {len(need_incr)} 檔最新日 K...", flush=True)
        _download_group(need_incr, incr_start, "增量更新")

    for sym, df_old in existing_map.items():
        if sym not in results and not df_old.empty:
            results[sym] = df_old

    return results


def fetch_us_fundamentals_for_symbols(symbols: list[str]) -> dict[str, dict[str, float | None]]:
    """針對指定美股標的補抓免費基本面估值（PE / PB / 殖利率）。"""
    out: dict[str, dict[str, float | None]] = {}
    for sym in symbols:
        try:
            info = yf.Ticker(sym).info or {}
            pe = info.get("trailingPE") or info.get("forwardPE")
            pb = info.get("priceToBook")
            dy = info.get("dividendYield")
            # yfinance 的 dividendYield 有時為小數（0.025）有時已是百分比，統一轉成 %
            dy_pct = None
            if dy is not None:
                dy_f = float(dy)
                dy_pct = round(dy_f * 100, 2) if dy_f < 0.25 else round(dy_f, 2)
            out[sym] = {
                "pe_ratio": round(float(pe), 2) if pe is not None else None,
                "pb_ratio": round(float(pb), 2) if pb is not None else None,
                "dividend_yield": dy_pct,
            }
        except Exception:
            continue
    return out


MARKET_INDICES = [
    {"id": "TWII", "ticker": "^TWII", "name": "加權指數", "market": "TW", "unit": ""},
    {"id": "OTC50", "ticker": "006201.TWO", "name": "富櫃50(OTC)", "market": "TW", "unit": ""},
    {"id": "GSPC", "ticker": "^GSPC", "name": "S&P 500", "market": "US", "unit": ""},
    {"id": "IXIC", "ticker": "^IXIC", "name": "那斯達克", "market": "US", "unit": ""},
    {"id": "DJI", "ticker": "^DJI", "name": "道瓊工業", "market": "US", "unit": ""},
    {"id": "SOX", "ticker": "^SOX", "name": "費城半導體", "market": "US", "unit": ""},
    {"id": "VIX", "ticker": "^VIX", "name": "VIX 恐慌", "market": "US", "unit": ""},
    {"id": "USDTWD", "ticker": "TWD=X", "name": "美元/台幣", "market": "TW", "unit": "元"},
    {"id": "TNX", "ticker": "^TNX", "name": "美債10Y", "market": "US", "unit": "%"},
]


def fetch_market_indices() -> tuple[list[dict], dict[str, list[dict[str, float | str]]]]:
    """一次抓取 9 大台美與宏觀指標近 3 年完整日 K，輸出摘要、K 線分檔與大盤基準。"""
    import json

    start_date = (datetime.now() - timedelta(days=HISTORY_CALENDAR_DAYS)).strftime("%Y-%m-%d")
    summaries: list[dict] = []
    benchmarks: dict[str, list[dict[str, float | str]]] = {"TW": [], "US": []}
    KLINE_DIR.mkdir(parents=True, exist_ok=True)

    for idx_cfg in MARKET_INDICES:
        idx_id = idx_cfg["id"]
        ticker = idx_cfg["ticker"]
        try:
            df = yf.download(
                tickers=ticker,
                start=start_date,
                interval="1d",
                auto_adjust=False,
                progress=False,
                timeout=20,
            )
            if df is None or df.empty:
                continue

            # 相容單層或 MultiIndex 欄位
            def _col(name: str) -> pd.Series:
                c = df[name]
                return c.iloc[:, 0] if isinstance(c, pd.DataFrame) else c

            clean = pd.DataFrame(
                {
                    "date": pd.to_datetime(df.index).strftime("%Y-%m-%d"),
                    "open": _col("Open").astype(float),
                    "high": _col("High").astype(float),
                    "low": _col("Low").astype(float),
                    "close": _col("Close").astype(float),
                    "volume": _col("Volume").fillna(0).astype(int),
                }
            ).dropna(subset=["close"])

            # 部分指數（如匯率/殖利率）若 Open/High/Low 偶有缺值，以 Close 補齊確保 K 線圖正常繪製
            clean["open"] = clean["open"].fillna(clean["close"])
            clean["high"] = clean["high"].fillna(clean["close"])
            clean["low"] = clean["low"].fillna(clean["close"])
            clean = clean.sort_values("date").drop_duplicates(subset=["date"], keep="last").tail(KEEP_TRADING_DAYS)

            if len(clean) < 2:
                continue

            digits = 3 if idx_id in ("USDTWD", "TNX") else 2
            kline_records = [
                {
                    "date": str(r.date),
                    "open": round(float(r.open), digits),
                    "high": round(float(r.high), digits),
                    "low": round(float(r.low), digits),
                    "close": round(float(r.close), digits),
                    "volume": int(r.volume),
                }
                for r in clean.itertuples(index=False)
            ]

            last = kline_records[-1]
            prev = kline_records[-2]
            change = round(last["close"] - prev["close"], digits)
            pct = round((change / prev["close"]) * 100, 2) if prev["close"] else 0.0
            sparkline = [r["close"] for r in kline_records[-20:]]

            summary = {
                "id": idx_id,
                "ticker": ticker,
                "name": idx_cfg["name"],
                "market": idx_cfg["market"],
                "unit": idx_cfg["unit"],
                "date": last["date"],
                "close": last["close"],
                "change": change,
                "pct_1d": pct,
                "sparkline": sparkline,
            }
            summaries.append(summary)

            # 寫入該指數近 3 年完整 K 線檔供前端點擊展開
            detail_path = KLINE_DIR / f"IDX_{idx_id}.json"
            detail_path.write_text(
                json.dumps({"summary": summary, "kline": kline_records}, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )

            # 同步產出大盤基準供個股強弱對比使用
            if idx_id == "TWII":
                benchmarks["TW"] = [{"date": r["date"], "close": r["close"]} for r in kline_records]
            elif idx_id == "GSPC":
                benchmarks["US"] = [{"date": r["date"], "close": r["close"]} for r in kline_records]

            print(f"[Index] {idx_cfg['name']} ({ticker}): {last['close']} ({pct:+.2f}%), 共 {len(kline_records)} 筆")
        except Exception as exc:
            print(f"[Index] 抓取 {idx_cfg['name']} ({ticker}) 失敗：{exc}")

    return summaries, benchmarks


def fetch_benchmarks() -> dict[str, list[dict[str, float | str]]]:
    """向下相容函式：透過 fetch_market_indices 取得大盤基準。"""
    _, benchmarks = fetch_market_indices()
    return benchmarks
