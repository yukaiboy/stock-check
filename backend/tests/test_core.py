"""Stock-Check 後端核心演算法單元測試（7 位 Skills、三屏共振、動態籌碼、量化初篩、大盤濾網）。"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import numpy as np
import pandas as pd

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from dynamic_chip import compute_dynamic_chip
from indicators import (
    compute_indicators,
    compute_multi_timeframe_signals,
    extract_latest_snapshot,
)
from notifier import _post_with_retry, format_daily_report
from screener import STRATEGIES, evaluate_stock_strategies
from skill_runner import fallback_rule_analysis, load_skills
from validate_data import validate_data_dir


def _make_trend_df(days: int = 320, start_price: float = 100.0, daily_drift: float = 0.0025) -> pd.DataFrame:
    """產生可控趨勢之模擬日 K 線 DataFrame（供多頭／空頭測試使用）。"""
    dates = pd.bdate_range("2025-01-02", periods=days)
    prices = [start_price]
    for i in range(1, days):
        wave = np.sin(i / 6.0) * 0.004
        prices.append(max(5.0, prices[-1] * (1.0 + daily_drift + wave)))
    close = np.array(prices, dtype=float)
    open_p = close * (1.0 - daily_drift * 0.5)
    high = np.maximum(open_p, close) * 1.012
    low = np.minimum(open_p, close) * 0.988
    volume = np.full(days, 1_500_000, dtype=int)
    return pd.DataFrame(
        {
            "date": [d.strftime("%Y-%m-%d") for d in dates],
            "open": np.round(open_p, 2),
            "high": np.round(high, 2),
            "low": np.round(low, 2),
            "close": np.round(close, 2),
            "volume": volume,
        }
    )


class TestStockCheckBackend(unittest.TestCase):
    def test_load_skills_seven_specialists_sum_to_one(self) -> None:
        skills = load_skills()
        ids = {s["id"] for s in skills}
        expected = {
            "trend-momentum",
            "dynamic-chip",
            "multi-timeframe",
            "chip-flow",
            "fundamental-value",
            "risk-manager",
            "news-sentiment",
        }
        self.assertEqual(ids, expected, "應完整載入 7 位專科 Agent Skills")
        total_weight = sum(float(s["weight"]) for s in skills)
        self.assertAlmostEqual(total_weight, 1.0, places=3, msg="7 位分析師預設權重總和必須等於 1.0")

    def test_indicators_and_multi_timeframe_bull_vs_bear(self) -> None:
        df_bull = compute_indicators(_make_trend_df(days=320, start_price=100.0, daily_drift=0.0025))
        mtf_bull = compute_multi_timeframe_signals(df_bull)
        self.assertEqual(mtf_bull["mtf_month_trend"], "bull")
        self.assertGreaterEqual(mtf_bull["mtf_score"], 55)
        self.assertIsNotNone(mtf_bull["mtf_stop_price"])

        df_bear = compute_indicators(_make_trend_df(days=320, start_price=200.0, daily_drift=-0.0028))
        mtf_bear = compute_multi_timeframe_signals(df_bear)
        self.assertEqual(mtf_bear["mtf_month_trend"], "bear")
        self.assertEqual(mtf_bear["mtf_week_state"], "weak")
        self.assertLessEqual(mtf_bear["mtf_score"], 42)

    def test_dynamic_chip_metrics_and_profile(self) -> None:
        df = compute_indicators(_make_trend_df(days=180, start_price=80.0, daily_drift=0.0012))
        metrics, profile = compute_dynamic_chip(df, shares_outstanding=200_000_000)
        self.assertIsNotNone(metrics.get("chip_conc_90"))
        self.assertIsNotNone(metrics.get("winner_ratio"))
        self.assertIn(metrics.get("decay_k"), (0.85, 1.0, 1.3))
        self.assertGreater(len(profile), 0)

    def test_screener_liquidity_filter_and_strategies(self) -> None:
        self.assertEqual(len(STRATEGIES), 6)
        low_liq_snap = {"market": "TW", "close": 50.0, "volume": 10_000}
        matched, score = evaluate_stock_strategies(low_liq_snap)
        self.assertEqual(matched, [])
        self.assertEqual(score, 10)

        mtf_snap = {
            "market": "TW",
            "close": 120.0,
            "volume": 2_000_000,
            "ma_alignment": "bullish",
            "ma5": 118.0,
            "ma20": 115.0,
            "ma60": 108.0,
            "rsi14": 60.0,
            "bias20": 4.3,
            "vol_ratio": 1.4,
            "pct_1d": 2.1,
            "pct_20d": 8.5,
            "mtf_month_trend": "bull",
            "mtf_week_state": "pullback_ready",
            "mtf_day_trigger": "trigger_bull",
            "mtf_resonance": "bull_resonance",
            "mtf_score": 90,
        }
        matched2, score2 = evaluate_stock_strategies(mtf_snap)
        self.assertIn("多週期三屏共振回踩", matched2)
        self.assertGreaterEqual(score2, 70)

    def test_risk_manager_neutral_baseline_and_market_regime_filter(self) -> None:
        skills = load_skills()
        df = compute_indicators(_make_trend_df(days=150, start_price=100.0, daily_drift=0.0002))
        snap = extract_latest_snapshot("2330", "台積電", "TW", "半導體", df)
        self.assertIsNotNone(snap)
        assert snap is not None
        snap["bias20"] = 8.0  # 處於中性區間（非 0~6% 支撐加分，非 >12% 過熱）
        snap["ma_alignment"] = "neutral"

        normal = fallback_rule_analysis(snap, [], skills, market_regime={"tw_below_ma20": False, "vix_close": 16.0})
        risk_normal = next(r for r in normal["skill_reports"] if r["skill_id"] == "risk-manager")
        self.assertEqual(risk_normal["score"], 55, "無風險中性狀態應維持 55 分不亂喊多")
        self.assertEqual(risk_normal["signal"], "neutral")

        headwind = fallback_rule_analysis(snap, [], skills, market_regime={"tw_below_ma20": True, "vix_close": 28.5})
        risk_headwind = next(r for r in headwind["skill_reports"] if r["skill_id"] == "risk-manager")
        self.assertEqual(risk_headwind["score"], 37, "加權跌破月線(-10) + VIX>25(-8) 應精準扣 18 分")
        self.assertEqual(risk_headwind["signal"], "bearish")
        self.assertIn("大盤逆風警戒", headwind["tags"])

    def test_notifier_format_daily_report_with_regime_and_mtf(self) -> None:
        tw_picks = [
            {
                "symbol": "2330",
                "name": "台積電",
                "close": 1000.0,
                "pct_1d": 2.35,
                "mtf_resonance": "bull_resonance",
                "ai_analysis": {
                    "overall_score": 78,
                    "overall_signal": "bullish",
                    "summary": "多頭三屏共振回踩確認",
                },
            }
        ]
        msg = format_daily_report(
            "TW",
            "2026-12-26 15:30:00",
            tw_picks,
            market_regime={"tw_below_ma20": True, "vix_close": 27.4},
            bearish_alerts=[
                {
                    "symbol": "2603",
                    "name": "長榮",
                    "close": 180.0,
                    "pct_1d": -4.2,
                    "chip_stage": "distribution",
                }
            ],
        )
        self.assertIn("大盤逆風警戒", msg)
        self.assertIn("VIX 27.4", msg)
        self.assertIn("[三屏共振]", msg)
        self.assertIn("🔴", msg)
        self.assertIn("逆風弱勢／派發警戒", msg)
        self.assertIn("2603 長榮", msg)

    def test_validate_data_dir_gate_blocks_abnormal_counts(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            (d / "meta.json").write_text(
                json.dumps({"updated_at": "2026-12-26", "demo_mode": False}),
                encoding="utf-8",
            )
            (d / "daily_picks.json").write_text(json.dumps({"TW": [], "US": []}), encoding="utf-8")
            (d / "skills_manifest.json").write_text(
                json.dumps({"skills": [{"id": f"s{i}"} for i in range(7)]}),
                encoding="utf-8",
            )
            (d / "indices.json").write_text(
                json.dumps({"indices": [{"id": f"i{i}"} for i in range(6)]}),
                encoding="utf-8",
            )
            # 台股僅 50 檔（遠低於 1500 門檻）應被攔截
            (d / "screener.json").write_text(
                json.dumps([{"market": "TW", "symbol": str(i)} for i in range(50)]),
                encoding="utf-8",
            )
            with self.assertRaises(ValueError):
                validate_data_dir(d)

            # 補滿 1600 檔台股應通過防呆閘門
            (d / "screener.json").write_text(
                json.dumps([{"market": "TW", "symbol": str(i)} for i in range(1600)]),
                encoding="utf-8",
            )
            ok = validate_data_dir(d)
            self.assertEqual(ok["tw_stocks"], 1600)
            self.assertEqual(ok["indices_count"], 6)

    def test_extreme_edge_cases_short_kline_and_zero_volume(self) -> None:
        # 1. 新上市僅 5 日 K 線不應崩潰
        short_df = _make_trend_df(days=5, start_price=50.0, daily_drift=0.01)
        ind_short = compute_indicators(short_df)
        self.assertEqual(len(ind_short), 5)
        mtf_short = compute_multi_timeframe_signals(ind_short)
        self.assertIn("mtf_score", mtf_short)
        metrics_short, profile_short = compute_dynamic_chip(ind_short)
        self.assertIsInstance(metrics_short, dict)
        self.assertIsInstance(profile_short, list)

        # 2. 成交量全為 0 之極端異常資料不應出現除零錯誤
        zero_vol_df = _make_trend_df(days=40, start_price=30.0, daily_drift=0.0)
        zero_vol_df["volume"] = 0
        ind_zero = compute_indicators(zero_vol_df)
        snap_zero = extract_latest_snapshot("9999", "測試零量", "TW", "其他", ind_zero)
        self.assertIsNotNone(snap_zero)
        assert snap_zero is not None
        matched, score = evaluate_stock_strategies(snap_zero)
        self.assertEqual(matched, [])
        self.assertEqual(score, 10)
        metrics_zero, _ = compute_dynamic_chip(ind_zero)
        self.assertIsInstance(metrics_zero, dict)

    def test_notifier_retry_recovers_after_transient_error(self) -> None:
        ok_resp = MagicMock()
        ok_resp.raise_for_status.return_value = None
        with (
            patch("notifier.requests.post", side_effect=[ConnectionError("timeout"), ok_resp]) as mock_post,
            patch("notifier.time.sleep") as mock_sleep,
        ):
            result = _post_with_retry(
                "https://example.invalid/hook",
                {"text": "hello"},
                channel="Test",
                max_retries=2,
                backoff_base=0.1,
            )
            self.assertTrue(result)
            self.assertEqual(mock_post.call_count, 2)
            mock_sleep.assert_called_once()


if __name__ == "__main__":
    unittest.main()
