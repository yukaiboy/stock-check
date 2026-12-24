"""全域設定與常數管理。"""

from __future__ import annotations

import os
from pathlib import Path

# 專案路徑設定
ROOT_DIR = Path(__file__).resolve().parent.parent
SKILLS_DIR = ROOT_DIR / "skills"
DATA_DIR = Path(os.getenv("STOCK_DATA_DIR", str(ROOT_DIR / "data")))
KLINE_DIR = DATA_DIR / "kline"
FRONTEND_PUBLIC_DIR = ROOT_DIR / "frontend" / "public"

# 歷史資料保留天數（近 3 年日 K，約 750～800 個交易日，留寬裕抓 1120 日曆天）
HISTORY_CALENDAR_DAYS = 1120
KEEP_TRADING_DAYS = 780

# 每個市場每日進入 Agent Skill 深度會診的候選股上限
TOP_AI_CANDIDATES_PER_MARKET = int(os.getenv("TOP_AI_CANDIDATES", "15"))

# Gemini 模型設定（預設使用最新快速通用的 gemini-helium）
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-helium")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()

# 推播通知設定（透過環境變數決定是否啟用）
TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
TELEGRAM_CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "").strip()
DISCORD_WEBHOOK_URL = os.getenv("DISCORD_WEBHOOK_URL", "").strip()

# FinMind 選填 Token（台股籌碼使用，不填也可用 TWSE/TPEx 官方盤後資料）
FINMIND_TOKEN = os.getenv("FINMIND_TOKEN", "").strip()

# HTTP 請求標頭
HTTP_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    )
}

# Demo 快速測試用代表性台美股清單
DEMO_TW_STOCKS = [
    ("2330", "台積電", "TW", "半導體業", "TWSE"),
    ("2317", "鴻海", "TW", "其他電子業", "TWSE"),
    ("2454", "聯發科", "TW", "半導體業", "TWSE"),
    ("2308", "台達電", "TW", "電子零組件業", "TWSE"),
    ("2382", "廣達", "TW", "電腦及週邊設備業", "TWSE"),
    ("2881", "富邦金", "TW", "金融保險業", "TWSE"),
    ("2882", "國泰金", "TW", "金融保險業", "TWSE"),
    ("2603", "長榮", "TW", "航運業", "TWSE"),
    ("3231", "緯創", "TW", "電腦及週邊設備業", "TWSE"),
    ("3017", "奇鋐", "TW", "電腦及週邊設備業", "TWSE"),
    ("6669", "緯穎", "TW", "電腦及週邊設備業", "TWSE"),
    ("0050", "元大台灣50", "TW", "ETF", "TWSE"),
]

# 美股前 10 大對台股最具影響力的科技與半導體風向龍頭
TOP_US_LEADERS = [
    ("NVDA", "NVIDIA", "US", "Semiconductors", "NASDAQ"),
    ("AAPL", "Apple", "US", "Technology", "NASDAQ"),
    ("MSFT", "Microsoft", "US", "Technology", "NASDAQ"),
    ("AMZN", "Amazon", "US", "Consumer Discretionary", "NASDAQ"),
    ("GOOGL", "Alphabet", "US", "Communication Services", "NASDAQ"),
    ("META", "Meta Platforms", "US", "Communication Services", "NASDAQ"),
    ("AVGO", "Broadcom", "US", "Semiconductors", "NASDAQ"),
    ("TSLA", "Tesla", "US", "Consumer Discretionary", "NASDAQ"),
    ("TSM", "TSMC ADR", "US", "Semiconductors", "NYSE"),
    ("AMD", "AMD", "US", "Semiconductors", "NASDAQ"),
]

DEMO_US_STOCKS = TOP_US_LEADERS

# 熱門美股 ETF 與 ADR（會併入 S&P 500 + Nasdaq 100 清單）
POPULAR_US_ETFS = [
    ("SPY", "SPDR S&P 500 ETF", "ETF"),
    ("QQQ", "Invesco QQQ Trust", "ETF"),
    ("SOXX", "iShares Semiconductor ETF", "ETF"),
    ("SMH", "VanEck Semiconductor ETF", "ETF"),
    ("VOO", "Vanguard S&P 500 ETF", "ETF"),
    ("VTI", "Vanguard Total Stock Market ETF", "ETF"),
    ("IWM", "iShares Russell 2000 ETF", "ETF"),
    ("DIA", "SPDR Dow Jones ETF", "ETF"),
    ("TLT", "iShares 20+ Year Treasury Bond ETF", "ETF"),
    ("GLD", "SPDR Gold Shares", "ETF"),
    ("ARKK", "ARK Innovation ETF", "ETF"),
    ("TSM", "TSMC ADR", "Semiconductors"),
    ("ASML", "ASML Holding", "Semiconductors"),
    ("ARM", "Arm Holdings", "Semiconductors"),
]
