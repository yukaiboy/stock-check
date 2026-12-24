"""每日選股結果推播模組（同時支援 Telegram Bot 與 Discord Webhook）。"""

from __future__ import annotations

from typing import Any

import requests

from config import DISCORD_WEBHOOK_URL, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID

SIGNAL_EMOJI = {
    "bullish": "🟢 偏多",
    "neutral": "🟡 觀望",
    "bearish": "🔴 警戒",
}


def format_daily_report(market: str, updated_at: str, picks: list[dict[str, Any]], app_url: str = "") -> str:
    """將每日選股與 Agent Skill 評分整理成易讀的推播訊息。"""
    market_label = "台股 (TW)" if market == "TW" else "美股 (US)"
    lines = [
        f"📊 Stock-Check 每日精選報告｜{market_label}",
        f"更新時間：{updated_at}",
        "",
    ]

    if not picks:
        lines.append("今日無符合條件的精選標的。")
    else:
        for idx, item in enumerate(picks[:10], start=1):
            ai = item.get("ai_analysis") or {}
            score = ai.get("overall_score", item.get("quant_score", "-"))
            signal = SIGNAL_EMOJI.get(ai.get("signal", "neutral"), "🟡 觀望")
            pct = item.get("pct_1d")
            pct_str = f"{pct:+.2f}%" if pct is not None else "N/A"
            summary = ai.get("summary") or "、".join(item.get("matched_strategies", []))
            if len(summary) > 70:
                summary = summary[:67] + "..."
            lines.append(
                f"{idx}. {item['symbol']} {item['name']}｜收 {item['close']} ({pct_str})\n"
                f"   評分 {score} {signal}｜{summary}"
            )

    if app_url:
        lines.append("")
        lines.append(f"📱 開啟完整 K 線與會診面板：{app_url}")

    lines.append("\n※ 僅供技術研究與資訊整理參考，不構成投資建議。")
    return "\n".join(lines)


def send_telegram(message: str) -> bool:
    """透過 Telegram Bot API 發送文字訊息。"""
    if not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID:
        return False
    url = f"https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}/sendMessage"
    try:
        resp = requests.post(
            url,
            json={
                "chat_id": TELEGRAM_CHAT_ID,
                "text": message[:4000],
                "disable_web_page_preview": True,
            },
            timeout=15,
        )
        resp.raise_for_status()
        print("[Notifier] Telegram 推播成功")
        return True
    except Exception as exc:
        print(f"[Notifier] Telegram 推播失敗：{exc}")
        return False


def send_discord(message: str) -> bool:
    """透過 Discord Webhook 發送文字訊息。"""
    if not DISCORD_WEBHOOK_URL:
        return False
    try:
        resp = requests.post(
            DISCORD_WEBHOOK_URL,
            json={"content": message[:1950]},
            timeout=15,
        )
        resp.raise_for_status()
        print("[Notifier] Discord 推播成功")
        return True
    except Exception as exc:
        print(f"[Notifier] Discord 推播失敗：{exc}")
        return False


def notify_all(market: str, updated_at: str, picks: list[dict[str, Any]], app_url: str = "") -> None:
    """依環境變數自動發送已啟用的推播管道。"""
    if not (TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID) and not DISCORD_WEBHOOK_URL:
        print("[Notifier] 未設定 Telegram 或 Discord 環境變數，略過推播。")
        return
    message = format_daily_report(market, updated_at, picks, app_url=app_url)
    send_telegram(message)
    send_discord(message)
