"""台股（上市 TWSE ＋ 上櫃 TPEx）名單、日 K 線與三大法人籌碼抓取模組。"""

from __future__ import annotations

import json
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import pandas as pd
import requests
import yfinance as yf

from config import (
    DEMO_TW_STOCKS,
    HISTORY_CALENDAR_DAYS,
    HTTP_HEADERS,
    KEEP_TRADING_DAYS,
    KLINE_DIR,
)


def _clean_number(val: Any) -> float | None:
    """將台股 API 的字串數值（含逗號、--、X）轉為浮點數。"""
    if val is None:
        return None
    s = str(val).replace(",", "").replace("+", "").strip()
    if not s or s in ("--", "-", "X", "N/A", "除權", "除息"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def get_tw_universe(demo: bool = False) -> list[dict[str, str]]:
    """取得台股上市櫃清單（demo 模式回傳 12 檔代表股；正式模式抓官方最新清單）。"""
    if demo:
        return [
            {
                "symbol": sym,
                "name": name,
                "market": market,
                "sector": sector,
                "exchange": exch,
            }
            for sym, name, market, sector, exch in DEMO_TW_STOCKS
        ]

    stocks: dict[str, dict[str, str]] = {}

    # 1. 上市（TWSE OpenAPI）
    try:
        resp = requests.get(
            "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL",
            headers=HTTP_HEADERS,
            timeout=20,
        )
        resp.raise_for_status()
        for row in resp.json():
            code = str(row.get("Code", "")).strip()
            name = str(row.get("Name", "")).strip()
            # 僅收錄標準 4 碼股票與 00 開頭熱門 ETF，排除權證（6 碼）
            if len(code) == 4 and code.isdigit():
                stocks[code] = {
                    "symbol": code,
                    "name": name or code,
                    "market": "TW",
                    "sector": "上市",
                    "exchange": "TWSE",
                }
            elif code.startswith("00") and len(code) in (4, 5, 6) and code.isalnum():
                stocks[code] = {
                    "symbol": code,
                    "name": name or code,
                    "market": "TW",
                    "sector": "ETF",
                    "exchange": "TWSE",
                }
    except Exception as exc:
        print(f"[TW] 抓取 TWSE 清單失敗：{exc}")

    # 2. 上櫃（TPEx OpenAPI）
    try:
        resp = requests.get(
            "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes",
            headers=HTTP_HEADERS,
            timeout=20,
        )
        resp.raise_for_status()
        for row in resp.json():
            code = str(row.get("SecuritiesCompanyCode", "")).strip()
            name = str(row.get("CompanyName", "")).strip()
            if len(code) == 4 and code.isdigit() and code not in stocks:
                stocks[code] = {
                    "symbol": code,
                    "name": name or code,
                    "market": "TW",
                    "sector": "上櫃",
                    "exchange": "TPEX",
                }
    except Exception as exc:
        print(f"[TW] 抓取 TPEx 清單失敗：{exc}")

    if not stocks:
        print("[TW] 官方名單皆不可用，自動降級為代表性清單。")
        return get_tw_universe(demo=True)

    return list(stocks.values())


def fetch_tw_institutional_today() -> dict[str, dict[str, Any]]:
    """抓取最新一個交易日的台股三大法人買賣超（TWSE T86 ＋ TPEx）。"""
    chips: dict[str, dict[str, Any]] = {}

    # 往前找最近 7 天內有資料的交易日
    for offset in range(0, 8):
        target = datetime.now() - timedelta(days=offset)
        if target.weekday() >= 5:
            continue
        date_str = target.strftime("%Y%m%d")
        iso_date = target.strftime("%Y-%m-%d")
        try:
            url = (
                f"https://www.twse.com.tw/rwd/zh/fund/T86"
                f"?date={date_str}&selectType=ALLBUT0999&response=json"
            )
            resp = requests.get(url, headers=HTTP_HEADERS, timeout=15)
            data = resp.json()
            if data.get("stat") == "OK" and data.get("data"):
                for row in data["data"]:
                    code = str(row[0]).strip()
                    if not code:
                        continue
                    # T86 欄位（單位：股，轉為張 = 除以 1000）：
                    # [4] 外陸資買賣超股數, [10] 投信買賣超股數, [11] 自營商買賣超股數, [18] 三大法人買賣超股數
                    foreign = _clean_number(row[4]) if len(row) > 4 else None
                    trust = _clean_number(row[10]) if len(row) > 10 else None
                    dealer = _clean_number(row[11]) if len(row) > 11 else None
                    total = _clean_number(row[18]) if len(row) > 18 else None
                    chips[code] = {
                        "date": iso_date,
                        "foreign": round(foreign / 1000) if foreign is not None else 0,
                        "trust": round(trust / 1000) if trust is not None else 0,
                        "dealer": round(dealer / 1000) if dealer is not None else 0,
                        "total": round(total / 1000) if total is not None else 0,
                    }
                print(f"[TW] 成功取得 TWSE 三大法人籌碼（{iso_date}，共 {len(chips)} 檔）")
                break
        except Exception:
            continue

    # 上櫃三大法人（TPEx OpenAPI）
    try:
        resp = requests.get(
            "https://www.tpex.org.tw/openapi/v1/tpex_3insti_daily_trading",
            headers=HTTP_HEADERS,
            timeout=15,
        )
        if resp.ok:
            rows = resp.json()
            tpex_count = 0
            for row in rows:
                code = str(row.get("SecuritiesCompanyCode", "")).strip()
                if not code or code in chips:
                    continue
                raw_date = str(row.get("Date", "")).strip()
                iso_date = datetime.now().strftime("%Y-%m-%d")
                if len(raw_date) == 7 and raw_date.isdigit():
                    # 民國年轉西元年，例如 1151223 -> 2026-12-23
                    yr = int(raw_date[:3]) + 1911
                    iso_date = f"{yr:04d}-{raw_date[3:5]}-{raw_date[5:7]}"
                foreign = _clean_number(row.get("ForeignInvestorsIncludeMainlandAreaInvestorsDifference"))
                trust = _clean_number(row.get("SecuritiesInvestmentTrustCompaniesDifference"))
                dealer = _clean_number(row.get("DealersDifference"))
                total = _clean_number(row.get("TotalDifference"))
                chips[code] = {
                    "date": iso_date,
                    "foreign": round(foreign / 1000) if foreign is not None else 0,
                    "trust": round(trust / 1000) if trust is not None else 0,
                    "dealer": round(dealer / 1000) if dealer is not None else 0,
                    "total": round(total / 1000) if total is not None else 0,
                }
                tpex_count += 1
            if tpex_count:
                print(f"[TW] 成功取得 TPEx 三大法人籌碼（共 {tpex_count} 檔）")
    except Exception as exc:
        print(f"[TW] 取得 TPEx 三大法人籌碼失敗：{exc}")

    return chips


def fetch_tw_institutional_history(target_days: int = 60) -> dict[str, list[dict[str, Any]]]:
    """往前自動回補近 N 個交易日的台股三大法人買賣超歷史（上市 TWSE T86 ＋ 上櫃 TPEx）。"""
    history: dict[str, list[dict[str, Any]]] = {}
    twse_days_ok = 0
    tpex_days_ok = 0

    print(f"[TW] 開始回補近 {target_days} 個交易日三大法人歷史（上市＋上櫃）...", flush=True)
    for offset in range(0, target_days * 2 + 15):
        if twse_days_ok >= target_days and tpex_days_ok >= target_days:
            break
        target = datetime.now() - timedelta(days=offset)
        if target.weekday() >= 5:
            continue

        date_str = target.strftime("%Y%m%d")
        slash_date = target.strftime("%Y/%m/%d")
        iso_date = target.strftime("%Y-%m-%d")

        # 1. 上市 TWSE T86
        if twse_days_ok < target_days:
            try:
                url = (
                    f"https://www.twse.com.tw/rwd/zh/fund/T86"
                    f"?date={date_str}&selectType=ALLBUT0999&response=json"
                )
                resp = requests.get(url, headers=HTTP_HEADERS, timeout=15)
                data = resp.json()
                if data.get("stat") == "OK" and data.get("data"):
                    for row in data["data"]:
                        code = str(row[0]).strip()
                        if not code:
                            continue
                        foreign = _clean_number(row[4]) if len(row) > 4 else None
                        trust = _clean_number(row[10]) if len(row) > 10 else None
                        dealer = _clean_number(row[11]) if len(row) > 11 else None
                        total = _clean_number(row[18]) if len(row) > 18 else None
                        history.setdefault(code, []).append(
                            {
                                "date": iso_date,
                                "foreign": round(foreign / 1000) if foreign is not None else 0,
                                "trust": round(trust / 1000) if trust is not None else 0,
                                "dealer": round(dealer / 1000) if dealer is not None else 0,
                                "total": round(total / 1000) if total is not None else 0,
                            }
                        )
                    twse_days_ok += 1
                    if twse_days_ok % 10 == 0 or twse_days_ok == target_days:
                        print(f"[TW] TWSE 三大法人回補進度：{twse_days_ok}/{target_days} 日（最新至 {iso_date}）", flush=True)
            except Exception:
                pass

        # 2. 上櫃 TPEx 每日三大法人
        if tpex_days_ok < target_days:
            try:
                tpex_url = (
                    f"https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade"
                    f"?type=Daily&sect=EW&date={slash_date}&response=json"
                )
                resp = requests.get(tpex_url, headers=HTTP_HEADERS, timeout=12)
                if resp.ok:
                    j = resp.json()
                    tables = j.get("tables") or []
                    rows = tables[0].get("data", []) if tables else []
                    if rows:
                        for row in rows:
                            code = str(row[0]).strip()
                            if not code:
                                continue
                            # TPEx dailyTrade 欄位（單位：股）：
                            # [4] 外資及陸資(不含外資自營商)買賣超, [10] 外資合計買賣超, [13] 投信買賣超, [22] 自營商合計買賣超, [23] 三大法人合計
                            foreign = _clean_number(row[10]) if len(row) > 10 else None
                            trust = _clean_number(row[13]) if len(row) > 13 else None
                            dealer = _clean_number(row[22]) if len(row) > 22 else None
                            total = _clean_number(row[23]) if len(row) > 23 else None
                            if total is None:
                                continue
                            history.setdefault(code, []).append(
                                {
                                    "date": iso_date,
                                    "foreign": round(foreign / 1000) if foreign is not None else 0,
                                    "trust": round(trust / 1000) if trust is not None else 0,
                                    "dealer": round(dealer / 1000) if dealer is not None else 0,
                                    "total": round(total / 1000) if total is not None else 0,
                                }
                            )
                        tpex_days_ok += 1
            except Exception:
                pass

        time.sleep(0.35)

    # 依日期由舊到新排序去重
    cleaned: dict[str, list[dict[str, Any]]] = {}
    for code, rows in history.items():
        by_date = {r["date"]: r for r in rows}
        cleaned[code] = [by_date[d] for d in sorted(by_date.keys())]

    print(f"[TW] 三大法人回補完成：上市 {twse_days_ok} 日、上櫃 {tpex_days_ok} 日，共 {len(cleaned)} 檔", flush=True)
    return cleaned


def fetch_tw_fundamentals() -> dict[str, dict[str, float | None]]:
    """一次抓取台股上市櫃最新本益比（PE）、股價淨值比（PB）與現金殖利率（%）。"""
    result: dict[str, dict[str, float | None]] = {}

    # 1. 上市（TWSE OpenAPI BWIBBU_ALL）
    try:
        resp = requests.get(
            "https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL",
            headers=HTTP_HEADERS,
            timeout=20,
        )
        if resp.ok:
            for row in resp.json():
                code = str(row.get("Code", "")).strip()
                if not code:
                    continue
                result[code] = {
                    "pe_ratio": _clean_number(row.get("PEratio")),
                    "dividend_yield": _clean_number(row.get("DividendYield")),
                    "pb_ratio": _clean_number(row.get("PBratio")),
                }
            print(f"[TW] 成功取得 TWSE 基本面估值（共 {len(result)} 檔）")
    except Exception as exc:
        print(f"[TW] 取得 TWSE 基本面失敗：{exc}")

    # 2. 上櫃（TPEx OpenAPI）
    try:
        resp = requests.get(
            "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_peratio_analysis",
            headers=HTTP_HEADERS,
            timeout=20,
        )
        if resp.ok:
            tpex_cnt = 0
            for row in resp.json():
                code = str(row.get("SecuritiesCompanyCode", "")).strip()
                if not code or code in result:
                    continue
                result[code] = {
                    "pe_ratio": _clean_number(row.get("PriceEarningRatio")),
                    "dividend_yield": _clean_number(row.get("YieldRatio")),
                    "pb_ratio": _clean_number(row.get("PriceBookRatio")),
                }
                tpex_cnt += 1
            if tpex_cnt:
                print(f"[TW] 成功取得 TPEx 基本面估值（共 {tpex_cnt} 檔）")
    except Exception as exc:
        print(f"[TW] 取得 TPEx 基本面失敗：{exc}")

    return result


def fetch_tw_shares_outstanding() -> dict[str, float]:
    """從 TWSE / TPEx 官方公開公司基本資料一次取得實收資本額，換算發行股數（供計算真實換手率）。"""
    shares: dict[str, float] = {}

    # 1. 上市公司基本資料（實收資本額單位：元，台股面額通常為 10 元）
    try:
        resp = requests.get(
            "https://openapi.twse.com.tw/v1/opendata/t187ap03_L",
            headers=HTTP_HEADERS,
            timeout=20,
        )
        if resp.ok:
            for row in resp.json():
                code = str(row.get("公司代號", "")).strip()
                capital = _clean_number(row.get("實收資本額"))
                if code and capital and capital > 0:
                    shares[code] = capital / 10.0
            print(f"[TW] 成功取得 TWSE 發行股數（共 {len(shares)} 檔）")
    except Exception as exc:
        print(f"[TW] 取得 TWSE 發行股數失敗：{exc}")

    # 2. 上櫃公司基本資料
    try:
        resp = requests.get(
            "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O",
            headers=HTTP_HEADERS,
            timeout=20,
        )
        if resp.ok:
            tpex_cnt = 0
            for row in resp.json():
                code = str(row.get("SecuritiesCompanyCode", "") or row.get("公司代號", "")).strip()
                capital = _clean_number(row.get("PaidInCapital") or row.get("實收資本額"))
                if code and code not in shares and capital and capital > 0:
                    shares[code] = capital / 10.0
                    tpex_cnt += 1
            if tpex_cnt:
                print(f"[TW] 成功取得 TPEx 發行股數（共 {tpex_cnt} 檔）")
    except Exception as exc:
        print(f"[TW] 取得 TPEx 發行股數失敗：{exc}")

    return shares


def load_existing_kline(symbol: str, market: str) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    """讀取本地既有 K 線與籌碼歷史（供增量更新使用）。"""
    path = KLINE_DIR / f"{market}_{symbol}.json"
    if not path.exists():
        return pd.DataFrame(), []
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        kline_rows = payload.get("kline", [])
        chips_rows = payload.get("chips", [])
        df = pd.DataFrame(kline_rows) if kline_rows else pd.DataFrame()
        return df, chips_rows
    except Exception:
        return pd.DataFrame(), []


def _yf_ticker_for_tw(stock: dict[str, str]) -> str:
    """組合台股 yfinance 代碼（上市 .TW、上櫃 .TWO）。"""
    suffix = ".TWO" if stock.get("exchange") == "TPEX" else ".TW"
    return f"{stock['symbol']}{suffix}"


def _save_kline_cache(symbol: str, market: str, df: pd.DataFrame, old_chips: list[dict[str, Any]]) -> None:
    """每批抓取完成後即時寫入磁碟，支援中斷後續傳。"""
    KLINE_DIR.mkdir(parents=True, exist_ok=True)
    path = KLINE_DIR / f"{market}_{symbol}.json"
    records = [
        {
            "date": str(r.date),
            "open": round(float(r.open), 2),
            "high": round(float(r.high), 2),
            "low": round(float(r.low), 2),
            "close": round(float(r.close), 2),
            "volume": int(r.volume),
        }
        for r in df.itertuples(index=False)
    ]
    payload = {"kline": records, "chips": old_chips}
    path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def fetch_tw_klines_batch(
    universe: list[dict[str, str]],
    batch_size: int = 30,
) -> dict[str, pd.DataFrame]:
    """透過 yfinance 批次抓取台股近 3 年日 K 線（限制並發防 DNS 逾時，並支援斷點續傳）。"""
    results: dict[str, pd.DataFrame] = {}
    full_start = (datetime.now() - timedelta(days=HISTORY_CALENDAR_DAYS)).strftime("%Y-%m-%d")
    incr_start = (datetime.now() - timedelta(days=20)).strftime("%Y-%m-%d")

    need_full: list[dict[str, str]] = []
    need_incr: list[dict[str, str]] = []
    existing_map: dict[str, pd.DataFrame] = {}
    existing_chips_map: dict[str, list[dict[str, Any]]] = {}

    for stock in universe:
        df_old, old_chips = load_existing_kline(stock["symbol"], "TW")
        existing_chips_map[stock["symbol"]] = old_chips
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
            ticker_map = {_yf_ticker_for_tw(s): s["symbol"] for s in chunk}
            tickers = list(ticker_map.keys())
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
                        print(f"[TW] 批次 {batch_idx}/{total_batches} 抓取失敗：{exc}")

            if raw is None or raw.empty:
                continue

            single_mode = len(tickers) == 1
            batch_ok = 0
            for yf_sym, code in ticker_map.items():
                try:
                    sub = raw if single_mode else raw[yf_sym]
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
                    if code in existing_map:
                        merged = pd.concat([existing_map[code], df_new], ignore_index=True)
                    else:
                        merged = df_new
                    merged = (
                        merged.sort_values("date")
                        .drop_duplicates(subset=["date"], keep="last")
                        .tail(KEEP_TRADING_DAYS)
                        .reset_index(drop=True)
                    )
                    results[code] = merged
                    _save_kline_cache(code, "TW", merged, existing_chips_map.get(code, []))
                    batch_ok += 1
                except Exception:
                    continue

            done_cnt = min(i + batch_size, total)
            pct = (done_cnt / total) * 100
            print(f"[TW] {label} 批次 {batch_idx}/{total_batches}（{done_cnt}/{total} 檔，{pct:.1f}%，本批成功 {batch_ok} 檔）", flush=True)

            if i + batch_size < total:
                time.sleep(1.0)

    if need_full:
        print(f"[TW] 首次完整抓取 {len(need_full)} 檔近 3 年日 K（每批 {batch_size} 檔，支援斷點續傳）...", flush=True)
        _download_group(need_full, full_start, "完整抓取")
    if need_incr:
        print(f"[TW] 增量更新 {len(need_incr)} 檔最新日 K...", flush=True)
        _download_group(need_incr, incr_start, "增量更新")

    # 若增量抓取失敗，保留既有舊資料避免掉檔
    for code, df_old in existing_map.items():
        if code not in results and not df_old.empty:
            results[code] = df_old

    return results


def merge_chips_history(
    old_chips: list[dict[str, Any]],
    today_chip: dict[str, Any] | None,
    keep_days: int = 120,
) -> list[dict[str, Any]]:
    """將今日籌碼併入既有籌碼歷史並去重排序。"""
    by_date = {c["date"]: c for c in old_chips if "date" in c}
    if today_chip and "date" in today_chip:
        by_date[today_chip["date"]] = today_chip
    ordered = [by_date[d] for d in sorted(by_date.keys())]
    return ordered[-keep_days:]
