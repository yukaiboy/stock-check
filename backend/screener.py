"""Python 量化初篩策略模組：從全市場濾出值得進入 Agent Skill 深度會診的候選名單。"""

from __future__ import annotations

from typing import Any

# 預設策略定義（前端也會顯示這些策略說明）
STRATEGIES = [
    {
        "id": "bullish_breakout",
        "name": "多頭突破攻擊",
        "description": "均線多頭排列，且突破 20 日高點或 MACD 黃金交叉並伴隨量能放大。",
    },
    {
        "id": "oversold_rebound",
        "name": "低檔轉折反彈",
        "description": "RSI 偏低或 KD 低檔黃金交叉，且站回 5 日線出現止跌契機。",
    },
    {
        "id": "inst_accumulation",
        "name": "法人籌碼認養",
        "description": "台股外資或投信連續買超，或三大法人同步大買且股價站穩月線。",
    },
    {
        "id": "momentum_trend",
        "name": "強勢趨勢動能",
        "description": "收盤價站穩月季線之上，近 20 日漲幅正向且乖離未過熱，RSI 處於健康多頭區。",
    },
    {
        "id": "dynamic_chip_accum",
        "name": "動態籌碼吸籌初篩",
        "description": "90% 動態籌碼集中度 < 10%、獲利盤 70%～90% 且近 30 日漲幅 <= 20%，或出現 VWMA(5/13/34) 粘合穿透突破。",
    },
    {
        "id": "multi_timeframe_resonance",
        "name": "多週期三屏共振回踩",
        "description": "月 K 戰略多頭 ＋ 週 K 縮量良性回踩就位 ＋ 日 K 止跌二次確認觸發，大週期借空間、小週期控風險。",
    },
]


def evaluate_stock_strategies(snap: dict[str, Any]) -> tuple[list[str], int]:
    """檢查單檔個股符合哪些預設策略，並回傳 (命中策略名稱清單, 量化初篩分數 0~100)。"""
    matched: list[str] = []
    score = 40.0

    close = snap.get("close") or 0
    ma5 = snap.get("ma5")
    ma20 = snap.get("ma20")
    ma60 = snap.get("ma60")
    rsi = snap.get("rsi14")
    k9 = snap.get("k9")
    vol_ratio = snap.get("vol_ratio") or 0
    bias20 = snap.get("bias20") or 0
    pct_1d = snap.get("pct_1d") or 0
    pct_20d = snap.get("pct_20d") or 0
    volume = snap.get("volume") or 0

    # 基本流動性濾網（避免選出成交量極低的殭屍股）
    min_vol = 300_000 if snap.get("market") == "TW" else 200_000
    if volume < min_vol:
        return [], 10

    # 策略 1：多頭突破攻擊
    if (
        snap.get("ma_alignment") == "bullish"
        and (snap.get("breakout_20d") or snap.get("macd_golden_cross"))
        and vol_ratio >= 1.2
    ):
        matched.append("多頭突破攻擊")
        score += 22

    # 策略 2：低檔轉折反彈
    if (
        ((rsi is not None and rsi <= 42) or (k9 is not None and k9 <= 35))
        and (snap.get("kd_golden_cross") or (ma5 is not None and close >= ma5 and pct_1d > 0))
    ):
        matched.append("低檔轉折反彈")
        score += 18

    # 策略 3：法人籌碼認養（台股專屬）
    if snap.get("market") == "TW":
        f_streak = snap.get("foreign_streak") or 0
        t_streak = snap.get("trust_streak") or 0
        inst_total = snap.get("inst_total") or 0
        if (
            (t_streak >= 2 or f_streak >= 3 or (inst_total >= 500 and (snap.get("trust_net") or 0) > 0))
            and (ma20 is None or close >= ma20 * 0.98)
        ):
            matched.append("法人籌碼認養")
            score += 20

    # 策略 4：強勢趨勢動能
    if (
        ma20 is not None
        and ma60 is not None
        and close > ma20 > ma60
        and rsi is not None
        and 50 <= rsi <= 72
        and 0 <= bias20 <= 10
        and pct_20d > 2
    ):
        matched.append("強勢趨勢動能")
        score += 16

    # 策略 5：動態籌碼吸籌初篩（依據換手衰減動態籌碼與 VWMA 5/13/34）
    chip_conc = snap.get("chip_conc_90")
    winner_ratio = snap.get("winner_ratio")
    pct_30d = snap.get("pct_30d")
    avg_tr = snap.get("avg_turnover_60d") or 0
    if (
        (
            chip_conc is not None
            and chip_conc < 10.0
            and winner_ratio is not None
            and 70.0 <= winner_ratio <= 92.0
            and (pct_30d is None or pct_30d <= 20.0)
            and avg_tr >= 0.5
        )
        or (snap.get("vwma_breakout") and chip_conc is not None and chip_conc <= 12.0)
    ):
        matched.append("動態籌碼吸籌初篩")
        score += 20

    if snap.get("chip_stage") == "distribution":
        score -= 18  # 高位雙峰/放量低穿透率派發警戒扣分

    # 策略 6：多週期三屏共振回踩（月 K 多頭 ＋ 週 K 良性回踩 ＋ 日 K 企穩觸發）
    if (
        snap.get("mtf_resonance") == "bull_resonance"
        or (
            snap.get("mtf_month_trend") == "bull"
            and snap.get("mtf_week_state") == "pullback_ready"
            and (snap.get("mtf_score") or 0) >= 75
        )
    ):
        matched.append("多週期三屏共振回踩")
        score += 20

    # 細部加減分（用於同策略內排序）
    if snap.get("ma_alignment") == "bullish":
        score += 8
    elif snap.get("ma_alignment") == "bearish":
        score -= 15

    if snap.get("macd_golden_cross"):
        score += 6
    if snap.get("kd_golden_cross") and (k9 is not None and k9 < 55):
        score += 5
    if 1.3 <= vol_ratio <= 3.0 and pct_1d > 0:
        score += 5
    if bias20 > 15:
        score -= 10  # 短線過熱扣分

    final_score = int(max(0, min(100, round(score))))
    return matched, final_score


def screen_candidates(
    snapshots: list[dict[str, Any]],
    top_n: int = 15,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """對全市場快照加上策略標籤與量化分數，回傳 (全部更新後快照, 前 N 檔候選股)。"""
    enriched: list[dict[str, Any]] = []
    for snap in snapshots:
        matched, q_score = evaluate_stock_strategies(snap)
        item = dict(snap)
        item["matched_strategies"] = matched
        item["quant_score"] = q_score
        enriched.append(item)

    # 優先挑選至少命中一個策略的標的，再依量化分數與量比排序
    candidates = [s for s in enriched if s["matched_strategies"]]
    if len(candidates) < top_n:
        # 若命中數不足 top_n，從高分未命中標的補足，確保每日精選有內容
        rest = [s for s in enriched if not s["matched_strategies"]]
        rest.sort(key=lambda x: (x["quant_score"], x.get("vol_ratio") or 0), reverse=True)
        candidates.extend(rest[: max(0, top_n - len(candidates))])

    candidates.sort(
        key=lambda x: (len(x["matched_strategies"]), x["quant_score"], x.get("vol_ratio") or 0),
        reverse=True,
    )
    return enriched, candidates[:top_n]
