import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Award,
  BarChart3,
  BookOpenCheck,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  BenchmarkPoint,
  EvalHorizon,
  KlinePoint,
  LocalUserData,
  SkillManifestItem,
  StockDetailData,
  StockSnapshot,
} from '../types';
import {
  BEAR_THRESHOLD,
  BULL_THRESHOLD,
  evaluateWatchlistAnalysts,
  getEffectiveWeights,
} from '../utils/analystEval';
import { getSemanticColors } from '../utils/colorScheme';
import {
  buildTradeJournalCsv,
  computePortfolioVsBenchmark,
  summarizeMonthlyJournal,
  summarizeTradeJournal,
} from '../utils/marketAnalytics';
import { InfoTooltip } from './InfoTooltip';

interface AnalystPerformancePageProps {
  watchedStocks: StockSnapshot[];
  skills: SkillManifestItem[];
  twBenchmark: BenchmarkPoint[];
  userData: LocalUserData;
  onChangeHorizon: (h: EvalHorizon) => void;
  onApplyDynamicWeights: (weights: Record<string, number>, mode: 'dynamic' | 'custom') => void;
  onSyncDynamicWeights: (weights: Record<string, number>) => void;
  onDeleteJournalEntry: (id: string) => void;
}

export function AnalystPerformancePage({
  watchedStocks,
  skills,
  twBenchmark,
  userData,
  onChangeHorizon,
  onApplyDynamicWeights,
  onSyncDynamicWeights,
  onDeleteJournalEntry,
}: AnalystPerformancePageProps) {
  const [subView, setSubView] = useState<'replay' | 'logs' | 'journal'>('replay');
  const [portfolioMode, setPortfolioMode] = useState<'equal' | 'holdings'>('equal');
  const journalSummary = useMemo(
    () => summarizeTradeJournal(userData.tradeJournal),
    [userData.tradeJournal]
  );
  const monthlyJournal = useMemo(
    () => summarizeMonthlyJournal(userData.tradeJournal).slice(0, 6),
    [userData.tradeJournal]
  );
  const hasHoldings = useMemo(
    () => Object.values(userData.positions).some((p) => Number(p.shares) > 0 && Number(p.avgCost) > 0),
    [userData.positions]
  );

  const handleExportJournalCsv = () => {
    if (userData.tradeJournal.length === 0) return;
    const csv = buildTradeJournalCsv(userData.tradeJournal);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stock-check-journal-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const [details, setDetails] = useState<StockDetailData[]>([]);
  const [vixBars, setVixBars] = useState<KlinePoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [symbolFilter, setSymbolFilter] = useState<string>('ALL');
  const [dateFilter, setDateFilter] = useState<string>('LATEST');
  const [hitFilter, setHitFilter] = useState<'ALL' | 'HIT' | 'MISS' | 'NEUTRAL'>('ALL');
  const [logDateFilter, setLogDateFilter] = useState<string>('LATEST');
  const [logSymbolFilter, setLogSymbolFilter] = useState<string>('ALL');
  const [appliedHint, setAppliedHint] = useState<string | null>(null);

  const watchKeys = useMemo(
    () => watchedStocks.map((s) => `${s.market}_${s.symbol}`).join(','),
    [watchedStocks]
  );

  // 載入 VIX 近 3 年日 K 供歷史大盤濾網回放使用
  useEffect(() => {
    let active = true;
    fetch('./data/kline/IDX_VIX.json')
      .then((r) => (r.ok ? (r.json() as Promise<{ kline?: KlinePoint[] }>) : null))
      .then((data) => {
        if (active && data?.kline) setVixBars(data.kline);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // 載入所有自選股的近 3 年 K 線與 60 日籌碼供回放驗證
  useEffect(() => {
    if (watchedStocks.length === 0) {
      setDetails([]);
      return;
    }
    let active = true;
    setLoading(true);
    Promise.all(
      watchedStocks.map((s) =>
        fetch(`./data/kline/${s.market}_${s.symbol}.json`)
          .then((r) => (r.ok ? (r.json() as Promise<StockDetailData>) : null))
          .catch(() => null)
      )
    )
      .then((res) => {
        if (active) {
          setDetails(res.filter((x): x is StockDetailData => Boolean(x)));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [watchKeys]);

  const effectiveWeights = useMemo(
    () => getEffectiveWeights(skills, userData),
    [skills, userData]
  );

  const evalResult = useMemo(() => {
    if (details.length === 0) return null;
    return evaluateWatchlistAnalysts(
      details,
      userData.evalHorizon,
      skills,
      effectiveWeights,
      twBenchmark,
      vixBars
    );
  }, [details, userData.evalHorizon, skills, effectiveWeights, twBenchmark, vixBars]);

  // 若使用者正處於「自動動態權重」模式，算出新建議權重時自動同步
  useEffect(() => {
    if (!evalResult) return;
    if (userData.weightMode === 'dynamic') {
      const currStr = JSON.stringify(userData.dynamicWeights);
      const nextStr = JSON.stringify(evalResult.suggestedWeights);
      if (currStr !== nextStr) {
        onSyncDynamicWeights(evalResult.suggestedWeights);
      }
    }
  }, [evalResult, userData.weightMode, userData.dynamicWeights, onSyncDynamicWeights]);

  const availableDates = useMemo(() => {
    if (!evalResult) return [];
    const set = new Set(evalResult.recentRecords.map((r) => r.date));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [evalResult]);

  const effectiveDateFilter =
    dateFilter === 'LATEST'
      ? availableDates[0] || 'ALL'
      : dateFilter !== 'ALL' && !availableDates.includes(dateFilter)
        ? availableDates[0] || 'ALL'
        : dateFilter;

  const filteredRecords = useMemo(() => {
    if (!evalResult) return [];
    return evalResult.recentRecords.filter((r) => {
      if (symbolFilter !== 'ALL' && r.symbol !== symbolFilter) return false;
      if (effectiveDateFilter !== 'ALL' && r.date !== effectiveDateFilter) return false;
      if (hitFilter === 'HIT' && r.isHit !== true) return false;
      if (hitFilter === 'MISS' && r.isHit !== false) return false;
      if (hitFilter === 'NEUTRAL' && r.isHit !== null) return false;
      return true;
    });
  }, [evalResult, symbolFilter, effectiveDateFilter, hitFilter]);

  const availableLogDates = useMemo(() => {
    const set = new Set(userData.dailyScoreLogs.map((l) => l.date));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [userData.dailyScoreLogs]);

  const effectiveLogDate =
    logDateFilter === 'LATEST'
      ? availableLogDates[0] || 'ALL'
      : logDateFilter !== 'ALL' && !availableLogDates.includes(logDateFilter)
        ? availableLogDates[0] || 'ALL'
        : logDateFilter;

  const filteredLogs = useMemo(() => {
    return [...userData.dailyScoreLogs]
      .reverse()
      .filter((log) => {
        if (effectiveLogDate !== 'ALL' && log.date !== effectiveLogDate) return false;
        if (logSymbolFilter !== 'ALL' && log.symbol !== logSymbolFilter) return false;
        return true;
      });
  }, [userData.dailyScoreLogs, effectiveLogDate, logSymbolFilter]);

  const sem = getSemanticColors(userData.colorConvention);

  const formatPctClass = (pct: number) => {
    if (userData.colorConvention === 'tw') {
      return pct >= 0 ? 'th-price-up-tw' : 'th-price-down-tw';
    }
    return pct >= 0 ? 'th-price-down-tw' : 'th-price-up-tw';
  };

  const handleApply = (mode: 'dynamic' | 'custom') => {
    if (!evalResult) return;
    onApplyDynamicWeights(evalResult.suggestedWeights, mode);
    setAppliedHint(
      mode === 'dynamic'
        ? '已切換為「自動動態權重」，全站卡片與會診分數已即時更新！'
        : '已將建議權重複製到「手動自訂」，可至設定頁微調！'
    );
    setTimeout(() => setAppliedHint(null), 4000);
  };

  if (watchedStocks.length === 0) {
    return (
      <div className="th-surface th-text-muted rounded-2xl border p-10 text-center text-sm">
        請先在「每日精選」或「動態篩選」加入至少 1 檔自選股，系統就能立刻回放驗證 6 位專科分析師的歷史準度與動態權重！
      </div>
    );
  }

  return (
    <section className="space-y-4">
      {/* 頂部控制列：驗證週期 ＋ 雙軌模式 ＋ 動態權重套用 */}
      <div className="th-surface flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border p-3 shadow-sm sm:gap-3 sm:p-4">
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:gap-2.5">
          <div className="th-subtle grid w-full grid-cols-3 rounded-xl border p-1 text-xs sm:inline-flex sm:w-auto">
            <button
              type="button"
              onClick={() => setSubView('replay')}
              className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 font-semibold whitespace-nowrap transition sm:gap-1.5 sm:px-3 sm:py-1 ${
                subView === 'replay' ? 'th-accent-btn' : 'th-text-sub'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5 shrink-0" />
              <span className="sm:hidden">60日回放</span>
              <span className="hidden sm:inline">60 日歷史回放驗證</span>
            </button>
            <button
              type="button"
              onClick={() => setSubView('logs')}
              className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 font-semibold whitespace-nowrap transition sm:gap-1.5 sm:px-3 sm:py-1 ${
                subView === 'logs' ? 'th-accent-btn' : 'th-text-sub'
              }`}
            >
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span className="sm:hidden">打卡 ({userData.dailyScoreLogs.length})</span>
              <span className="hidden sm:inline">實盤打卡 ({userData.dailyScoreLogs.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubView('journal')}
              className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 font-semibold whitespace-nowrap transition sm:gap-1.5 sm:px-3 sm:py-1 ${
                subView === 'journal' ? 'th-accent-btn' : 'th-text-sub'
              }`}
            >
              <BookOpenCheck className="h-3.5 w-3.5 shrink-0" />
              <span className="sm:hidden">覆盤 ({userData.tradeJournal.length})</span>
              <span className="hidden sm:inline">我的交易覆盤 ({userData.tradeJournal.length})</span>
            </button>
          </div>

          {subView === 'replay' && (
            <div className="th-subtle inline-flex flex-wrap items-center gap-1 rounded-xl border p-1 text-xs">
              <span className="th-text-muted inline-flex items-center gap-1 px-2 text-[0.75rem]">
                <span>驗證週期</span>
                <InfoTooltip
                  title="驗證週期 (T+N)"
                  meaning="以評分當天收盤買進後，經過 N 個交易日的實際漲跌幅來驗證分析師準不準。"
                  guide="怎麼看：T+1 看隔日短線反應；T+5（一週）最適合波段選股；T+20（一月）適合中長線與基本面驗證。"
                  align="left"
                />
              </span>
              {([1, 5, 20] as const).map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => onChangeHorizon(h)}
                  className={`rounded-lg px-2.5 py-1 font-mono font-semibold transition ${
                    userData.evalHorizon === h ? 'th-accent-soft' : 'th-text-sub'
                  }`}
                >
                  T+{h}
                </button>
              ))}
            </div>
          )}
        </div>

        {evalResult && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleApply('dynamic')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                userData.weightMode === 'dynamic'
                  ? 'border border-emerald-500/50 bg-emerald-500/20 text-emerald-400'
                  : 'th-accent-btn hover:opacity-90'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {userData.weightMode === 'dynamic' ? '已啟用自動動態權重' : '啟用自動動態權重'}
            </button>
            <button
              type="button"
              onClick={() => handleApply('custom')}
              className="th-subtle th-text-sub inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition hover:opacity-85"
            >
              <Sliders className="h-3.5 w-3.5" />
              套用為手動權重
            </button>
          </div>
        )}
      </div>

      {appliedHint && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-400">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {appliedHint}
        </div>
      )}

      {subView === 'replay' ? (
        loading ? (
          <div className="th-surface th-text-muted flex h-64 items-center justify-center rounded-2xl border text-sm">
            <Loader2 className="mr-2 h-5 w-5 animate-spin text-[var(--accent)]" />
            正在回放驗證 {watchedStocks.length} 檔自選股近 60 日表現...
          </div>
        ) : evalResult ? (
          <>
            {/* 4 張總覽 KPI 卡 */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
              <div className="th-surface min-w-0 rounded-2xl border p-3 sm:p-3.5">
                <div className="th-text-muted flex items-center gap-1 text-[0.75rem] leading-snug">
                  <span className="truncate">權重模式</span>
                  <InfoTooltip
                    title="權重模式"
                    meaning="決定全站綜合總分如何分配給 7 位專科分析師。"
                    guide="怎麼看：預設＝固定比例；手動＝設定頁自調；自動動態＝依本頁歷史準度自動加權表現好的分析師。"
                    align="left"
                  />
                </div>
                <div className="th-text mt-1 truncate text-sm font-bold sm:text-base">
                  {userData.weightMode === 'dynamic'
                    ? '自動動態權重'
                    : userData.weightMode === 'custom'
                      ? '手動自訂權重'
                      : '系統預設權重'}
                </div>
                <div className="th-text-muted mt-0.5 text-[0.6875rem]">
                  自選股驗證：{evalResult.stockCount} 檔
                </div>
              </div>

              <div className="th-surface min-w-0 rounded-2xl border p-3 sm:p-3.5">
                <div className="th-text-muted flex items-center gap-1 text-[0.75rem] leading-snug">
                  <span className="truncate">綜合命中率 (T+{evalResult.horizon})</span>
                  <InfoTooltip
                    title="綜合方向命中率"
                    meaning={`綜合評分給出明確多空方向（≥${BULL_THRESHOLD} 看多或 ≤${BEAR_THRESHOLD} 看空）時，後續 T+N 實際漲跌方向符合的比例。`}
                    guide={`怎麼看：>55%（${sem.posWord}）代表策略具正向優勢；48%～55%（黃）普通；<48%（${sem.negWord}）建議切換週期或啟用動態權重。`}
                    align="center"
                  />
                </div>
                <div
                  className={`mt-1 font-mono text-sm font-bold sm:text-base ${
                    (evalResult.overallHitRatePct ?? 0) >= 55
                      ? sem.posText
                      : (evalResult.overallHitRatePct ?? 0) >= 48
                        ? sem.warnText
                        : sem.negText
                  }`}
                >
                  {evalResult.overallHitRatePct != null
                    ? `${evalResult.overallHitRatePct}%`
                    : '樣本不足'}
                </div>
                <div className="th-text-muted mt-0.5 text-[0.6875rem]">
                  有效訊號：{evalResult.totalSamples} 筆
                </div>
              </div>

              <div className="th-surface min-w-0 rounded-2xl border p-3 sm:p-3.5">
                <div className="th-text-muted flex items-center gap-1 text-[0.75rem] leading-snug">
                  <span className="truncate">偏多均報 (≥{BULL_THRESHOLD})</span>
                  <InfoTooltip
                    title="高分偏多平均報酬"
                    meaning={`所有綜合評分達 ${BULL_THRESHOLD} 分以上的明確看多訊號，在持有 N 個交易日後的平均漲跌幅。`}
                    guide="怎麼看：數值為正且越高，代表高分訊號越能帶來實質波段正報酬；若為負值代表近期大盤回檔或需調權重。"
                    align="center"
                  />
                </div>
                <div
                  className={`mt-1 font-mono text-sm font-bold sm:text-base ${
                    evalResult.overallBullAvgReturnPct != null
                      ? formatPctClass(evalResult.overallBullAvgReturnPct)
                      : 'th-text'
                  }`}
                >
                  {evalResult.overallBullAvgReturnPct != null
                    ? `${evalResult.overallBullAvgReturnPct >= 0 ? '+' : ''}${evalResult.overallBullAvgReturnPct}%`
                    : '-'}
                </div>
                <div className="th-text-muted mt-0.5 text-[0.6875rem]">
                  持倉 {evalResult.horizon} 日均值
                </div>
              </div>

              <div className="th-surface min-w-0 rounded-2xl border p-3 sm:p-3.5">
                <div className="th-text-muted flex items-center gap-1 text-[0.75rem] leading-snug">
                  <span className="truncate">防過擬合保護</span>
                  <InfoTooltip
                    title="動態權重防過擬合保護"
                    meaning="自動動態權重會把單一分析師的占比限制在 5%～45% 之間。"
                    guide="怎麼看：避免某位分析師因短期運氣好就獨佔 100% 權重，確保多維度互補的穩定性。"
                    align="right"
                  />
                </div>
                <div className="th-text mt-1 font-mono text-sm font-bold sm:text-base">5% ～ 45%</div>
                <div className="th-text-muted mt-0.5 text-[0.6875rem]">
                  單一權重安全上下限
                </div>
              </div>
            </div>

            {/* 6 位分析師準度排行榜與動態權重對比 */}
            <div className="th-surface rounded-2xl border p-4 shadow-sm">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="th-text flex items-center gap-2 text-sm font-bold">
                  <Award className="h-4 w-4 text-[var(--accent)]" />
                  <span>專科分析師準度排行榜（對照 T+{evalResult.horizon} 實際漲跌）</span>
                  <InfoTooltip
                    title="專科分析師準度排行榜"
                    meaning={`依過去 60 個交易日對你自選股的獨立命中率排序（命中標準：≥${BULL_THRESHOLD} 且上漲，或 ≤${BEAR_THRESHOLD} 且下跌；風控師已套用當日加權 MA20 與 VIX 大盤濾網）。`}
                    guide={`怎麼看：右上角為命中率（${sem.posWord} ≥55% 優秀）；下方顯示目前權重 vs. 動態建議權重，${sem.posWord}字 +X% 代表近期準度與報酬兼優建議加權。`}
                    align="left"
                  />
                </div>
              </div>

              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {evalResult.analysts.map((a, idx) => {
                  const currW = effectiveWeights[a.skillId] ?? 0;
                  const diffW = Math.round((a.suggestedWeight - currW) * 100);
                  const hitRate = a.hitRatePct;
                  return (
                    <div key={a.skillId} className="th-subtle rounded-xl border p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="th-accent-soft flex h-6 w-6 items-center justify-center rounded-lg border font-mono text-xs font-bold">
                            {idx + 1}
                          </span>
                          <span className="th-text text-xs font-bold">{a.displayName}</span>
                        </div>
                        <span
                          className={`font-mono text-sm font-bold ${
                            hitRate == null
                              ? 'th-text-muted'
                              : hitRate >= 55
                                ? sem.posText
                                : hitRate >= 48
                                  ? sem.warnText
                                  : sem.negText
                          }`}
                        >
                          {hitRate != null ? `${hitRate}%` : '無歷史樣本'}
                        </span>
                      </div>

                      {/* 命中率進度條 */}
                      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-500/15">
                        <div
                          className={`h-full rounded-full transition-all ${
                            hitRate == null
                              ? 'bg-slate-500/40'
                              : hitRate >= 55
                                ? sem.posBg
                                : hitRate >= 48
                                  ? sem.warnBg
                                  : sem.negBg
                          }`}
                          style={{ width: `${Math.min(100, Math.max(8, hitRate ?? 50))}%` }}
                        />
                      </div>

                      <div className="th-text-sub mt-2.5 flex items-center justify-between font-mono text-[0.75rem]">
                        <span className="inline-flex items-center gap-1">
                          <span>偏多均報</span>
                          <InfoTooltip
                            title={`偏多訊號平均報酬 (≥${BULL_THRESHOLD}分)`}
                            meaning={`這位分析師給出明確看多訊號（≥${BULL_THRESHOLD} 分）後，持有 N 個交易日的平均漲跌幅。`}
                            guide="怎麼看：正值越高代表跟著他看多越賺錢；若命中率高但偏多均報為負，代表他看空逃頂較準、看多偏弱，動態權重會自動調降。"
                            align="left"
                          />
                          <span>：</span>
                          <strong
                            className={
                              a.bullAvgReturnPct != null
                                ? formatPctClass(a.bullAvgReturnPct)
                                : 'th-text-muted'
                            }
                          >
                            {a.bullAvgReturnPct != null
                              ? `${a.bullAvgReturnPct >= 0 ? '+' : ''}${a.bullAvgReturnPct}%`
                              : '-'}
                          </strong>
                        </span>
                        <span className="th-text-muted inline-flex items-center gap-1">
                          <span>樣本 {a.signalCount}</span>
                          <InfoTooltip
                            title="有效方向訊號樣本數"
                            meaning={`近 60 個交易日內，該分析師明確表態（看多 ≥${BULL_THRESHOLD} 或看空 ≤${BEAR_THRESHOLD}）的總次數（不含 43～64 分中性觀望）。`}
                            guide="怎麼看：樣本數越多，命中率與偏多均報的統計可信度越高。"
                            align="right"
                          />
                        </span>
                      </div>

                      {/* 看多勝率 vs. 看空勝率雙拆解 */}
                      <div className="th-text-muted mt-1.5 flex items-center justify-between font-mono text-[0.6875rem]">
                        <span>
                          看多勝率{' '}
                          <strong
                            className={
                              a.bullHitRatePct == null
                                ? 'th-text-muted'
                                : a.bullHitRatePct >= 55
                                  ? sem.posText
                                  : a.bullHitRatePct >= 48
                                    ? sem.warnText
                                    : sem.negText
                            }
                          >
                            {a.bullHitRatePct != null ? `${a.bullHitRatePct}%` : '-'}
                          </strong>
                          <span className="opacity-70"> ({a.bullCount})</span>
                        </span>
                        <span>
                          看空勝率{' '}
                          <strong
                            className={
                              a.bearHitRatePct == null
                                ? 'th-text-muted'
                                : a.bearHitRatePct >= 55
                                  ? sem.posText
                                  : a.bearHitRatePct >= 48
                                    ? sem.warnText
                                    : sem.negText
                            }
                          >
                            {a.bearHitRatePct != null ? `${a.bearHitRatePct}%` : '-'}
                          </strong>
                          <span className="opacity-70"> ({a.bearCount})</span>
                        </span>
                      </div>

                      <div className="th-border mt-2 flex items-center justify-between border-t pt-2 font-mono text-[0.75rem]">
                        <span className="th-text-muted inline-flex items-center gap-1">
                          <span>
                            目前 {Math.round(currW * 100)}% → 動態建議{' '}
                            <strong className="text-[var(--accent)]">
                              {Math.round(a.suggestedWeight * 100)}%
                            </strong>
                          </span>
                          <InfoTooltip
                            title="動態建議權重"
                            meaning="綜合該分析師的「方向命中率」與「偏多平均報酬」自動算出，並限制在 5%～45% 防過擬合。"
                            guide={`怎麼看：${sem.posWord}字 +X% 代表近期準度與報酬兼優建議加權；${sem.negWord}字 -X% 代表建議降權。`}
                            align="left"
                          />
                        </span>
                        {diffW !== 0 && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[0.6875rem] font-semibold ${
                              diffW > 0 ? sem.posPill : sem.negPill
                            }`}
                          >
                            {diffW > 0 ? `+${diffW}%` : `${diffW}%`}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 自選股逐日驗證明細表 */}
            <div className="th-surface rounded-2xl border p-4 shadow-sm">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="th-text flex items-center gap-2 text-sm font-bold">
                  <Activity className="h-4 w-4 text-[var(--accent)]" />
                  <span>自選股逐日驗證明細（{filteredRecords.length} 筆）</span>
                  <InfoTooltip
                    title="自選股逐日驗證明細"
                    meaning="把每一檔自選股在該交易日的實際後續漲跌，與各分析師當天的預判並排比對。"
                    guide={`怎麼看：${sem.posWord}「多✓/空✓」代表猜對方向、${sem.negWord}「多✕/空✕」代表猜反、「—」代表中性未表態；滑鼠移到格子上看原始分數。`}
                    align="left"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={effectiveDateFilter}
                    onChange={(e) => setDateFilter(e.target.value)}
                    className="th-input rounded-xl border px-2.5 py-1.5 font-mono text-xs"
                  >
                    <option value="ALL">全部日期 ({availableDates.length} 天)</option>
                    {availableDates.map((d, idx) => (
                      <option key={d} value={d}>
                        {d}
                        {idx === 0 ? ' (最新)' : ''}
                      </option>
                    ))}
                  </select>
                  <select
                    value={hitFilter}
                    onChange={(e) =>
                      setHitFilter(e.target.value as 'ALL' | 'HIT' | 'MISS' | 'NEUTRAL')
                    }
                    className="th-input rounded-xl border px-2.5 py-1.5 text-xs"
                  >
                    <option value="ALL">全部結果</option>
                    <option value="HIT">僅看 ✓ 命中</option>
                    <option value="MISS">僅看 ✕ 反向</option>
                    <option value="NEUTRAL">僅看中性觀望</option>
                  </select>
                  <select
                    value={symbolFilter}
                    onChange={(e) => setSymbolFilter(e.target.value)}
                    className="th-input rounded-xl border px-2.5 py-1.5 text-xs"
                  >
                    <option value="ALL">全部自選股 ({watchedStocks.length})</option>
                    {watchedStocks.map((s) => (
                      <option key={s.symbol} value={s.symbol}>
                        {s.symbol} {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs whitespace-nowrap">
                  <thead className="th-subtle th-border th-text-muted border-b text-[0.75rem]">
                    <tr>
                      {effectiveDateFilter === 'ALL' && <th className="px-2.5 py-2">日期</th>}
                      <th className="px-2.5 py-2">標的</th>
                      <th className="px-2.5 py-2 text-right">實際 T+{evalResult.horizon}</th>
                      <th className="px-2 py-2 text-center" title="趨勢與動能分析師">趨勢</th>
                      <th className="px-2 py-2 text-center" title="動態籌碼與吸籌分析師">動態籌碼</th>
                      <th className="px-2 py-2 text-center" title="多週期共振分析師">多週期</th>
                      <th className="px-2 py-2 text-center" title="籌碼與資金流分析師">法人流</th>
                      <th className="px-2 py-2 text-center" title="基本面估值分析師">基本面</th>
                      <th className="px-2 py-2 text-center" title="風險控管與綜合總評師">風控</th>
                      <th className="px-2.5 py-2 text-center">綜合結果</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRecords.map((rec, i) => {
                      const analystCols: Array<{ id: string; name: string }> = [
                        { id: 'trend-momentum', name: '趨勢' },
                        { id: 'dynamic-chip', name: '動態籌碼' },
                        { id: 'multi-timeframe', name: '多週期' },
                        { id: 'chip-flow', name: '法人流' },
                        { id: 'fundamental-value', name: '基本面' },
                        { id: 'risk-manager', name: '風控' },
                      ];

                      return (
                        <tr
                          key={`${rec.date}-${rec.symbol}-${i}`}
                          className="th-border border-b last:border-none"
                        >
                          {effectiveDateFilter === 'ALL' && (
                            <td className="th-text-sub px-2.5 py-2 font-mono">{rec.date}</td>
                          )}
                          <td className="px-2.5 py-2">
                            <span className="th-text font-mono font-bold">{rec.symbol}</span>{' '}
                            <span className="th-text-sub">{rec.name}</span>
                          </td>
                          <td
                            className={`px-2.5 py-2 text-right font-mono font-bold ${formatPctClass(
                              rec.futureReturnPct
                            )}`}
                          >
                            {rec.futureReturnPct >= 0
                              ? `+${rec.futureReturnPct.toFixed(2)}%`
                              : `${rec.futureReturnPct.toFixed(2)}%`}
                          </td>

                          {analystCols.map((col) => {
                            const sc = rec.skillScores[col.id];
                            let label = '—';
                            let cellCls = 'th-text-muted';
                            let tip = `${col.name}：${sc ?? '-'} 分（中性未表態）`;
                            if (sc != null) {
                              if (sc >= BULL_THRESHOLD) {
                                const ok = rec.futureReturnPct > 0;
                                label = ok ? '多 ✓' : '多 ✕';
                                cellCls = ok
                                  ? `${sem.posPill} font-semibold`
                                  : `${sem.negPill} font-semibold`;
                                tip = `${col.name}：${sc} 分（看多${ok ? '命中' : '反向'}）`;
                              } else if (sc <= BEAR_THRESHOLD) {
                                const ok = rec.futureReturnPct < 0;
                                label = ok ? '空 ✓' : '空 ✕';
                                cellCls = ok
                                  ? `${sem.posPill} font-semibold`
                                  : `${sem.negPill} font-semibold`;
                                tip = `${col.name}：${sc} 分（看空${ok ? '命中' : '反向'}）`;
                              }
                            }
                            return (
                              <td key={col.id} className="px-1.5 py-2 text-center" title={tip}>
                                <span
                                  className={`inline-block min-w-[38px] rounded-md px-1.5 py-0.5 text-[0.75rem] ${cellCls}`}
                                >
                                  {label}
                                </span>
                              </td>
                            );
                          })}

                          <td
                            className="px-2.5 py-2 text-center"
                            title={`綜合評分：${rec.overallScore} 分`}
                          >
                            {rec.isHit === true ? (
                              <span className={`rounded-full px-2.5 py-0.5 text-[0.6875rem] font-semibold ${sem.posPill}`}>
                                {rec.overallScore >= BULL_THRESHOLD ? '多' : '空'} ✓ ({rec.overallScore})
                              </span>
                            ) : rec.isHit === false ? (
                              <span className={`rounded-full px-2.5 py-0.5 text-[0.6875rem] font-semibold ${sem.negPill}`}>
                                {rec.overallScore >= BULL_THRESHOLD ? '多' : '空'} ✕ ({rec.overallScore})
                              </span>
                            ) : (
                              <span className="th-text-muted text-[0.6875rem]">
                                中性 ({rec.overallScore})
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : null
      ) : (
        /* 每日實盤打卡紀錄視圖 */
        <div className="th-surface rounded-2xl border p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="th-text text-sm font-bold">
              每日實盤評分打卡紀錄（{filteredLogs.length} 筆）
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={effectiveLogDate}
                onChange={(e) => setLogDateFilter(e.target.value)}
                className="th-input rounded-xl border px-2.5 py-1.5 font-mono text-xs"
              >
                <option value="ALL">全部日期 ({availableLogDates.length} 天)</option>
                {availableLogDates.map((d, idx) => (
                  <option key={d} value={d}>
                    {d}
                    {idx === 0 ? ' (最新)' : ''}
                  </option>
                ))}
              </select>
              <select
                value={logSymbolFilter}
                onChange={(e) => setLogSymbolFilter(e.target.value)}
                className="th-input rounded-xl border px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">全部自選股 ({watchedStocks.length})</option>
                {watchedStocks.map((s) => (
                  <option key={s.symbol} value={s.symbol}>
                    {s.symbol} {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {filteredLogs.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="th-subtle th-border th-text-muted border-b text-[0.75rem]">
                  <tr>
                    <th className="px-3 py-2">交易日</th>
                    <th className="px-3 py-2">標的</th>
                    <th className="px-3 py-2 text-right">收盤價</th>
                    <th className="px-3 py-2 text-center">當日綜合分</th>
                    <th className="px-3 py-2">各專科分數快照</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLogs.slice(0, 80).map((log, i) => (
                    <tr
                      key={`${log.date}-${log.stockKey}-${i}`}
                      className="th-border border-b last:border-none"
                    >
                      <td className="th-text-sub px-3 py-2 font-mono">{log.date}</td>
                      <td className="px-3 py-2">
                        <span className="th-text font-mono font-bold">{log.symbol}</span>{' '}
                        <span className="th-text-sub">{log.name}</span>
                      </td>
                      <td className="th-text px-3 py-2 text-right font-mono">{log.close}</td>
                      <td className="px-3 py-2 text-center">
                        <span className="th-accent-soft rounded border px-2 py-0.5 font-mono font-bold">
                          {log.overallScore}
                        </span>
                      </td>
                      <td className="th-text-muted px-3 py-2 font-mono text-[0.6875rem]">
                        {Object.entries(log.skillScores)
                          .map(([k, v]) => `${k.split('-')[0]}:${v}`)
                          .join(' · ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="th-text-muted py-8 text-center text-xs">
              尚無實盤打卡紀錄，系統會在你瀏覽自選股時自動記錄今日快照。
            </div>
          )}
        </div>
      )}

      {/* === 子分頁 3：我的已實現交易覆盤日誌 ＋ 自選組合 vs 大盤回測 === */}
      {subView === 'journal' && (
        <div className="space-y-4">
          {/* 自選／持股組合近 1 年淨值曲線 vs. 台股大盤對照 */}
          {(() => {
            const effectiveMode = portfolioMode === 'holdings' && hasHoldings ? 'holdings' : 'equal';
            const benchComp = computePortfolioVsBenchmark(
              details,
              twBenchmark,
              effectiveMode,
              userData.positions,
              240
            );
            if (!benchComp) return null;
            let minPct = 0;
            let maxPct = 0;
            for (const pt of benchComp.points) {
              if (pt.portfolioPct < minPct) minPct = pt.portfolioPct;
              if (pt.benchmarkPct < minPct) minPct = pt.benchmarkPct;
              if (pt.portfolioPct > maxPct) maxPct = pt.portfolioPct;
              if (pt.benchmarkPct > maxPct) maxPct = pt.benchmarkPct;
            }
            const pad = Math.max(2, (maxPct - minPct) * 0.12);
            const lo = minPct - pad;
            const hi = maxPct + pad;
            const W = 680;
            const H = 156;
            const padL = 44;
            const padR = 12;
            const padT = 10;
            const padB = 18;
            const benchPoints = benchComp.points;
            const toY = (v: number) => padT + ((hi - v) / Math.max(1, hi - lo)) * (H - padT - padB);
            const toPts = (pick: (p: (typeof benchPoints)[number]) => number) =>
              benchPoints
                .map((p, i) => {
                  const x = padL + (i / Math.max(1, benchPoints.length - 1)) * (W - padL - padR);
                  return `${x.toFixed(1)},${toY(pick(p)).toFixed(1)}`;
                })
                .join(' ');
            const zeroY = toY(0);

            return (
              <div className="th-surface rounded-2xl border p-4 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="th-text flex items-center gap-2 text-sm font-bold">
                      <span>自選組合近 1 年淨值 vs. 台股大盤</span>
                      <span className="th-text-muted font-mono text-[0.75rem] font-normal">
                        ({benchComp.stockCount} 檔・{benchComp.startDate} ~ {benchComp.endDate})
                      </span>
                    </div>
                  </div>
                  {hasHoldings && (
                    <div className="th-subtle inline-flex rounded-lg border p-0.5 text-[0.75rem]">
                      <button
                        type="button"
                        onClick={() => setPortfolioMode('equal')}
                        className={`rounded-md px-2.5 py-0.5 font-medium transition ${
                          effectiveMode === 'equal' ? 'th-accent-btn' : 'th-text-sub'
                        }`}
                      >
                        全部自選（等權）
                      </button>
                      <button
                        type="button"
                        onClick={() => setPortfolioMode('holdings')}
                        className={`rounded-md px-2.5 py-0.5 font-medium transition ${
                          effectiveMode === 'holdings' ? 'th-accent-btn' : 'th-text-sub'
                        }`}
                      >
                        現行持股（加權）
                      </button>
                    </div>
                  )}
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="th-subtle rounded-xl border px-3 py-2 text-center">
                    <div className="th-text-muted text-[0.6875rem]">組合 1 年報酬</div>
                    <div
                      className={`mt-0.5 font-mono text-sm font-bold ${
                        benchComp.portfolioReturnPct >= 0 ? sem.posText : sem.negText
                      }`}
                    >
                      {benchComp.portfolioReturnPct >= 0 ? '+' : ''}
                      {benchComp.portfolioReturnPct}%
                    </div>
                  </div>
                  <div className="th-subtle rounded-xl border px-3 py-2 text-center">
                    <div className="th-text-muted text-[0.6875rem]">加權大盤報酬</div>
                    <div className="th-text mt-0.5 font-mono text-sm font-bold">
                      {benchComp.benchmarkReturnPct >= 0 ? '+' : ''}
                      {benchComp.benchmarkReturnPct}%
                    </div>
                  </div>
                  <div className="th-subtle rounded-xl border px-3 py-2 text-center">
                    <div className="th-text-muted text-[0.6875rem]">超額報酬 (Alpha)</div>
                    <div
                      className={`mt-0.5 font-mono text-sm font-bold ${
                        benchComp.alphaPct >= 0 ? sem.posText : sem.negText
                      }`}
                    >
                      {benchComp.alphaPct >= 0 ? '+' : ''}
                      {benchComp.alphaPct}%
                    </div>
                  </div>
                  <div className="th-subtle rounded-xl border px-3 py-2 text-center">
                    <div className="th-text-muted text-[0.6875rem]">組合最大回撤</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-amber-400">
                      -{benchComp.maxDrawdownPct}%
                    </div>
                  </div>
                </div>

                <div className="mt-3 w-full overflow-hidden">
                  <svg viewBox={`0 0 ${W} ${H}`} className="h-36 w-full sm:h-40">
                    <line
                      x1={padL}
                      y1={zeroY}
                      x2={W - padR}
                      y2={zeroY}
                      stroke="currentColor"
                      strokeOpacity="0.25"
                      strokeDasharray="4 4"
                    />
                    <text x={padL - 6} y={zeroY + 3} textAnchor="end" fill="currentColor" opacity="0.55" fontSize="10">
                      0%
                    </text>
                    <text x={padL - 6} y={padT + 8} textAnchor="end" fill="currentColor" opacity="0.55" fontSize="10">
                      {hi >= 0 ? `+${hi.toFixed(0)}%` : `${hi.toFixed(0)}%`}
                    </text>
                    <text x={padL - 6} y={H - padB} textAnchor="end" fill="currentColor" opacity="0.55" fontSize="10">
                      {lo >= 0 ? `+${lo.toFixed(0)}%` : `${lo.toFixed(0)}%`}
                    </text>
                    <polyline
                      fill="none"
                      stroke="#94a3b8"
                      strokeWidth="1.6"
                      strokeDasharray="4 3"
                      points={toPts((p) => p.benchmarkPct)}
                    />
                    <polyline
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={toPts((p) => p.portfolioPct)}
                    />
                  </svg>
                  <div className="mt-1 flex items-center justify-end gap-4 text-[0.6875rem]">
                    <span className="inline-flex items-center gap-1.5 text-amber-400">
                      <span className="inline-block h-0.5 w-4 bg-amber-400" /> 我的組合
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-slate-400">
                      <span className="inline-block h-0.5 w-4 border-t border-dashed border-slate-400" /> 台股加權指數
                    </span>
                  </div>
                </div>
              </div>
            );
          })()}

          {journalSummary && (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="th-surface rounded-2xl border p-3.5 text-center shadow-sm">
                <div className="th-text-muted text-xs">累計已實現損益</div>
                <div
                  className={`mt-1 font-mono text-lg font-bold ${
                    journalSummary.totalPnlAmount >= 0 ? sem.posText : sem.negText
                  }`}
                >
                  {journalSummary.totalPnlAmount >= 0 ? '+' : ''}
                  {journalSummary.totalPnlAmount.toLocaleString()}
                </div>
              </div>
              <div className="th-surface rounded-2xl border p-3.5 text-center shadow-sm">
                <div className="th-text-muted text-xs">個人實戰勝率</div>
                <div className="mt-1 font-mono text-lg font-bold text-sky-400">
                  {journalSummary.winRatePct}%
                </div>
                <div className="th-text-muted text-[0.6875rem]">
                  {journalSummary.winCount} 勝 / {journalSummary.lossCount} 敗
                </div>
              </div>
              <div className="th-surface rounded-2xl border p-3.5 text-center shadow-sm">
                <div className="th-text-muted text-xs">平均賺賠比</div>
                <div className="th-text mt-1 font-mono text-lg font-bold">
                  {journalSummary.profitLossRatio != null ? `${journalSummary.profitLossRatio} : 1` : '-'}
                </div>
                <div className="th-text-muted text-[0.6875rem]">
                  均賺 {journalSummary.avgWinPct != null ? `+${journalSummary.avgWinPct}%` : '-'} / 均賠{' '}
                  {journalSummary.avgLossPct != null ? `-${journalSummary.avgLossPct}%` : '-'}
                </div>
              </div>
              <div className="th-surface rounded-2xl border p-3.5 text-center shadow-sm">
                <div className="th-text-muted text-xs">總結算筆數</div>
                <div className="th-text mt-1 font-mono text-lg font-bold">
                  {journalSummary.totalTrades} 筆
                </div>
              </div>
            </div>
          )}

          {monthlyJournal.length > 0 && (
            <div className="th-surface rounded-2xl border p-4 shadow-sm">
              <div className="th-text mb-2.5 text-xs font-bold">近 6 個月已實現損益摘要</div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {monthlyJournal.map((m) => (
                  <div
                    key={m.month}
                    className={`th-subtle rounded-xl border px-3 py-2 text-center ${
                      m.pnlAmount >= 0 ? sem.posBorder : sem.negBorder
                    }`}
                  >
                    <div className="th-text-muted font-mono text-[0.6875rem]">{m.month}</div>
                    <div
                      className={`mt-0.5 font-mono text-sm font-bold ${
                        m.pnlAmount >= 0 ? sem.posText : sem.negText
                      }`}
                    >
                      {m.pnlAmount >= 0 ? '+' : ''}
                      {m.pnlAmount.toLocaleString()}
                    </div>
                    <div className="th-text-muted text-[0.6875rem]">
                      {m.wins}/{m.trades} 勝
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="th-surface rounded-2xl border p-4 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="th-text flex items-center gap-2 text-sm font-bold">
                <BookOpenCheck className="h-4 w-4 text-[var(--accent)]" />
                已實現交易覆盤紀錄（{userData.tradeJournal.length} 筆）
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {userData.tradeJournal.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportJournalCsv}
                    className="th-subtle th-text inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition hover:opacity-85"
                    title="匯出含 UTF-8 BOM 的 CSV 檔，Windows Excel 開啟不亂碼"
                  >
                    <Download className="h-3.5 w-3.5" /> 匯出 CSV (Excel)
                  </button>
                )}
                <span className="th-text-muted text-xs">
                  在個股詳情「回測與試算 → 我的持股紀錄」按「平倉結算」自動入帳
                </span>
              </div>
            </div>

            {userData.tradeJournal.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px] text-left text-xs">
                  <thead>
                    <tr className="th-border th-text-muted border-b">
                      <th className="px-2.5 py-2">結算日</th>
                      <th className="px-2.5 py-2">標的</th>
                      <th className="px-2.5 py-2 text-center">方向</th>
                      <th className="px-2.5 py-2 text-right">股數</th>
                      <th className="px-2.5 py-2 text-right">進 / 出價</th>
                      <th className="px-2.5 py-2 text-right">已實現損益</th>
                      <th className="px-2.5 py-2">覆盤檢討</th>
                      <th className="px-2.5 py-2 text-center">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...userData.tradeJournal].reverse().map((tr) => (
                      <tr key={tr.id} className="th-border border-b last:border-none">
                        <td className="th-text-sub px-2.5 py-2 font-mono">{tr.closedAt}</td>
                        <td className="px-2.5 py-2">
                          <span className="th-text font-mono font-bold">{tr.symbol}</span>{' '}
                          <span className="th-text-sub">{tr.name}</span>
                        </td>
                        <td className="px-2.5 py-2 text-center">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[0.6875rem] font-semibold ${
                              tr.direction === 'short' ? sem.negBadge : sem.posBadge
                            }`}
                          >
                            {tr.direction === 'short' ? '做空' : '做多'}
                          </span>
                        </td>
                        <td className="th-text-sub px-2.5 py-2 text-right font-mono">
                          {tr.shares.toLocaleString()}
                        </td>
                        <td className="th-text-sub px-2.5 py-2 text-right font-mono">
                          {tr.entryPrice} → {tr.exitPrice}
                        </td>
                        <td
                          className={`px-2.5 py-2 text-right font-mono font-bold ${
                            tr.pnlAmount >= 0 ? sem.posText : sem.negText
                          }`}
                        >
                          {tr.pnlAmount >= 0 ? '+' : ''}
                          {tr.pnlAmount.toLocaleString()} ({tr.pnlPct >= 0 ? '+' : ''}
                          {tr.pnlPct}%)
                        </td>
                        <td className="th-text-sub max-w-[200px] truncate px-2.5 py-2" title={tr.note}>
                          {tr.note || '-'}
                        </td>
                        <td className="px-2.5 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => onDeleteJournalEntry(tr.id)}
                            className="th-text-muted p-1 hover:text-rose-400"
                            title="刪除此筆覆盤紀錄"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="th-text-muted py-8 text-center text-xs">
                尚無已實現交易紀錄。點開任一持股的「回測與試算」填寫成本後，平倉時按下「平倉結算」即可自動建立覆盤紀錄！
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
