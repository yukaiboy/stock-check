"""每日選股結果推播模組（同時支援 Telegram Bot 與 Discord Webhook）。"""

from __future__ import annotations

import time
from typing import Any

import requests

from config import DISCORD_WEBHOOK_URL, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID

SIGNAL_EMOJI = {
    "bullish": "🔴 偏多",
    "neutral": "🟡 觀望",
    "bearish": "🟢 警戒",
}


def format_daily_report(
    market: str,
    updated_at: str,
    picks: list[dict[str, Any]],
    app_url: str = "",
    market_regime: dict[str, Any] | None = None,
    bearish_alerts: list[dict[str, Any]] | None = None,
) -> str:
    """將每日選股、大盤濾網狀態與多週期三屏共振整理成易讀的推播戰報。"""
    market_label = "台股 (TW)" if market == "TW" else "美股 (US)"
    lines = [
        f"📊 Stock-Check 每日精選戰報｜{market_label}",
        f"更新時間：{updated_at}",
    ]

    if market_regime:
        tw_below = bool(market_regime.get("tw_below_ma20"))
        vix = market_regime.get("vix_close")
        vix_str = f"VIX {vix:.1f}" if isinstance(vix, (int, float)) else "VIX N/A"
        if tw_below or (isinstance(vix, (int, float)) and vix > 25):
            regime_text = f"⚠️ 大盤逆風警戒（{'加權跌破月線' if tw_below else '加權守月線'}｜{vix_str}，建議控管倉位或改看空方）"
        else:
            regime_text = f"✅ 大盤環境順風（加權站穩月線｜{vix_str}）"
        lines.append(regime_text)

    lines.append("")

    if not picks:
        lines.append("今日無符合條件的精選標的。")
    else:
        for idx, item in enumerate(picks[:10], start=1):
            ai = item.get("ai_analysis") or {}
            score = ai.get("overall_score", item.get("quant_score", "-"))
            raw_signal = ai.get("signal") or ai.get("overall_signal") or "neutral"
            signal = SIGNAL_EMOJI.get(raw_signal, "🟡 觀望")
            pct = item.get("pct_1d")
            pct_str = f"{pct:+.2f}%" if pct is not None else "N/A"
            mtf_badge = " [三屏共振]" if item.get("mtf_resonance") == "bull_resonance" else ""
            summary = ai.get("summary") or "、".join(item.get("matched_strategies", []))
            if len(summary) > 70:
                summary = summary[:67] + "..."
            lines.append(
                f"{idx}. {item['symbol']} {item['name']}{mtf_badge}｜收 {item['close']} ({pct_str})\n"
                f"   評分 {score} {signal}｜{summary}"
            )

    # 大盤逆風警戒時，附帶今日弱勢破線／高位派發警戒 Top 3
    is_headwind = bool(
        market_regime
        and (
            market_regime.get("tw_below_ma20")
            or (
                isinstance(market_regime.get("vix_close"), (int, float))
                and market_regime["vix_close"] > 25
            )
        )
    )
    if is_headwind and bearish_alerts:
        lines.append("")
        lines.append("🟢 逆風弱勢／派發警戒 Top 3（留意風險或避險空方）")
        for idx, item in enumerate(bearish_alerts[:3], start=1):
            pct = item.get("pct_1d")
            pct_str = f"{pct:+.2f}%" if pct is not None else "N/A"
            reason = (
                "高位派發"
                if item.get("chip_stage") == "distribution"
                else "空頭破線"
            )
            lines.append(
                f"• {idx}. {item['symbol']} {item['name']}｜收 {item['close']} ({pct_str})｜{reason}"
            )

    if app_url:
        lines.append("")
        lines.append(f"📱 開啟完整 K 線與會診面板：{app_url}")

    lines.append("\n※ 僅供技術研究與資訊整理參考，不構成投資建議。")
    return "\n".join(lines)


def _post_with_retry(
    url: str,
    payload: dict[str, Any],
    channel: str,
    max_retries: int = 2,
    backoff_base: float = 1.0,
) -> bool:
    """帶輕量退避重試之 HTTP POST（避免短暫網路抖動造成漏發盤後戰報）。"""
    for attempt in range(max_retries + 1):
        try:
            resp = requests.post(url, json=payload, timeout=15)
            resp.raise_for_status()
            print(f"[Notifier] {channel} 推播成功")
            return True
        except Exception as exc:
            if attempt < max_retries:
                wait = backoff_base * (2**attempt)
                print(
                    f"[Notifier] {channel} 第 {attempt + 1} 次推播失敗（{exc}），{wait:.1f}s 後重試..."
                )
                time.sleep(wait)
            else:
                print(f"[Notifier] {channel} 推播最終失敗：{exc}")
    return False


def send_telegram(message: str) -> bool:
    """透過 Telegram Bot API 發送文字訊息（內建失敗自動重試）。"""
    if not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID:
        return False
    url = f"https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}/sendMessage"
    return _post_with_retry(
        url,
        {
            "chat_id": TELEGRAM_CHAT_ID,
            "text": message[:4000],
            "disable_web_page_preview": True,
        },
        channel="Telegram",
    )


def send_discord(message: str) -> bool:
    """透過 Discord Webhook 發送文字訊息（內建失敗自動重試）。"""
    if not DISCORD_WEBHOOK_URL:
        return False
    return _post_with_retry(
        DISCORD_WEBHOOK_URL,
        {"content": message[:1950]},
        channel="Discord",
    )


def notify_all(
    market: str,
    updated_at: str,
    picks: list[dict[str, Any]],
    app_url: str = "",
    market_regime: dict[str, Any] | None = None,
    bearish_alerts: list[dict[str, Any]] | None = None,
) -> None:
    """依環境變數自動發送已啟用的推播管道。"""
    if not (TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID) and not DISCORD_WEBHOOK_URL:
        print("[Notifier] 未設定 Telegram 或 Discord 環境變數，略過推播。")
        return
    message = format_daily_report(
        market,
        updated_at,
        picks,
        app_url=app_url,
        market_regime=market_regime,
        bearish_alerts=bearish_alerts,
    )
    send_telegram(message)
    send_discord(message)
