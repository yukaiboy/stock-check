"""技術指標與籌碼統計計算模組（純 pandas/numpy 實作，確保跨平台零編譯相依）。"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd


def _safe_float(val: Any, digits: int = 2) -> float | None:
    """安全轉換為有限浮點數，NaN/Inf 轉為 None。"""
    if val is None or pd.isna(val):
        return None
    f = float(val)
    if not np.isfinite(f):
        return None
    return round(f, digits)


def compute_indicators(df: pd.DataFrame) -> pd.DataFrame:
    """對標準日 K DataFrame（含 date, open, high, low, close, volume）計算常用技術指標。"""
    if df.empty:
        return df

    out = df.copy()
    out = out.sort_values("date").drop_duplicates(subset=["date"], keep="last").reset_index(drop=True)

    close = out["close"].astype(float)
    high = out["high"].astype(float)
    low = out["low"].astype(float)
    volume = out["volume"].astype(float)

    # 1. 均線（MA5 / MA10 / MA20 / MA60 / MA120）
    for period in (5, 10, 20, 60, 120):
        out[f"ma{period}"] = close.rolling(window=period, min_periods=period).mean()

    # 2. 漲跌幅（1日 / 5日 / 20日）與 MA20 乖離率
    out["pct_1d"] = close.pct_change(1) * 100.0
    out["pct_5d"] = close.pct_change(5) * 100.0
    out["pct_20d"] = close.pct_change(20) * 100.0
    out["bias20"] = ((close - out["ma20"]) / out["ma20"]) * 100.0

    # 3. 成交量均量與量能比（20日）
    out["vol_ma20"] = volume.rolling(window=20, min_periods=5).mean()
    out["vol_ratio"] = np.where(out["vol_ma20"] > 0, volume / out["vol_ma20"], np.nan)

    # 4. RSI (14) - Wilder's Smoothing
    delta = close.diff()
    gain = delta.clip(lower=0.0)
    loss = -delta.clip(upper=0.0)
    avg_gain = gain.ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()
    avg_loss = loss.ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()
    rs = np.where(avg_loss == 0, np.where(avg_gain > 0, 100.0, 0.0), avg_gain / avg_loss)
    out["rsi14"] = 100.0 - (100.0 / (1.0 + rs))

    # 5. MACD (12, 26, 9)
    ema12 = close.ewm(span=12, adjust=False).mean()
    ema26 = close.ewm(span=26, adjust=False).mean()
    out["macd_dif"] = ema12 - ema26
    out["macd_dea"] = out["macd_dif"].ewm(span=9, adjust=False).mean()
    out["macd_hist"] = out["macd_dif"] - out["macd_dea"]

    # 6. KD (9, 3, 3) - 台灣股市慣用 RSV + 1/3 平滑
    low9 = low.rolling(window=9, min_periods=9).min()
    high9 = high.rolling(window=9, min_periods=9).max()
    denom = (high9 - low9).replace(0, np.nan)
    rsv = ((close - low9) / denom) * 100.0
    k_vals = np.full(len(out), np.nan)
    d_vals = np.full(len(out), np.nan)
    prev_k = 50.0
    prev_d = 50.0
    for idx, r in enumerate(rsv):
        if pd.isna(r):
            continue
        prev_k = (2.0 / 3.0) * prev_k + (1.0 / 3.0) * float(r)
        prev_d = (2.0 / 3.0) * prev_d + (1.0 / 3.0) * prev_k
        k_vals[idx] = prev_k
        d_vals[idx] = prev_d
    out["k9"] = k_vals
    out["d9"] = d_vals

    # 7. 布林通道 (20, 2)
    std20 = close.rolling(window=20, min_periods=20).std()
    out["bb_upper"] = out["ma20"] + 2.0 * std20
    out["bb_lower"] = out["ma20"] - 2.0 * std20

    # 8. 區間高低點（用於突破與支撐壓力參考）
    out["high20"] = high.rolling(window=20, min_periods=10).max()
    out["low20"] = low.rolling(window=20, min_periods=10).min()
    out["high60"] = high.rolling(window=60, min_periods=20).max()
    out["low60"] = low.rolling(window=60, min_periods=20).min()

    return out


def compute_consecutive_buy_days(values: list[float | int | None]) -> int:
    """計算最後連續買超天數（正數代表連買幾天，負數代表連賣幾天）。"""
    clean = [v for v in values if v is not None]
    if not clean:
        return 0
    last = clean[-1]
    if last == 0:
        return 0
    direction = 1 if last > 0 else -1
    streak = 0
    for v in reversed(clean):
        if (direction > 0 and v > 0) or (direction < 0 and v < 0):
            streak += 1
        else:
            break
    return streak * direction


def compute_multi_timeframe_signals(df: pd.DataFrame) -> dict[str, Any]:
    """依 3 年日 K 重取樣計算波段三屏（月 K 戰略 → 週 K 戰役 → 日 K 戰術）多週期共振指標。"""
    if df.empty or len(df) < 30:
        return {
            "mtf_month_trend": "neutral",
            "mtf_week_state": "neutral",
            "mtf_day_trigger": "neutral",
            "mtf_resonance": "conflict",
            "mtf_score": 55,
            "mtf_stop_price": None,
        }

    work = df[["date", "open", "high", "low", "close", "volume"]].copy()
    work["dt"] = pd.to_datetime(work["date"], errors="coerce")
    work = work.dropna(subset=["dt"]).set_index("dt").sort_index()
    if len(work) < 30:
        return {
            "mtf_month_trend": "neutral",
            "mtf_week_state": "neutral",
            "mtf_day_trigger": "neutral",
            "mtf_resonance": "conflict",
            "mtf_score": 55,
            "mtf_stop_price": None,
        }

    # 1. 戰略層（月 K：定趨勢）
    monthly = work.resample("ME").agg(
        {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
    ).dropna(subset=["close"])
    m_trend = "neutral"
    if len(monthly) >= 6:
        m_close = float(monthly["close"].iloc[-1])
        m_ma5 = float(monthly["close"].tail(5).mean())
        m_ma10 = float(monthly["close"].tail(min(10, len(monthly))).mean())
        if m_close > m_ma5 and m_ma5 >= m_ma10 * 0.99:
            m_trend = "bull"
        elif m_close < m_ma5 and m_ma5 < m_ma10:
            m_trend = "bear"

    # 2. 戰役層（週 K：等良性回踩、戒加速追高）
    weekly = work.resample("W-FRI").agg(
        {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
    ).dropna(subset=["close"])
    w_state = "neutral"
    if len(weekly) >= 12:
        w_close = float(weekly["close"].iloc[-1])
        w_ma5 = float(weekly["close"].tail(5).mean())
        w_ma10 = float(weekly["close"].tail(10).mean())
        w_ma20 = float(weekly["close"].tail(min(20, len(weekly))).mean())
        w_bias5 = ((w_close - w_ma5) / w_ma5 * 100.0) if w_ma5 > 0 else 0.0
        w_bias10 = ((w_close - w_ma10) / w_ma10 * 100.0) if w_ma10 > 0 else 0.0
        w_vol = float(weekly["volume"].iloc[-1])
        w_vma5 = float(weekly["volume"].tail(5).mean())

        if w_close < w_ma20 and w_ma5 < w_ma20:
            w_state = "weak"
        elif w_bias5 > 8.0 or w_bias10 > 14.0:
            w_state = "overextended"
        elif (w_close >= w_ma20 * 0.98 or w_ma5 >= w_ma20) and -3.5 <= w_bias5 <= 4.5 and (w_vma5 <= 0 or w_vol <= w_vma5 * 1.45):
            w_state = "pullback_ready"

    # 3. 戰術層（日 K：見證衰竭 → 異動 → 二次確認）
    recent5 = work.tail(5)
    last_row = work.iloc[-1]
    prev_row = work.iloc[-2]
    d_close = float(last_row["close"])
    d_open = float(last_row["open"])
    d_prev_close = float(prev_row["close"])
    d_low5 = float(recent5["low"].min())
    d_prev4_low = float(work.iloc[-5:-1]["low"].min()) if len(work) >= 5 else d_low5
    d_vol = float(last_row["volume"])
    d_vma20 = float(work["volume"].tail(20).mean())
    d_ma5 = float(work["close"].tail(5).mean())

    d_trigger = "neutral"
    not_new_low = float(last_row["low"]) >= d_prev4_low * 0.995
    is_bull_candle = d_close > d_open and d_close > d_prev_close
    if is_bull_candle and not_new_low and d_close >= d_ma5 * 0.995:
        d_trigger = "trigger_bull"
    elif d_close < d_prev4_low and d_close < d_ma5:
        d_trigger = "breakdown"
    elif m_trend == "bull" and d_close < d_ma5 and (d_vma20 <= 0 or d_vol < d_vma20 * 1.2):
        d_trigger = "waiting"

    # 4. 綜合三屏共振評分（中性 55 起點）
    score = 55
    if m_trend == "bull":
        score += 15
    elif m_trend == "bear":
        score -= 18

    if w_state == "pullback_ready":
        score += 14
    elif w_state == "overextended":
        score -= 8
    elif w_state == "weak":
        score -= 14

    if d_trigger == "trigger_bull":
        score += 12
    elif d_trigger == "breakdown":
        score -= 12

    resonance = "conflict"
    if m_trend == "bull" and w_state == "pullback_ready" and d_trigger == "trigger_bull":
        score += 6
        resonance = "bull_resonance"
    elif m_trend == "bear" and w_state == "weak" and d_trigger == "breakdown":
        score -= 6
        resonance = "bear_resonance"
    elif m_trend == "bull" and (w_state == "pullback_ready" or d_trigger == "waiting"):
        resonance = "pullback_wait"

    score = max(15, min(95, int(round(score))))
    stop_price = round(d_low5 * 0.995, 2) if d_low5 > 0 else None

    return {
        "mtf_month_trend": m_trend,
        "mtf_week_state": w_state,
        "mtf_day_trigger": d_trigger,
        "mtf_resonance": resonance,
        "mtf_score": score,
        "mtf_stop_price": stop_price,
    }


def extract_latest_snapshot(
    symbol: str,
    name: str,
    market: str,
    sector: str,
    df: pd.DataFrame,
    chips_history: list[dict[str, Any]] | None = None,
    fundamentals: dict[str, float | None] | None = None,
    dynamic_chip: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """從已計算指標的 DataFrame 擷取最新一筆摘要供全市場篩選與策略使用。"""
    if df.empty or len(df) < 5:
        return None

    last = df.iloc[-1]
    prev = df.iloc[-2] if len(df) >= 2 else last

    close = _safe_float(last["close"])
    if close is None or close <= 0:
        return None

    ma5 = _safe_float(last.get("ma5"))
    ma10 = _safe_float(last.get("ma10"))
    ma20 = _safe_float(last.get("ma20"))
    ma60 = _safe_float(last.get("ma60"))
    ma120 = _safe_float(last.get("ma120"))

    # 判斷均線排列狀態
    ma_alignment = "neutral"
    if ma5 and ma20 and ma60:
        if close > ma5 > ma20 > ma60:
            ma_alignment = "bullish"
        elif close < ma5 < ma20 < ma60:
            ma_alignment = "bearish"

    # MACD 黃金交叉判斷
    macd_hist = _safe_float(last.get("macd_hist"), 4)
    prev_macd_hist = _safe_float(prev.get("macd_hist"), 4)
    macd_golden_cross = (
        macd_hist is not None
        and prev_macd_hist is not None
        and prev_macd_hist <= 0 < macd_hist
    )

    # KD 低檔金叉判斷
    k9 = _safe_float(last.get("k9"))
    d9 = _safe_float(last.get("d9"))
    prev_k9 = _safe_float(prev.get("k9"))
    prev_d9 = _safe_float(prev.get("d9"))
    kd_golden_cross = (
        k9 is not None
        and d9 is not None
        and prev_k9 is not None
        and prev_d9 is not None
        and prev_k9 <= prev_d9
        and k9 > d9
    )

    # 突破 20 日前高判斷（使用前一日的 20 日高點避免自我比較）
    prev_high20 = _safe_float(prev.get("high20"))
    breakout_20d = prev_high20 is not None and close >= prev_high20

    # 台股籌碼摘要
    foreign_net = None
    trust_net = None
    dealer_net = None
    inst_total = None
    foreign_streak = 0
    trust_streak = 0

    if chips_history:
        latest_chip = chips_history[-1]
        foreign_net = latest_chip.get("foreign")
        trust_net = latest_chip.get("trust")
        dealer_net = latest_chip.get("dealer")
        inst_total = latest_chip.get("total")
        foreign_streak = compute_consecutive_buy_days([c.get("foreign") for c in chips_history])
        trust_streak = compute_consecutive_buy_days([c.get("trust") for c in chips_history])

    mtf = compute_multi_timeframe_signals(df)

    return {
        "symbol": symbol,
        "name": name,
        "market": market,
        "sector": sector,
        "date": str(last["date"]),
        "close": close,
        "open": _safe_float(last["open"]),
        "high": _safe_float(last["high"]),
        "low": _safe_float(last["low"]),
        "volume": int(last["volume"]) if pd.notna(last["volume"]) else 0,
        "pct_1d": _safe_float(last.get("pct_1d")),
        "pct_5d": _safe_float(last.get("pct_5d")),
        "pct_20d": _safe_float(last.get("pct_20d")),
        "ma5": ma5,
        "ma10": ma10,
        "ma20": ma20,
        "ma60": ma60,
        "ma120": ma120,
        "ma_alignment": ma_alignment,
        "bias20": _safe_float(last.get("bias20")),
        "vol_ratio": _safe_float(last.get("vol_ratio")),
        "rsi14": _safe_float(last.get("rsi14")),
        "k9": k9,
        "d9": d9,
        "macd_dif": _safe_float(last.get("macd_dif"), 3),
        "macd_dea": _safe_float(last.get("macd_dea"), 3),
        "macd_hist": macd_hist,
        "bb_upper": _safe_float(last.get("bb_upper")),
        "bb_lower": _safe_float(last.get("bb_lower")),
        "high20": _safe_float(last.get("high20")),
        "low20": _safe_float(last.get("low20")),
        "high60": _safe_float(last.get("high60")),
        "low60": _safe_float(last.get("low60")),
        "macd_golden_cross": macd_golden_cross,
        "kd_golden_cross": kd_golden_cross,
        "breakout_20d": breakout_20d,
        "foreign_net": foreign_net,
        "trust_net": trust_net,
        "dealer_net": dealer_net,
        "inst_total": inst_total,
        "foreign_streak": foreign_streak,
        "trust_streak": trust_streak,
        "pe_ratio": _safe_float((fundamentals or {}).get("pe_ratio")),
        "pb_ratio": _safe_float((fundamentals or {}).get("pb_ratio")),
        "dividend_yield": _safe_float((fundamentals or {}).get("dividend_yield")),
        "chip_conc_90": (dynamic_chip or {}).get("chip_conc_90"),
        "winner_ratio": (dynamic_chip or {}).get("winner_ratio"),
        "turnover_rate": (dynamic_chip or {}).get("turnover_rate"),
        "avg_turnover_60d": (dynamic_chip or {}).get("avg_turnover_60d"),
        "decay_k": (dynamic_chip or {}).get("decay_k"),
        "penetration_ratio": (dynamic_chip or {}).get("penetration_ratio"),
        "pct_30d": (dynamic_chip or {}).get("pct_30d"),
        "vwma5": (dynamic_chip or {}).get("vwma5"),
        "vwma13": (dynamic_chip or {}).get("vwma13"),
        "vwma34": (dynamic_chip or {}).get("vwma34"),
        "vwma_breakout": bool((dynamic_chip or {}).get("vwma_breakout", False)),
        "chip_stage": (dynamic_chip or {}).get("chip_stage", "neutral"),
        "turnover_estimated": bool((dynamic_chip or {}).get("turnover_estimated", True)),
        "mtf_month_trend": mtf["mtf_month_trend"],
        "mtf_week_state": mtf["mtf_week_state"],
        "mtf_day_trigger": mtf["mtf_day_trigger"],
        "mtf_resonance": mtf["mtf_resonance"],
        "mtf_score": mtf["mtf_score"],
        "mtf_stop_price": mtf["mtf_stop_price"],
        "sparkline": [round(float(v), 2) for v in df["close"].tail(20).dropna().tolist()],
    }
