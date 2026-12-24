"""動態籌碼分布（幾何換手衰減 CYQ）、90% 集中度、籌碼穿透率與 VWMA(5/13/34) 計算引擎。"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd


def _calc_vwma(close: np.ndarray, volume: np.ndarray, period: int) -> float | None:
    """計算最後一日的成交量加權移動平均線 VWMA(period)。"""
    if len(close) < period:
        return None
    c = close[-period:]
    v = volume[-period:]
    v_sum = float(np.sum(v))
    if v_sum <= 0:
        return round(float(np.mean(c)), 2)
    return round(float(np.sum(c * v) / v_sum), 2)


def compute_dynamic_chip(
    df: pd.DataFrame,
    shares_outstanding: float | None = None,
    lookback_days: int = 260,
    n_bins: int = 48,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """
    對單檔日 K DataFrame 執行換手衰減動態籌碼分布計算。
    回傳: (摘要指標字典, 供前端繪製橫向籌碼峰的分布陣列)
    """
    empty_metrics: dict[str, Any] = {
        "chip_conc_90": None,
        "winner_ratio": None,
        "turnover_rate": None,
        "avg_turnover_60d": None,
        "decay_k": 1.0,
        "penetration_ratio": None,
        "pct_30d": None,
        "vwma5": None,
        "vwma13": None,
        "vwma34": None,
        "vwma_breakout": False,
        "chip_stage": "neutral",
        "turnover_estimated": True,
    }
    if df.empty or len(df) < 20:
        return empty_metrics, []

    sub = df.tail(lookback_days).reset_index(drop=True)
    close = sub["close"].astype(float).to_numpy()
    high = sub["high"].astype(float).to_numpy()
    low = sub["low"].astype(float).to_numpy()
    volume = np.maximum(0.0, sub["volume"].astype(float).to_numpy())

    last_close = float(close[-1])
    prev_close = float(close[-2]) if len(close) >= 2 else last_close
    pct_1d = ((last_close - prev_close) / prev_close * 100.0) if prev_close > 0 else 0.0
    pct_30d = (
        round(((last_close - float(close[-31])) / float(close[-31])) * 100.0, 2)
        if len(close) >= 31 and close[-31] > 0
        else None
    )

    # 1. 計算每日換手率（優先使用真實發行股數，缺漏時以 60 日均量對應基準 1.5% 估算）
    avg_vol_60 = float(np.mean(volume[-60:])) if len(volume) >= 5 else 0.0
    turnover_estimated = False
    if shares_outstanding and shares_outstanding > 0:
        effective_shares = float(shares_outstanding)
    else:
        turnover_estimated = True
        effective_shares = (avg_vol_60 / 0.015) if avg_vol_60 > 0 else 1.0

    tr_ratio = np.clip(volume / effective_shares, 0.0, 0.95)
    tr_pct = tr_ratio * 100.0
    turnover_today = float(tr_pct[-1])
    avg_turnover_60d = float(np.mean(tr_pct[-60:]))

    # 2. 依 60 日均換手率自動分檔「歷史換手衰減係數 k」
    if avg_turnover_60d >= 3.0:
        decay_k = 1.3
    elif avg_turnover_60d <= 0.8:
        decay_k = 0.85
    else:
        decay_k = 1.0

    # 3. 幾何換手衰減籌碼分布遞推
    p_min = float(np.min(low))
    p_max = float(np.max(high))
    if p_max <= p_min or p_min <= 0:
        return empty_metrics, []

    edges = np.linspace(p_min, p_max, n_bins + 1)
    centers = 0.5 * (edges[:-1] + edges[1:])
    dist = np.zeros(n_bins, dtype=np.float64)

    for i in range(len(sub)):
        tr_i = float(tr_ratio[i])
        if tr_i <= 0:
            continue

        # 舊籌碼幾何衰減
        eff_decay = min(0.95, decay_k * tr_i)
        dist *= (1.0 - eff_decay)

        # 當日新成交籌碼以三角分布注入 [low_i, high_i]，重心在 (H + L + 2C) / 4
        lo_i = float(low[i])
        hi_i = float(high[i])
        cl_i = float(close[i])
        typical = (hi_i + lo_i + 2.0 * cl_i) / 4.0

        if hi_i <= lo_i + 1e-9:
            idx = int(np.clip(np.searchsorted(edges, cl_i) - 1, 0, n_bins - 1))
            dist[idx] += eff_decay
        else:
            mask = (centers >= lo_i) & (centers <= hi_i)
            if not np.any(mask):
                idx = int(np.clip(np.searchsorted(edges, typical) - 1, 0, n_bins - 1))
                dist[idx] += eff_decay
            else:
                pts = centers[mask]
                half_span = max(hi_i - typical, typical - lo_i, 1e-6)
                weights = np.maximum(0.1, 1.0 - np.abs(pts - typical) / half_span)
                weights /= np.sum(weights)
                dist[mask] += eff_decay * weights

    total_mass = float(np.sum(dist))
    if total_mass <= 0:
        return empty_metrics, []
    dist /= total_mass

    # 4. 計算 90% 籌碼集中度（5% 與 95% 分位數價位）與獲利盤比例
    cdf = np.cumsum(dist)
    idx_05 = int(np.searchsorted(cdf, 0.05))
    idx_95 = int(np.searchsorted(cdf, 0.95))
    p05 = float(centers[min(idx_05, n_bins - 1)])
    p95 = float(centers[min(idx_95, n_bins - 1)])
    chip_conc_90 = round(((p95 - p05) / (p95 + p05)) * 100.0, 2) if (p95 + p05) > 0 else None

    winner_ratio = round(float(np.sum(dist[centers <= last_close])) * 100.0, 1)

    # 5. 籌碼穿透率 = 當日漲跌幅(%) / 當日換手率(%)
    penetration_ratio = (
        round(pct_1d / turnover_today, 2) if turnover_today >= 0.05 else None
    )

    # 6. VWMA (5, 13, 34) 粘合突破判斷
    vwma5 = _calc_vwma(close, volume, 5)
    vwma13 = _calc_vwma(close, volume, 13)
    vwma34 = _calc_vwma(close, volume, 34)
    vwma_breakout = False
    if vwma5 and vwma13 and vwma34:
        v_max = max(vwma5, vwma13, vwma34)
        v_min = min(vwma5, vwma13, vwma34)
        spread_pct = ((v_max - v_min) / v_min) * 100.0 if v_min > 0 else 99.0
        # 三線粘合（差距 <= 4.5%）且股價收在三線之上並收紅
        if spread_pct <= 4.5 and last_close >= v_max and pct_1d > 0:
            vwma_breakout = True

    # 7. 主力階段判讀（吸籌 / 真突破 / 高位派發警戒 / 中性）
    low60 = float(np.min(low[-60:])) if len(low) >= 20 else p_min
    gain_from_low60 = ((last_close - low60) / low60) * 100.0 if low60 > 0 else 0.0

    chip_stage = "neutral"
    if (
        gain_from_low60 >= 35.0
        and turnover_today >= 10.0
        and (penetration_ratio is not None and penetration_ratio < 1.0)
    ):
        chip_stage = "distribution"
    elif (
        chip_conc_90 is not None
        and chip_conc_90 <= 12.0
        and pct_1d > 1.0
        and ((penetration_ratio is not None and penetration_ratio >= 3.0) or vwma_breakout)
    ):
        chip_stage = "breakout"
    elif (
        chip_conc_90 is not None
        and chip_conc_90 < 10.0
        and 70.0 <= winner_ratio <= 92.0
        and (pct_30d is None or pct_30d <= 20.0)
        and avg_turnover_60d >= 0.5
    ):
        chip_stage = "accumulation"

    # 8. 輸出輕量橫向籌碼峰資料（供前端繪製）
    max_w = float(np.max(dist)) if np.max(dist) > 0 else 1.0
    profile = [
        {
            "price": round(float(centers[i]), 2),
            "pct": round(float(dist[i]) * 100.0, 2),
            "norm": round(float(dist[i] / max_w) * 100.0, 1),
            "profit": bool(centers[i] <= last_close),
        }
        for i in range(n_bins)
        if dist[i] >= 0.002
    ]

    metrics = {
        "chip_conc_90": chip_conc_90,
        "winner_ratio": winner_ratio,
        "turnover_rate": round(turnover_today, 2),
        "avg_turnover_60d": round(avg_turnover_60d, 2),
        "decay_k": decay_k,
        "penetration_ratio": penetration_ratio,
        "pct_30d": pct_30d,
        "vwma5": vwma5,
        "vwma13": vwma13,
        "vwma34": vwma34,
        "vwma_breakout": vwma_breakout,
        "chip_stage": chip_stage,
        "turnover_estimated": turnover_estimated,
    }
    return metrics, profile
