# Stock-Check｜零 Server、Agent Skill 驅動的台美股 AI 選股與交易戰情室 PWA

一款專為個人打造的 **0 元月費、免自架主機** 台美股盤後分析、量化選股與交易覆盤工具：

- **跨平台 PWA**：支援 Android Chrome / iOS Safari「加入主畫面」全螢幕安裝，手機支援 115% 字體放大與自動快取更新檢查。
- **7 位專科 Agent Skills 驅動**：所有方法論皆寫於標準 `skills/*/SKILL.md`（權重總和 1.00），GitHub Actions 每日排程、PWA 即時 AI 會診（Gemini / OpenAI 相容端點）與本地即時規則會診三處共用。
- **全市場自動選股與大盤濾網**：涵蓋台股上市櫃全市場（約 2,200+ 檔＋三大法人籌碼＋動態籌碼分布＋多週期三屏共振）與美股前 10 大風向龍頭＋9 項全球關鍵指數，每檔保留近 3 年 K 線（支援日／週／月 K 切換）。
- **完整個人交易閉環（零 Server 本地持久化）**：選股 → 多股 PK 歸一化疊圖 → 3 年策略回測與盈虧比試算 → 自選標籤群組與觸價紀律警示 → 持股成本與未實現損益追蹤 → 平倉結算與月度覆盤（含 Excel CSV 與 `SC1:` 跨裝置剪貼簿同步碼）。
- **自動化 CI 防呆保護閘門**：每日排程先執行前後端單元測試，再透過 `backend/validate_data.py` 檢驗台股家數（≥ 1,500 檔）、關鍵指數與 Skills 完整度，異常時自動中止部署，絕不覆蓋線上正常盤後資料。

---

## 核心功能一覽

1. **每日精選 & 宏觀戰情**
   - 全域 **做多 / 做空** 雙模式切換（做空自動反轉空方契合度、空方精選榜、近端壓力防守與反向避險 ETF 例外）。
   - 整合式「關鍵指數 / 美股龍頭 / 台股族群輪動」三頁籤面板 ＋ 底部「台股市場廣度條（漲跌家數比與全市場法人買賣超）」。
2. **動態篩選 & 自訂策略**
   - 毫秒級篩選全市場台股：內建「三屏共振回踩」、「籌碼吸籌鎖定」、「法人買超高息」、「空方破線賣超」一鍵快選，並支援將自調條件存為 **我的自訂策略**。
   - Header 內建全站 **極速查股**（桌面快捷鍵 `/`），隨時直開任一檔 K 線與 AI 會診。
3. **自選股戰情室**
   - 支援 **標籤式分類群組**（預設：核心觀察 / 波段潛力 / 避險追蹤，可自由增刪）、拖拉排序、總體體檢摘要條（含觸價提醒與我的持股過濾）。
   - 卡片直顯 **觸價紀律警示**（破停損 / 達停利 / 逼近防守）、**持股未實現損益 %** 與 **個人備註**；支援「我的持股總覽（含產業過度集中提醒）」與 **一鍵複製盤後純文字戰報**。
4. **多股並排 PK 比較（2～4 檔）**
   - 支援 **20日 / 60日 / 120日 歸一化累計報酬率 % 疊圖（起點 0%）** ＋ 全方位指標橫向對照（自動高亮最優標的）。
5. **個股深度會診 & 交易閉環**
   - **技術圖表**：TradingView 級 K 線（日/週/月 K、MA / VWMA / 布林通道、成交量／三大法人／MACD／KD／RSI 副圖、支撐壓力與交易計畫標線）。
   - **回測與試算**：4 套 3 年策略回測（可標記 B/S 買賣點）、多空盈虧比計算機、**我的持股紀錄**與一鍵 **平倉結算**。
   - **多專科 AI 會診**：多週期三屏共振三燈號、**分析師明日多空預測看板**（依個人權重即時加權）、7 位分析師報告、即時 AI 呼叫與 **一鍵複製會診摘要**。
   - **籌碼・基本面**：動態籌碼分布（換手衰減模型＋五步自查清單）、基本面三色估值卡、三大法人明細、個人筆記與新聞。
