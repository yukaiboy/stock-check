"""Stock-Check 每日資料抓取、指標計算、選股、Agent Skill 會診與靜態輸出主管線。"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Any

# 確保可直接以 python backend/pipeline.py 執行
sys.path.insert(0, str(Path(__file__).resolve().parent))

from config import (
    DATA_DIR,
    FRONTEND_PUBLIC_DIR,
    GEMINI_MODEL,
    KLINE_DIR,
    SKILLS_DIR,
    TOP_AI_CANDIDATES_PER_MARKET,
)
from dynamic_chip import compute_dynamic_chip
from fetch_tw import (
    fetch_tw_fundamentals,
    fetch_tw_institutional_history,
    fetch_tw_institutional_today,
    fetch_tw_klines_batch,
    fetch_tw_shares_outstanding,
    get_tw_universe,
    load_existing_kline,
    merge_chips_history,
)
from fetch_us import (
    fetch_market_indices,
    fetch_us_fundamentals_for_symbols,
    fetch_us_klines_batch,
    get_us_universe,
)
from indicators import compute_indicators, extract_latest_snapshot
from news import fetch_stock_news
from notifier import notify_all
from screener import STRATEGIES, screen_candidates
from skill_runner import batch_analyze_candidates, load_skills

TW_TZ = timezone(timedelta(hours=8))


def _write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def _load_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def _df_to_kline_records(df) -> list[dict[str, Any]]:
    """將 K 線 DataFrame 轉為輕量化 JSON 陣列（供 TradingView Lightweight Charts 讀取）。"""
    records = []
    for row in df.itertuples(index=False):
        records.append(
            {
                "date": str(row.date),
                "open": round(float(row.open), 2),
                "high": round(float(row.high), 2),
                "low": round(float(row.low), 2),
                "close": round(float(row.close), 2),
                "volume": int(row.volume),
            }
        )
    return records


def _compute_market_regime(
    indices_summaries: list[dict[str, Any]],
    benchmarks: dict[str, list[dict[str, Any]]],
) -> dict[str, Any]:
    """從加權指數與 VIX 計算當下大盤環境濾網（加權是否低於 MA20、VIX 最新值）。"""
    tw_below_ma20 = False
    tw_series = benchmarks.get("TW") or []
    if len(tw_series) >= 20:
        recent_20 = [float(p["close"]) for p in tw_series[-20:] if p.get("close") is not None]
        if len(recent_20) == 20:
            ma20 = sum(recent_20) / 20.0
            tw_below_ma20 = recent_20[-1] < ma20

    vix_close: float | None = None
    for idx in indices_summaries:
        if idx.get("id") == "VIX" and idx.get("close") is not None:
            vix_close = float(idx["close"])
            break

    return {
        "tw_below_ma20": tw_below_ma20,
        "vix_close": vix_close,
    }


def run_market(
    market: str,
    skills: list[dict[str, Any]],
    demo: bool = False,
    skip_ai: bool = False,
    top_n: int = TOP_AI_CANDIDATES_PER_MARKET,
    market_regime: dict[str, Any] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """執行單一市場（TW 或 US）完整管線，回傳 (全市場快照, 每日精選會診清單)。"""
    print(f"\n================ 開始處理 {market} 市場 (demo={demo}) ================")
    if market == "TW":
        universe = get_tw_universe(demo=demo)
        print(f"[TW] 取得標的數：{len(universe)}")
        kline_map = fetch_tw_klines_batch(universe)
        _, sample_chips = load_existing_kline("2330", "TW")
        if len(sample_chips) < 20 and not demo:
            hist_chips_map = fetch_tw_institutional_history(target_days=60)
            today_chips_map = {}
        else:
            hist_chips_map = {}
            today_chips_map = fetch_tw_institutional_today()
        fundamentals_map = fetch_tw_fundamentals()
        shares_map = fetch_tw_shares_outstanding()
    else:
        universe = get_us_universe(demo=demo)
        print(f"[US] 取得標的數：{len(universe)}")
        kline_map = fetch_us_klines_batch(universe)
        hist_chips_map = {}
        today_chips_map = {}
        fundamentals_map = {}
        shares_map = {}

    snapshots: list[dict[str, Any]] = []
    chips_store: dict[str, list[dict[str, Any]]] = {}
    kline_records_store: dict[str, list[dict[str, Any]]] = {}
    chip_profile_store: dict[str, list[dict[str, Any]]] = {}

    for stock in universe:
        sym = stock["symbol"]
        df_raw = kline_map.get(sym)
        if df_raw is None or len(df_raw) < 10:
            continue

        df_ind = compute_indicators(df_raw)
        dc_metrics, dc_profile = compute_dynamic_chip(
            df_ind, shares_outstanding=shares_map.get(sym)
        )

        chips_history: list[dict[str, Any]] = []
        if market == "TW":
            _, old_chips = load_existing_kline(sym, "TW")
            if sym in hist_chips_map:
                by_d = {c["date"]: c for c in old_chips if "date" in c}
                for c in hist_chips_map[sym]:
                    by_d[c["date"]] = c
                chips_history = [by_d[d] for d in sorted(by_d.keys())][-120:]
            else:
                chips_history = merge_chips_history(old_chips, today_chips_map.get(sym))
            chips_store[sym] = chips_history

        snap = extract_latest_snapshot(
            symbol=sym,
            name=stock["name"],
            market=market,
            sector=stock.get("sector", ""),
            df=df_ind,
            chips_history=chips_history,
            fundamentals=fundamentals_map.get(sym),
            dynamic_chip=dc_metrics,
        )
        if snap:
            snapshots.append(snap)
            kline_records_store[sym] = _df_to_kline_records(df_ind)
            chip_profile_store[sym] = dc_profile

    print(f"[{market}] 成功計算指標標的數：{len(snapshots)}")

    # 量化初篩
    effective_top = min(top_n, 8 if demo else top_n)
    enriched_all, candidates = screen_candidates(snapshots, top_n=effective_top)

    # 若專案根目錄存在 watchlist.json 或環境變數 WATCHLIST_SYMBOLS，強制將最愛股併入每日 AI 會診名單
    forced_keys: set[str] = set()
    wl_file = Path(__file__).resolve().parent.parent / "watchlist.json"
    if wl_file.exists():
        try:
            loaded_wl = json.loads(wl_file.read_text(encoding="utf-8"))
            if isinstance(loaded_wl, list):
                forced_keys.update(str(x).strip().upper() for x in loaded_wl)
        except Exception:
            pass
    env_wl = os.getenv("WATCHLIST_SYMBOLS", "").strip()
    if env_wl:
        forced_keys.update(x.strip().upper() for x in env_wl.split(",") if x.strip())

    if forced_keys:
        cand_syms = {c["symbol"] for c in candidates}
        for item in enriched_all:
            key = f"{market}_{item['symbol']}".upper()
            if (key in forced_keys or item["symbol"].upper() in forced_keys) and item["symbol"] not in cand_syms:
                candidates.append(item)
                cand_syms.add(item["symbol"])

    print(f"[{market}] 量化初篩＋最愛必算候選股數：{len(candidates)}")

    # 美股針對候選股補抓免費基本面估值（避免抓 600 檔太慢被限流）
    if market == "US" and candidates:
        us_fund = fetch_us_fundamentals_for_symbols([c["symbol"] for c in candidates])
        for c in candidates:
            f = us_fund.get(c["symbol"])
            if f:
                c.update(f)
        for item in enriched_all:
            f = us_fund.get(item["symbol"])
            if f:
                item.update(f)

    # 為候選股抓取免費近期新聞
    news_map: dict[str, list[dict[str, str]]] = {}
    for cand in candidates:
        news_map[cand["symbol"]] = fetch_stock_news(
            symbol=cand["symbol"],
            name=cand["name"],
            market=market,
            max_items=5,
        )

    # 多專科 Agent Skill 會診
    picks = batch_analyze_candidates(
        candidates=candidates,
        news_map=news_map,
        skills=skills,
        skip_ai=skip_ai,
        market_regime=market_regime,
    )
    picks_by_sym = {p["symbol"]: p for p in picks}

    # 將會診分數同步回全市場總表，方便篩選器也能看到最新 AI 評分
    for item in enriched_all:
        p = picks_by_sym.get(item["symbol"])
        if p and p.get("ai_analysis"):
            item["ai_score"] = p["ai_analysis"].get("overall_score")
            item["ai_signal"] = p["ai_analysis"].get("signal")

    # 寫出個股 3 年日 K 線 ＋ 籌碼 ＋ 最新會診 JSON
    KLINE_DIR.mkdir(parents=True, exist_ok=True)
    for item in enriched_all:
        sym = item["symbol"]
        pick_info = picks_by_sym.get(sym)
        detail_payload = {
            "snapshot": item,
            "kline": kline_records_store.get(sym, []),
            "chips": chips_store.get(sym, []),
            "chip_profile": chip_profile_store.get(sym, []),
            "news": pick_info.get("news", []) if pick_info else [],
            "ai_analysis": pick_info.get("ai_analysis") if pick_info else None,
        }
        _write_json(KLINE_DIR / f"{market}_{sym}.json", detail_payload)

    return enriched_all, picks


def sync_to_frontend() -> None:
    """將靜態資料與 skills/ 同步到 frontend/public/ 供本機開發與 Vite 打包使用。"""
    target_data = FRONTEND_PUBLIC_DIR / "data"
    target_skills = FRONTEND_PUBLIC_DIR / "skills"

    if target_data.exists():
        shutil.rmtree(target_data)
    shutil.copytree(DATA_DIR, target_data)

    if target_skills.exists():
        shutil.rmtree(target_skills)
    if SKILLS_DIR.exists():
        shutil.copytree(SKILLS_DIR, target_skills)

    print(f"[Pipeline] 已同步資料與 Skills 至 {FRONTEND_PUBLIC_DIR}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Stock-Check 盤後分析與 Agent Skill 選股管線")
    parser.add_argument("--market", choices=["tw", "us", "all"], default="all", help="執行市場")
    parser.add_argument("--demo", action="store_true", help="快速測試模式（僅抓台美股各 12 檔代表股）")
    parser.add_argument("--skip-ai", action="store_true", help="略過 Gemini API，使用規則引擎降級評估")
    parser.add_argument("--notify", action="store_true", help="完成後發送 Telegram / Discord 推播")
    parser.add_argument("--sync-frontend", action="store_true", help="將產出同步至 frontend/public")
    args = parser.parse_args()

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    now_str = datetime.now(TW_TZ).strftime("%Y-%m-%d %H:%M:%S (UTC+8)")

    # 1. 載入標準 Agent Skills 並輸出 manifest
    skills = load_skills()
    print(f"[Pipeline] 已載入 {len(skills)} 個專科 Agent Skills：{[s['id'] for s in skills]}")
    _write_json(DATA_DIR / "skills_manifest.json", {"skills": skills})

    # 2. 先更新 9 大台美重要指數與大盤基準走勢，供風控師大盤濾網使用
    existing_benchmarks = _load_json(DATA_DIR / "benchmarks.json", {"TW": [], "US": []})
    existing_indices = _load_json(DATA_DIR / "indices.json", [])
    indices_summaries, new_benchmarks = fetch_market_indices()
    if indices_summaries:
        _write_json(DATA_DIR / "indices.json", indices_summaries)
    else:
        indices_summaries = existing_indices
    for mkt in ("TW", "US"):
        if new_benchmarks.get(mkt):
            existing_benchmarks[mkt] = new_benchmarks[mkt]
    _write_json(DATA_DIR / "benchmarks.json", existing_benchmarks)
    market_regime = _compute_market_regime(indices_summaries, existing_benchmarks)
    print(f"[Pipeline] 大盤濾網狀態：{market_regime}")

    # 3. 讀取既有資料（讓單獨跑 tw 或 us 排程時，不會覆蓋另一個市場的資料）
    existing_screener: list[dict[str, Any]] = _load_json(DATA_DIR / "screener.json", [])
    existing_picks: dict[str, Any] = _load_json(DATA_DIR / "daily_picks.json", {"TW": [], "US": []})
    existing_meta: dict[str, Any] = _load_json(DATA_DIR / "meta.json", {})

    markets_to_run = ["TW", "US"] if args.market == "all" else [args.market.upper()]
    screener_by_key = {f"{s['market']}_{s['symbol']}": s for s in existing_screener}
    market_updated = dict(existing_meta.get("market_updated", {}))
    app_url = os.getenv("APP_PUBLIC_URL", "")

    for mkt in markets_to_run:
        # 清除同市場舊清單再寫入新清單
        screener_by_key = {k: v for k, v in screener_by_key.items() if not k.startswith(f"{mkt}_")}
        snapshots, picks = run_market(
            mkt, skills, demo=args.demo, skip_ai=args.skip_ai, market_regime=market_regime
        )
        for s in snapshots:
            screener_by_key[f"{s['market']}_{s['symbol']}"] = s
        existing_picks[mkt] = picks
        market_updated[mkt] = now_str

        if args.notify:
            bearish_alerts = sorted(
                [
                    s
                    for s in snapshots
                    if s.get("volume", 0) >= 300_000
                    and (
                        s.get("chip_stage") == "distribution"
                        or s.get("ma_alignment") == "bearish"
                    )
                ],
                key=lambda x: (
                    1 if x.get("chip_stage") == "distribution" else 0,
                    -(x.get("pct_1d") or 0),
                ),
                reverse=True,
            )[:3]
            notify_all(
                mkt,
                now_str,
                picks,
                app_url=app_url,
                market_regime=market_regime,
                bearish_alerts=bearish_alerts,
            )

    all_screener = sorted(
        screener_by_key.values(),
        key=lambda x: (x.get("ai_score") or 0, x.get("quant_score") or 0),
        reverse=True,
    )

    meta = {
        "updated_at": now_str,
        "market_updated": market_updated,
        "counts": {
            "TW": sum(1 for s in all_screener if s["market"] == "TW"),
            "US": sum(1 for s in all_screener if s["market"] == "US"),
            "total": len(all_screener),
        },
        "strategies": STRATEGIES,
        "default_gemini_model": GEMINI_MODEL,
        "demo_mode": args.demo,
    }

    _write_json(DATA_DIR / "screener.json", all_screener)
    _write_json(DATA_DIR / "daily_picks.json", existing_picks)
    _write_json(DATA_DIR / "meta.json", meta)

    print(f"\n[Pipeline] 完成！總計 {meta['counts']['total']} 檔（TW: {meta['counts']['TW']}, US: {meta['counts']['US']}）")

    if args.sync_frontend:
        sync_to_frontend()


if __name__ == "__main__":
    main()
