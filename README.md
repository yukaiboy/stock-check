# Stock-Check｜零 Server、Agent Skill 驅動的台美股 AI 選股分析 PWA

一款專為個人打造的 **0 元月費、免自架 PC 主機** 台美股盤後分析與自動選股工具：
- **跨平台安裝**：以 PWA 建置，支援 **Android Chrome / iOS Safari「加入主畫面」**全螢幕使用。
- **Agent Skill 驅動分析**：所有分析方法論都寫在標準 `skills/*/SKILL.md`，改 Markdown 即可擴充新流派，GitHub Actions、PWA 即時 AI 會診與本地 AI Agent 三處共用。
- **全市場自動選股**：涵蓋台股上市櫃（約 1,800 檔＋三大法人籌碼）與美股主要成分股（S&P 500 + Nasdaq 100 + 熱門 ETF 約 600 檔），每檔保留近 3 年日 K 線（支援日/週 K 切換）。
- **免費主動推播**：每日盤後自動透過 **Telegram Bot** 或 **Discord Webhook** 推送精選名單與評分。

---

## 目錄結構

```text
stock-check/
├── skills/                         # 標準專科 Agent Skills（改 Markdown 即可擴充）
│   ├── trend-momentum/SKILL.md     # 趨勢與動能分析師
│   ├── chip-flow/SKILL.md          # 籌碼與資金流分析師（台股三大法人 / 美股量價）
│   ├── news-sentiment/SKILL.md     # 新聞與題材分析師
│   └── risk-manager/SKILL.md       # 風險控管與綜合總評師
├── backend/                        # Python 盤後資料管線、指標計算、選股與推播
│   ├── pipeline.py                 # 主管線入口
│   ├── fetch_tw.py                 # 台股上市櫃 K 線與三大法人籌碼
│   ├── fetch_us.py                 # 美股 S&P500 / Nasdaq100 / ETF K 線
│   ├── indicators.py               # 均線、MACD、KD、RSI、布林、量比、籌碼連買天數
│   ├── screener.py                 # 量化初篩策略
│   ├── news.py                     # 免費新聞 RSS 抓取
│   ├── skill_runner.py             # 多專科 Agent Skill 會診（Gemini API + 規則降級）
│   └── notifier.py                 # Telegram Bot & Discord Webhook 推播
├── frontend/                       # React + TypeScript + Vite PWA + TradingView K 線
└── .github/workflows/
    └── daily-pipeline.yml          # 每日台股/美股排程與自動部署 GitHub Pages
```

---

## 快速開始（本機測試）

### 1. 安裝並執行 Python 資料管線（Demo 模式）
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt

# 快速抓取台美股各 12 檔代表股並同步給前端（若未設 GEMINI_API_KEY 會自動啟用規則降級評估）
python backend/pipeline.py --market all --demo --sync-frontend
```

### 2. 啟動 PWA 前端預覽
```powershell
cd frontend
npm install
npm run dev
```

---

## 免費部署至 GitHub Pages（零 Server 自動跑）

1. 將本專案推送到你的 GitHub Repository（建議設為 Public 以享免費 GitHub Pages 與無限免費 Actions 分鐘數）。
2. 到 GitHub Repository 的 **Settings → Secrets and variables → Actions** 設定環境變數：
   - **Secrets（機密）**：
     - `GEMINI_API_KEY`：從 Google AI Studio 申請的免費 Gemini API Key（用於每日精選多專科會診）
     - `TELEGRAM_BOT_TOKEN` 與 `TELEGRAM_CHAT_ID`（選填，啟用 Telegram 推播）
     - `DISCORD_WEBHOOK_URL`（選填，啟用 Discord 推播）
   - **Variables（公開變數，選填）**：
     - `APP_PUBLIC_URL`：你的 GitHub Pages 網址（例如 `https://<你的帳號>.github.io/stock-check/`），推播訊息會附上直達連結。
3. 到 **Actions → Stock-Check Daily Pipeline & Deploy → Run workflow** 手動跑第一次（建議先勾選 `demo` 確認 2 分鐘內部署成功，再跑全市場）。
4. 到 **Settings → Pages**，將 Source 設為 **Deploy from a branch** → 選擇 `gh-pages` 分支的 `/ (root)`。
5. 用手機打開 GitHub Pages 網址，點擊瀏覽器的 **「加入主畫面 / 安裝應用程式」** 即可像原生 App 一樣使用！

---

## 如何擴充自己的分析 Agent Skill？

只要在 `skills/` 下新增一個資料夾與 `SKILL.md`（例如 `skills/value-dividend/SKILL.md`），寫上 frontmatter（`name`, `display_name`, `description`, `weight`, `markets`）與你的分析準則，下次排程與前端 App 就會自動載入並納入多專科會診！

---

> **免責聲明**：本專案所有行情資料、量化策略與 AI Agent Skill 分析僅供個人程式研究與資訊整理參考，不構成任何投資買賣建議。