6. **分析師績效 & 個人交易覆盤**
   - 60 日歷史回放驗證（T+1 / T+5 / T+20），拆解每位分析師「看多勝率 vs. 看空勝率」並一鍵套用 **自動動態權重**。
   - **我的交易覆盤**：累計已實現損益、個人實戰勝率、賺賠比、近 6 個月損益摘要與 **Excel 友善 CSV 匯出（含 UTF-8 BOM）**。

---

## 目錄結構

```text
stock-check/
├── skills/                         # 7 位標準專科 Agent Skills（權重總和 1.00）
│   ├── trend-momentum/SKILL.md     # 趨勢與動能分析師 (0.20)
│   ├── dynamic-chip/SKILL.md       # 動態籌碼與主力控盤分析師 (0.18)
│   ├── multi-timeframe/SKILL.md    # 多週期三屏嵌套分析師 (0.15)
│   ├── chip-flow/SKILL.md          # 籌碼與資金流分析師 (0.15)
│   ├── fundamental-value/SKILL.md  # 基本面與估值分析師 (0.12)
│   ├── risk-manager/SKILL.md       # 風險控管與大盤濾網總評師 (0.12)
│   └── news-sentiment/SKILL.md     # 新聞與題材分析師 (0.08)
├── docs/                           # 方法論知識手冊（動態籌碼、多週期嵌套）
├── backend/                        # Python 盤後管線、防呆閘門、選股、推播與單元測試
│   ├── pipeline.py                 # 主資料管線入口
│   ├── validate_data.py            # 盤後資料完整度防呆保護閘門
│   ├── fetch_tw.py / fetch_us.py   # 台美股與全球指數 K 線及三大法人抓取
│   ├── indicators.py               # 技術指標與多週期三屏共振運算
│   ├── dynamic_chip.py             # 換手衰減動態籌碼分布與籌碼峰模型
│   ├── screener.py                 # 6 套量化選股策略與流動性濾網
│   ├── skill_runner.py             # 多專科 Agent Skill 會診（Gemini + 規則引擎）
│   ├── notifier.py                 # Telegram Bot / Discord Webhook 戰報推播
│   └── tests/test_core.py          # 後端核心演算法與閘門單元測試
├── frontend/                       # React + TypeScript + Vite PWA + Vitest 單元測試
└── .github/workflows/
    └── daily-pipeline.yml          # 每日盤後排程、單元測試、防呆閘門與 GitHub Pages 部署
```

---

## 本機開發與測試

### 1. 後端測試與 Demo 管線
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt

# 執行後端單元測試
python -m unittest discover -s backend/tests -v

# 快速抓取代表股並同步至前端
python backend/pipeline.py --market all --demo --sync-frontend
```

### 2. 前端開發、測試與建置
```powershell
cd frontend
npm install
npm test        # 執行 Vitest 核心單元測試
npm run dev     # 啟動本地開發預覽
npm run build   # TypeScript 檢查與 Vite PWA 生產建置
```

---

## 免費部署至 GitHub Pages（零 Server 自動跑）

1. 將專案推送至 GitHub Repository，並於 **Settings → Pages** 將來源設為 `gh-pages` 分支。
2. 至 **Settings → Secrets and variables → Actions** 設定選填金鑰（未設定時系統會自動使用規則引擎免費運行）：
   - `GEMINI_API_KEY`：啟用每日精選 AI 深度評語
   - `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` / `DISCORD_WEBHOOK_URL`：啟用每日盤後戰報推播
3. 系統將於週一至週五台股盤後（15:30）與美股盤後（06:30）自動更新資料並部署至 GitHub Pages。

> ※ 免責聲明：本系統所有指標、回測、Agent Skill 評分與推播戰報僅供技術研究與個人交易紀錄參考，不構成任何投資買賣建議。
