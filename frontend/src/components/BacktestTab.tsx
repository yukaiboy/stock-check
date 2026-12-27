import { useState } from 'react';
import { Activity, Briefcase, Calculator, CheckCircle2, Trash2 } from 'lucide-react';
import type {
  AiAnalysis,
  PositionRecord,
  StockSnapshot,
  TradeJournalEntry,
  TradePlan,
} from '../types';
import type { SemanticPalette } from '../utils/colorScheme';
import type { BacktestResult, BacktestStrategyId } from '../utils/kline';
import { calcPositionPnl } from '../utils/marketAnalytics';
import { type RiskRewardStats, deriveSmartPlanLevels } from '../utils/tradePlan';
import { InfoTooltip } from './InfoTooltip';

const BACKTEST_STRATEGIES: Array<{ id: BacktestStrategyId; name: string; desc: string }> = [
  { id: 'ma_cross', name: 'MA5 / MA20 均線交叉', desc: '短線站上月線買進，跌破月線出場' },
  { id: 'macd_cross', name: 'MACD 黃金 / 死亡交叉', desc: '柱狀體翻紅進場，翻綠出場' },
  { id: 'kd_rebound', name: 'KD 低檔轉折反彈', desc: 'K < 35 黃金交叉買進，K > 70 死亡交叉賣出' },
  { id: 'breakout_20d', name: '20 日高點突破順勢', desc: '創 20 日新高追勢買進，跌破月線出場' },
];

interface BacktestTabProps {
  snap: StockSnapshot;
  activeAnalysis: AiAnalysis | null;
  sem: SemanticPalette;
  isShortMode: boolean;
  btStrategy: BacktestStrategyId;
  onChangeStrategy: (id: BacktestStrategyId) => void;
  btStopLoss: string;
  onChangeStopLoss: (val: string) => void;
  btTakeProfit: string;
  onChangeTakeProfit: (val: string) => void;
  showBtOnChart: boolean;
  onToggleShowBtOnChart: () => void;
  backtestResult: BacktestResult | null;
  plan: TradePlan;
  onUpdatePlanField: (patch: Partial<TradePlan>) => void;
  rrStats: RiskRewardStats | null;
  position?: PositionRecord;
  onUpdatePosition: (next: PositionRecord | null) => void;
  onClosePosition?: (entry: TradeJournalEntry) => void;
}

/**
 * 個股詳情「回測與試算」分頁：
 * 1. 單股 3 年簡易策略回測（對照買進持有、勝率、最大回撤、交易紀錄）
 * 2. 進出場盈虧比計算機（依做多／作空模式自動切換公式並支援畫在 K 線圖上）
 */
export function BacktestTab({
  snap,
  activeAnalysis,
  sem,
  isShortMode,
  btStrategy,
  onChangeStrategy,
  btStopLoss,
  onChangeStopLoss,
  btTakeProfit,
  onChangeTakeProfit,
  showBtOnChart,
  onToggleShowBtOnChart,
  backtestResult,
  plan,
  onUpdatePlanField,
  rrStats,
  position,
  onUpdatePosition,
  onClosePosition,
}: BacktestTabProps) {
  const pos: PositionRecord = position || {
    shares: '',
    avgCost: '',
    direction: isShortMode ? 'short' : 'long',
  };
  const posPnl = calcPositionPnl(snap.close, pos);
  const [showCloseForm, setShowCloseForm] = useState(false);
  const [closePriceInput, setClosePriceInput] = useState(String(snap.close));
  const [closeNote, setCloseNote] = useState('');
  const [closedNotice, setClosedNotice] = useState<string | null>(null);

  const handleConfirmClosePosition = () => {
    if (!posPnl || !onClosePosition) return;
    const exitPrice = Number(closePriceInput);
    if (!Number.isFinite(exitPrice) || exitPrice <= 0) return;
    const settled = calcPositionPnl(exitPrice, pos);
    if (!settled) return;
    const entry: TradeJournalEntry = {
      id: `${snap.market}_${snap.symbol}_${Date.now()}`,
      closedAt: new Date().toISOString().slice(0, 10),
      stockKey: `${snap.market}_${snap.symbol}`,
      symbol: snap.symbol,
      name: snap.name,
      direction: settled.direction,
      shares: settled.shares,
      entryPrice: settled.avgCost,
      exitPrice,
      pnlAmount: settled.pnlAmount,
      pnlPct: settled.pnlPct,
      note: closeNote.trim(),
    };
    onClosePosition(entry);
    onUpdatePosition(null);
    setShowCloseForm(false);
    setCloseNote('');
    setClosedNotice(
      `已結算入帳：${settled.pnlAmount >= 0 ? '+' : ''}${settled.pnlAmount.toLocaleString()} (${settled.pnlPct >= 0 ? '+' : ''}${settled.pnlPct}%)，可至「績效 → 我的交易覆盤」查看！`
    );
  };
  return (
    <div className="space-y-5">
      {/* 單股 3 年簡易策略回測 */}
      <div className="th-surface rounded-2xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="th-text flex items-center gap-2 text-sm font-bold">
            <Activity className="h-4 w-4 text-[var(--accent)]" />
            <span>單股 3 年簡易策略回測（預設投入 10 萬）</span>
            <InfoTooltip
              title="單股 3 年簡易策略回測"
              meaning="以該股過去 3 年日 K 線收盤價模擬全倉買進／賣出，檢驗所選技術策略在這檔股票的歷史適配度。"
              guide="怎麼看：重點比對「策略總報酬」是否打敗「買進持有對照」，並留意「最大回撤」是否在自身可承受範圍（未計手續費與稅）。"
              align="left"
            />
          </div>
          <button
            type="button"
            onClick={onToggleShowBtOnChart}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              showBtOnChart
                ? 'bg-emerald-500 text-slate-950'
                : 'th-accent-btn hover:opacity-90'
            }`}
          >
            {showBtOnChart ? '已標記 B/S（前往圖表）' : '在 K 線圖標記買賣點 B/S'}
          </button>
        </div>

        <div className="mt-3 grid gap-2.5 sm:grid-cols-4">
          <select
            value={btStrategy}
            onChange={(e) => onChangeStrategy(e.target.value as BacktestStrategyId)}
            className="th-input rounded-xl border px-3 py-2 text-xs sm:col-span-2"
          >
            {BACKTEST_STRATEGIES.map((st) => (
              <option key={st.id} value={st.id}>
                {st.name}
              </option>
            ))}
          </select>
          <label className="th-input flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs">
            <span className="th-text-muted shrink-0">停損%</span>
            <input
              type="number"
              min="0"
              max="50"
              value={btStopLoss}
              onChange={(e) => onChangeStopLoss(e.target.value)}
              className="th-text w-full bg-transparent font-mono focus:outline-none"
            />
          </label>
          <label className="th-input flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs">
            <span className="th-text-muted shrink-0">停利%</span>
            <input
              type="number"
              min="0"
              max="200"
              value={btTakeProfit}
              onChange={(e) => onChangeTakeProfit(e.target.value)}
              className="th-text w-full bg-transparent font-mono focus:outline-none"
            />
          </label>
        </div>

        <p className="mt-2 text-[0.75rem] text-slate-400">
          {BACKTEST_STRATEGIES.find((s) => s.id === btStrategy)?.desc}（0 代表不啟用停損/停利）
        </p>

        {backtestResult ? (
          <>
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
              {[
                {
                  label: '策略總報酬',
                  val: `${backtestResult.totalReturnPct >= 0 ? '+' : ''}${backtestResult.totalReturnPct}%`,
                  cls: backtestResult.totalReturnPct >= 0 ? sem.posText : sem.negText,
                  meaning: '過去 3 年嚴格照此策略與停損／停利規則操作的累計複利報酬率。',
                  guide: '怎麼看：需與右側「買進持有對照」比較，若長期跑贏且回撤更小，代表該策略適合這檔個股。',
                  align: 'left' as const,
                },
                {
                  label: '買進持有對照',
                  val: `${backtestResult.buyHoldReturnPct >= 0 ? '+' : ''}${backtestResult.buyHoldReturnPct}%`,
                  cls: 'text-slate-200',
                  meaning: '3 年前第一天直接買進並一路抱到今天完全不動的累計報酬率（Buy & Hold）。',
                  guide: '怎麼看：用來當作基準線；如果策略總報酬低於買進持有，代表頻繁進出反而不如長抱。',
                  align: 'center' as const,
                },
                {
                  label: '勝率',
                  val: `${backtestResult.winRatePct}%`,
                  cls: 'text-sky-300',
                  meaning: '所有已平倉交易中，獲利（報酬 > 0%）的交易筆數占比。',
                  guide: '怎麼看：趨勢策略勝率通常落在 35%～50%（靠大賺小賠取勝），並非勝率越高就一定越賺。',
                  align: 'center' as const,
                },
                {
                  label: '最大回撤',
                  val: `-${backtestResult.maxDrawdownPct}%`,
                  cls: 'text-amber-300',
                  meaning: '回測期間資金從歷史最高點往下跌到最低谷的最大跌幅（Max Drawdown）。',
                  guide: '怎麼看：數值越小越穩健；若超過 -30% 代表波動劇烈，實戰需嚴格控管倉位或縮緊停損。',
                  align: 'center' as const,
                },
                {
                  label: '交易次數',
                  val: `${backtestResult.tradeCount} 次`,
                  cls: 'text-slate-200',
                  meaning: '近 3 年內策略觸發完整買進與賣出的總次數。',
                  guide: '怎麼看：樣本太少（如 <5 次）統計參考性偏低；過於頻繁（如 >60 次）則實戰會被手續費吃掉利潤。',
                  align: 'right' as const,
                },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-center"
                >
                  <div className="flex items-center justify-center gap-1 text-[0.75rem] text-slate-400">
                    <span>{stat.label}</span>
                    <InfoTooltip
                      title={stat.label}
                      meaning={stat.meaning}
                      guide={stat.guide}
                      align={stat.align}
                    />
                  </div>
                  <div className={`mt-1 font-mono text-base font-bold ${stat.cls}`}>
                    {stat.val}
                  </div>
                </div>
              ))}
            </div>

            {backtestResult.trades.length > 0 && (
              <div className="mt-4 max-h-48 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/40">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-900 text-slate-400">
                    <tr>
                      <th className="px-3 py-2">進場日</th>
                      <th className="px-3 py-2">進場價</th>
                      <th className="px-3 py-2">出場日</th>
                      <th className="px-3 py-2">出場價</th>
                      <th className="px-3 py-2 text-right">報酬</th>
                      <th className="px-3 py-2">原因</th>
                    </tr>
                  </thead>
                  <tbody>
                    {backtestResult.trades.slice(0, 20).map((tr, i) => (
                      <tr key={`${tr.entryDate}-${i}`} className="border-t border-slate-800/60">
                        <td className="px-3 py-1.5 font-mono text-slate-300">{tr.entryDate}</td>
                        <td className="px-3 py-1.5 font-mono text-slate-200">{tr.entryPrice}</td>
                        <td className="px-3 py-1.5 font-mono text-slate-300">{tr.exitDate}</td>
                        <td className="px-3 py-1.5 font-mono text-slate-200">{tr.exitPrice}</td>
                        <td
                          className={`px-3 py-1.5 text-right font-mono font-semibold ${
                            tr.returnPct >= 0 ? sem.posText : sem.negText
                          }`}
                        >
                          {tr.returnPct >= 0 ? `+${tr.returnPct}%` : `${tr.returnPct}%`}
                        </td>
                        <td className="px-3 py-1.5 text-slate-400">{tr.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : (
          <p className="mt-3 text-xs text-slate-400">資料筆數不足，無法執行回測。</p>
        )}
      </div>

      {/* 進出場盈虧比計算機 */}
      <div className="th-surface rounded-2xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="th-text flex items-center gap-2 text-sm font-bold">
            <Calculator className="h-4 w-4 text-emerald-500" />
            <span>
              {isShortMode
                ? '進出場盈虧比計算機（作空試算模式）'
                : '進出場盈虧比計算機（自動存於手機本地）'}
            </span>
            <InfoTooltip
              title="進出場盈虧比計算機"
              meaning={
                isShortMode
                  ? '作空模式預設帶入該股上方壓力價作「防守停損」、下方支撐價作「目標停利」，協助評估放空或避險盈虧比。'
                  : '做多模式預設帶入該股下方支撐價作「防守停損」、上方壓力價作「目標停利」，協助下單前先算好風險與報酬。'
              }
              guide="怎麼看：可直接修改四格數值，或點右側一鍵重設按鈕恢復最新技術價位；計算採純價差，未含手續費、證交稅與融券費。"
              align="left"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                const smart = deriveSmartPlanLevels(
                  snap,
                  activeAnalysis,
                  isShortMode ? 'short' : 'long'
                );
                onUpdatePlanField(smart);
              }}
              className="th-subtle th-text-sub rounded-lg border px-2.5 py-1 text-[0.75rem] font-medium transition hover:opacity-85"
              title={
                isShortMode
                  ? '一鍵帶入作空參考：上方壓力價作停損、下方支撐價作目標'
                  : '一鍵帶入做多參考：下方支撐價作停損、上方壓力價作目標'
              }
            >
              {isShortMode ? '套用壓力/支撐' : '套用支撐/壓力'}
            </button>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--accent)]">
              <input
                type="checkbox"
                checked={plan.showOnChart}
                onChange={(e) => onUpdatePlanField({ showOnChart: e.target.checked })}
                className="rounded"
              />
              畫在 K 線圖上
            </label>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {[
            { key: 'entryPrice' as const, label: '預計進場價' },
            { key: 'stopLossPrice' as const, label: '防守停損價' },
            { key: 'targetPrice' as const, label: '目標停利價' },
            { key: 'budget' as const, label: '預計投入資金' },
          ].map((f) => (
            <div key={f.key} className="th-input rounded-xl border p-2.5 text-center">
              <div className="th-text-muted text-[0.75rem]">{f.label}</div>
              <input
                type="number"
                step="0.1"
                value={plan[f.key]}
                onChange={(e) => onUpdatePlanField({ [f.key]: e.target.value })}
                className="th-text mt-1 w-full bg-transparent text-center font-mono text-sm font-semibold focus:outline-none"
              />
            </div>
          ))}
        </div>

        {rrStats ? (
          <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl bg-slate-950/70 p-3 text-center">
              <div className="flex items-center justify-center gap-1 text-[0.75rem] text-slate-400">
                <span>風險報酬比 (R:R)</span>
                <InfoTooltip
                  title="風險報酬比 (R:R)"
                  meaning="公式：(目標價 − 進場價) ÷ (進場價 − 停損價)，代表每承擔 1 元風險可換取多少潛在報酬。"
                  guide="怎麼看：一般建議 ≥ 1 : 2 以上才值得出手；若低於 1 : 1 代表賠的比賺的多，進場點位不理想。"
                  align="left"
                />
              </div>
              <div className="mt-1 font-mono text-base font-bold text-sky-300">
                1 : {rrStats.rrRatio}
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/70 p-3 text-center">
              <div className="flex items-center justify-center gap-1 text-[0.75rem] text-slate-400">
                <span>可買股數</span>
                <InfoTooltip
                  title="可買股數"
                  meaning="公式：無條件捨去（預計投入資金 ÷ 預計進場價），算出實際能買進的整股數量（含零股）。"
                  guide="怎麼看：因為無法買 0.x 股，實際動用本金會略低於預計投入資金。"
                  align="center"
                />
              </div>
              <div className="mt-1 font-mono text-base font-bold text-slate-100">
                {rrStats.shares.toLocaleString()} 股
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/70 p-3 text-center">
              <div className="flex items-center justify-center gap-1 text-[0.75rem] text-slate-400">
                <span>潛在虧損 (-{rrStats.riskPct}%)</span>
                <InfoTooltip
                  title="潛在虧損金額"
                  meaning="公式：可買股數 × (防守停損價 − 預計進場價)，即跌破防守位嚴格停損時的預估損失金額。"
                  guide="怎麼看：採純價差計算（未含券商手續費與證交稅），建議單筆虧損控制在總資金 1%～2% 以內。"
                  align="center"
                />
              </div>
              <div className={`mt-1 font-mono text-base font-bold ${sem.negText}`}>
                -{rrStats.estLoss.toLocaleString()}
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/70 p-3 text-center">
              <div className="flex items-center justify-center gap-1 text-[0.75rem] text-slate-400">
                <span>潛在獲利 (+{rrStats.rewardPct}%)</span>
                <InfoTooltip
                  title="潛在獲利金額"
                  meaning="公式：可買股數 × (目標停利價 − 預計進場價)，即漲抵目標壓力位時的預估獲利金額。"
                  guide="怎麼看：採純價差計算（未含券商手續費與證交稅），可搭配上方壓力線評估達成機率。"
                  align="right"
                />
              </div>
              <div className={`mt-1 font-mono text-base font-bold ${sem.posText}`}>
                +{rrStats.estGain.toLocaleString()}
              </div>
            </div>
          </div>
        ) : (
          <p className="mt-2 text-xs text-amber-300/80">
            {isShortMode
              ? '作空模式請確認：防守停損價 > 進場價 > 目標停利價（或點右上「套用壓力/支撐」一鍵帶入）。'
              : '做多模式請確認：目標停利價 > 進場價 > 防守停損價（或點右上「套用支撐/壓力」一鍵帶入）。'}
          </p>
        )}
      </div>

      {/* 輕量持股成本與未實現損益追蹤 */}
      <div className="th-surface rounded-2xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="th-text flex items-center gap-2 text-sm font-bold">
            <Briefcase className="h-4 w-4 text-[var(--accent)]" />
            <span>我的持股紀錄（未實現損益追蹤）</span>
            <InfoTooltip
              title="輕量持股追蹤"
              meaning="填寫持有股數與平均成本價後，系統會自動計算目前未實現損益，並同步彙總於「自選股」頂部總損益列（未填即純觀察股）。"
              guide="怎麼看：資料僅存於手機本機 localStorage，可隨「設定 → 同步碼 / JSON 備份」跨裝置同步，不含券商手續費與證交稅。"
              align="left"
            />
          </div>
          <div className="flex items-center gap-2">
            <div className="th-subtle inline-flex rounded-lg border p-0.5 text-[0.75rem]">
              <button
                type="button"
                onClick={() => onUpdatePosition({ ...pos, direction: 'long' })}
                className={`rounded-md px-2 py-0.5 font-medium transition ${
                  pos.direction === 'long' ? 'th-accent-btn' : 'th-text-sub'
                }`}
              >
                做多持有
              </button>
              <button
                type="button"
                onClick={() => onUpdatePosition({ ...pos, direction: 'short' })}
                className={`rounded-md px-2 py-0.5 font-medium transition ${
                  pos.direction === 'short' ? 'th-accent-btn' : 'th-text-sub'
                }`}
              >
                融券空單
              </button>
            </div>
            {posPnl && onClosePosition && (
              <button
                type="button"
                onClick={() => {
                  setClosePriceInput(String(snap.close));
                  setShowCloseForm((v) => !v);
                }}
                className="th-accent-soft inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[0.75rem] font-semibold transition hover:opacity-85"
                title="平倉結算並寫入個人交易覆盤日誌"
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> 平倉結算
              </button>
            )}
            {(pos.shares || pos.avgCost) && (
              <button
                type="button"
                onClick={() => onUpdatePosition(null)}
                className="th-subtle th-text-muted inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[0.75rem] hover:text-rose-400"
                title="清除持股紀錄（轉回純觀察股）"
              >
                <Trash2 className="h-3 w-3" /> 清除
              </button>
            )}
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          <div className="th-input rounded-xl border p-2.5 text-center">
            <div className="th-text-muted text-[0.75rem]">持有股數（1張=1000股）</div>
            <input
              type="number"
              min="0"
              step="1"
              value={pos.shares}
              placeholder="例如 1000"
              onChange={(e) => onUpdatePosition({ ...pos, shares: e.target.value })}
              className="th-text mt-1 w-full bg-transparent text-center font-mono text-sm font-semibold focus:outline-none"
            />
          </div>
          <div className="th-input rounded-xl border p-2.5 text-center">
            <div className="th-text-muted text-[0.75rem]">平均成本價</div>
            <input
              type="number"
              min="0"
              step="0.1"
              value={pos.avgCost}
              placeholder={String(snap.close)}
              onChange={(e) => onUpdatePosition({ ...pos, avgCost: e.target.value })}
              className="th-text mt-1 w-full bg-transparent text-center font-mono text-sm font-semibold focus:outline-none"
            />
          </div>
          <div className="th-subtle col-span-2 flex flex-col justify-center rounded-xl border p-2.5 text-center sm:col-span-1">
            <div className="th-text-muted text-[0.75rem]">未實現損益（現價 {snap.close}）</div>
            {posPnl ? (
              <div
                className={`mt-1 font-mono text-sm font-bold ${
                  posPnl.pnlAmount >= 0 ? sem.posText : sem.negText
                }`}
              >
                {posPnl.pnlAmount >= 0 ? '+' : ''}
                {posPnl.pnlAmount.toLocaleString()} ({posPnl.pnlPct >= 0 ? '+' : ''}
                {posPnl.pnlPct}%)
              </div>
            ) : (
              <div className="th-text-muted mt-1 text-xs">輸入股數與均價即自動試算</div>
            )}
          </div>
        </div>

        {showCloseForm && posPnl && (
          <div className="th-subtle mt-3 space-y-2.5 rounded-xl border p-3">
            <div className="th-text text-xs font-semibold">
              平倉結算入帳（將轉入「績效 → 我的交易覆盤」並清空現行持倉）
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="th-input flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs">
                <span className="th-text-muted shrink-0">出場價</span>
                <input
                  type="number"
                  step="0.1"
                  value={closePriceInput}
                  onChange={(e) => setClosePriceInput(e.target.value)}
                  className="th-text w-full bg-transparent font-mono focus:outline-none"
                />
              </label>
              <input
                type="text"
                value={closeNote}
                onChange={(e) => setCloseNote(e.target.value)}
                placeholder="覆盤檢討（如：達停利分批出場／破月線嚴守停損）"
                className="th-input th-text rounded-lg border px-2.5 py-1.5 text-xs focus:outline-none sm:col-span-2"
              />
            </div>
            <div className="flex items-center justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setShowCloseForm(false)}
                className="th-surface th-text-sub rounded-lg border px-3 py-1"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleConfirmClosePosition}
                className="th-accent-btn rounded-lg px-3 py-1 font-semibold"
              >
                確認結算入帳
              </button>
            </div>
          </div>
        )}

        {closedNotice && (
          <p className="mt-2.5 text-xs font-medium text-emerald-400">{closedNotice}</p>
        )}
      </div>
    </div>
  );
}
