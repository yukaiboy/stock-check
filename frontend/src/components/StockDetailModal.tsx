import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bot,
  Calculator,
  CandlestickChart,
  ChevronLeft,
  ChevronRight,
  Compass,
  FileText,
  Loader2,
  Minus,
  ShieldAlert,
  Sparkles,
  Star,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  AiAnalysis,
  BenchmarkPoint,
  LocalUserData,
  OutlookDirection,
  PositionRecord,
  SkillManifestItem,
  StockDetailData,
  StockSnapshot,
  TradeJournalEntry,
  TradePlan,
} from '../types';
import { runLiveSkillAnalysis } from '../utils/geminiLive';
import {
  type MarketRegime,
  computeLocalSkillAnalysis,
  computeMultiTimeframeFromBars,
  computeWeightedNextDayForecast,
} from '../utils/localAnalysis';
import { applyWeightsToAnalysis, getEffectiveWeights } from '../utils/analystEval';
import { type SemanticPalette, getSemanticColors } from '../utils/colorScheme';
import { type BacktestStrategyId, runBacktest } from '../utils/kline';
import {
  calcRiskRewardStats,
  deriveSmartPlanLevels,
  isInverseEtfSymbol,
} from '../utils/tradePlan';
import { BacktestTab } from './BacktestTab';
import { ChipInfoTab, type MetricTone, toneClasses } from './ChipInfoTab';
import { InfoTooltip } from './InfoTooltip';
import { KlineChart } from './KlineChart';

type DetailTab = 'chart' | 'backtest' | 'ai' | 'info';

interface StockDetailModalProps {
  stock: StockSnapshot;
  skills: SkillManifestItem[];
  benchmark: BenchmarkPoint[];
  marketRegime?: MarketRegime;
  userData: LocalUserData;
  updatedAt?: string;
  isWatched: boolean;
  onToggleWatch: () => void;
  onUpdateNote: (stockKey: string, note: string) => void;
  onUpdateTradePlan: (stockKey: string, plan: TradePlan) => void;
  onUpdatePosition: (stockKey: string, pos: PositionRecord | null) => void;
  onClosePosition?: (entry: TradeJournalEntry) => void;
  onToggleWatchlistGroup?: (groupId: string, stockKey: string) => void;
  isCompared?: boolean;
  onToggleCompare?: () => void;
  positionLabel?: string;
  onNavigatePrev?: () => void;
  onNavigateNext?: () => void;
  onClose: () => void;
}

function signalBadge(signal: string, sem: SemanticPalette) {
  if (signal === 'bullish') {
    return { label: '偏多關注', cls: sem.posBadge };
  }
  if (signal === 'bearish') {
    return { label: '偏空警戒', cls: sem.negBadge };
  }
  return { label: '中性觀望', cls: sem.warnBadge };
}

function outlookStyle(dir: OutlookDirection, sem: SemanticPalette) {
  if (dir === 'up') {
    return {
      label: '看漲',
      fullLabel: '明日看漲',
      badgeCls: sem.posBadge,
      barCls: sem.posBg,
      textCls: sem.posText,
      Icon: TrendingUp,
    };
  }
  if (dir === 'down') {
    return {
      label: '看跌',
      fullLabel: '明日看跌',
      badgeCls: sem.negBadge,
      barCls: sem.negBg,
      textCls: sem.negText,
      Icon: TrendingDown,
    };
  }
  return {
    label: '震盪',
    fullLabel: '明日震盪',
    badgeCls: sem.warnBadge,
    barCls: sem.warnBg,
    textCls: sem.warnText,
    Icon: Minus,
  };
}

export function StockDetailModal({
  stock,
  skills,
  benchmark,
  marketRegime,
  userData,
  updatedAt,
  isWatched,
  onToggleWatch,
  onUpdateNote,
  onUpdateTradePlan,
  onUpdatePosition,
  onClosePosition,
  onToggleWatchlistGroup,
  isCompared = false,
  onToggleCompare,
  positionLabel,
  onNavigatePrev,
  onNavigateNext,
  onClose,
}: StockDetailModalProps) {
  const sKey = `${stock.market}_${stock.symbol}`;
  const [activeTab, setActiveTab] = useState<DetailTab>('chart');
  const [detail, setDetail] = useState<StockDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [liveAnalysis, setLiveAnalysis] = useState<AiAnalysis | null>(null);
  const [runningAi, setRunningAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // 回測狀態
  const [btStrategy, setBtStrategy] = useState<BacktestStrategyId>('ma_cross');
  const [btStopLoss, setBtStopLoss] = useState('8');
  const [btTakeProfit, setBtTakeProfit] = useState('0');
  const [showBtOnChart, setShowBtOnChart] = useState(false);

  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>(() => {
    if (userData.enabledSkills.length > 0) return userData.enabledSkills;
    return skills.map((s) => s.id);
  });

  const isInverseEtf = isInverseEtfSymbol(stock);
  const isShortMode = userData.marketBias === 'short' && !isInverseEtf;
  const sem = getSemanticColors(userData.colorConvention);

  // 交易計畫（盈虧比試算：無歷史自訂時，依目前多空模式自動帶入真實技術面支撐與壓力價）
  const savedPlan = userData.tradePlans[sKey];
  const [plan, setPlan] = useState<TradePlan>(() => {
    const effectiveBias: 'long' | 'short' = isShortMode ? 'short' : 'long';
    const smart = deriveSmartPlanLevels(stock, stock.ai_analysis, effectiveBias);
    const savedValidForMode =
      savedPlan &&
      (isShortMode
        ? Number(savedPlan.stopLossPrice) > Number(savedPlan.entryPrice) &&
          Number(savedPlan.entryPrice) > Number(savedPlan.targetPrice)
        : Number(savedPlan.targetPrice) > Number(savedPlan.entryPrice) &&
          Number(savedPlan.entryPrice) > Number(savedPlan.stopLossPrice));
    return {
      entryPrice: savedValidForMode ? savedPlan.entryPrice : smart.entryPrice,
      stopLossPrice: savedValidForMode ? savedPlan.stopLossPrice : smart.stopLossPrice,
      targetPrice: savedValidForMode ? savedPlan.targetPrice : smart.targetPrice,
      budget: savedPlan?.budget ?? '100000',
      showOnChart: savedPlan?.showOnChart ?? false,
    };
  });

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLiveAnalysis(null);
    setAiError(null);

    fetch(`./data/kline/${stock.market}_${stock.symbol}.json`)
      .then((res) => {
        if (!res.ok) throw new Error('讀取個股 K 線資料失敗');
        return res.json() as Promise<StockDetailData>;
      })
      .then((data) => {
        if (active) setDetail(data);
      })
      .catch(() => {
        if (active) setDetail(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [stock.market, stock.symbol]);

  const snap = detail?.snapshot || stock;
  const newsList = detail?.news || stock.news || [];
  const effectiveWeights = useMemo(
    () => getEffectiveWeights(skills, userData),
    [skills, userData]
  );

  const computedLocalAnalysis = useMemo(() => {
    if (liveAnalysis || detail?.ai_analysis || stock.ai_analysis) return null;
    if (!isWatched) return null;
    return computeLocalSkillAnalysis(snap, newsList, skills, marketRegime, detail?.kline);
  }, [
    liveAnalysis,
    detail?.ai_analysis,
    detail?.kline,
    stock.ai_analysis,
    isWatched,
    snap,
    newsList,
    skills,
    marketRegime,
  ]);

  const mtfResult = useMemo(() => {
    if (!detail?.kline || detail.kline.length < 30) return null;
    return computeMultiTimeframeFromBars(detail.kline);
  }, [detail?.kline]);

  const rawAnalysis =
    liveAnalysis || detail?.ai_analysis || stock.ai_analysis || computedLocalAnalysis;

  const activeAnalysis = useMemo(() => {
    if (!rawAnalysis) return null;
    return applyWeightsToAnalysis(rawAnalysis, effectiveWeights);
  }, [rawAnalysis, effectiveWeights]);

  // 明日多空預測（所有分析師獨立預測 ＋ 套用目前評分權重設定後的加權預測）
  const nextDayForecast = useMemo(() => {
    if (!rawAnalysis) return null;
    return computeWeightedNextDayForecast(
      rawAnalysis,
      snap,
      effectiveWeights,
      skills,
      marketRegime,
      detail?.kline
    );
  }, [rawAnalysis, snap, effectiveWeights, skills, marketRegime, detail?.kline]);

  const weightModeLabel =
    userData.weightMode === 'dynamic'
      ? '自動動態權重'
      : userData.weightMode === 'custom'
        ? '手動自訂權重'
        : '系統預設權重';
  const pct = snap.pct_1d ?? 0;
  const isUp = pct >= 0;
  const priceColor =
    userData.colorConvention === 'tw'
      ? isUp
        ? 'th-price-up-tw'
        : 'th-price-down-tw'
      : isUp
        ? 'th-price-down-tw'
        : 'th-price-up-tw';

  // 即時執行 3 年策略回測
  const backtestResult = useMemo(() => {
    if (!detail || detail.kline.length < 30) return null;
    return runBacktest(
      detail.kline,
      btStrategy,
      Number(btStopLoss) || 0,
      Number(btTakeProfit) || 0
    );
  }, [detail, btStrategy, btStopLoss, btTakeProfit]);

  // 盈虧比計算（依目前多空模式自動切換做多／作空公式）
  const rrStats = useMemo(() => calcRiskRewardStats(plan, isShortMode), [plan, isShortMode]);

  const updatePlanField = (patch: Partial<TradePlan>) => {
    const next = { ...plan, ...patch };
    setPlan(next);
    onUpdateTradePlan(sKey, next);
  };

  const toggleSkill = (id: string) => {
    setSelectedSkillIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleRunLiveAi = async () => {
    setAiError(null);
    setRunningAi(true);
    try {
      const chosen = skills.filter((s) => selectedSkillIds.includes(s.id));
      const result = await runLiveSkillAnalysis({
        apiKey: userData.aiProvider === 'openai' ? userData.openaiApiKey : userData.geminiApiKey,
        model: userData.aiProvider === 'openai' ? userData.openaiModel : userData.geminiModel,
        provider: userData.aiProvider,
        baseUrl: userData.openaiBaseUrl,
        snapshot: snap,
        news: newsList,
        skills: chosen,
      });
      setLiveAnalysis(result);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : '即時 AI 會診失敗');
    } finally {
      setRunningAi(false);
    }
  };

  // 鍵盤快速連看：左右鍵切換上一檔／下一檔，Esc 關閉視窗（輸入框聚焦時不攔截左右鍵）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft' && onNavigatePrev) {
        e.preventDefault();
        onNavigatePrev();
      } else if (e.key === 'ArrowRight' && onNavigateNext) {
        e.preventDefault();
        onNavigateNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, onNavigatePrev, onNavigateNext]);

  const recentChips = (detail?.chips || []).slice(-10).reverse();

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-3">
      <div className="th-app th-border flex h-[95vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl border shadow-2xl sm:rounded-2xl">
        {/* 頂部固定報價列 */}
        <div className="th-surface th-border flex items-start justify-between gap-2 border-b px-3 py-2.5 sm:items-center sm:px-4 sm:py-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="th-accent-soft shrink-0 rounded border px-1.5 py-0.5 text-[0.6875rem] font-bold sm:text-[0.75rem]">
                {snap.market}
              </span>
              <h2 className="th-text truncate text-base font-bold tracking-tight sm:text-lg">
                {snap.symbol} {snap.name}
              </h2>
              {snap.sector && (
                <span className="th-subtle th-text-sub hidden shrink-0 rounded border px-2 py-0.5 text-[0.6875rem] sm:inline">
                  {snap.sector}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
              <span className={`font-mono text-sm font-bold sm:text-base ${priceColor}`}>{snap.close}</span>
              <span className={`font-mono font-semibold ${priceColor}`}>
                {pct >= 0 ? `+${pct.toFixed(2)}%` : `${pct.toFixed(2)}%`}
              </span>
              {snap.pe_ratio != null && (
                <span className="th-text-sub font-mono">PE {snap.pe_ratio.toFixed(1)}</span>
              )}
              {snap.dividend_yield != null && (
                <span className="font-mono text-amber-500">殖利率 {snap.dividend_yield.toFixed(2)}%</span>
              )}
              <span className="th-text-muted font-mono text-[0.6875rem]">
                更新：{updatedAt || snap.date}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            {(onNavigatePrev || onNavigateNext) && (
              <div className="th-subtle th-border flex items-center rounded-lg border">
                <button
                  type="button"
                  onClick={onNavigatePrev}
                  disabled={!onNavigatePrev}
                  title="上一檔（←）"
                  aria-label="上一檔"
                  className="th-text-sub p-1.5 transition hover:opacity-80 disabled:opacity-30 sm:p-2"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                {positionLabel && (
                  <span className="th-text-muted hidden px-1 font-mono text-[0.6875rem] tabular-nums sm:inline">
                    {positionLabel}
                  </span>
                )}
                <button
                  type="button"
                  onClick={onNavigateNext}
                  disabled={!onNavigateNext}
                  title="下一檔（→）"
                  aria-label="下一檔"
                  className="th-text-sub p-1.5 transition hover:opacity-80 disabled:opacity-30 sm:p-2"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
            {onToggleCompare && (
              <button
                type="button"
                onClick={onToggleCompare}
                className={`rounded-lg border px-2 py-2 font-mono text-xs font-bold transition ${
                  isCompared ? 'th-accent-btn border-transparent' : 'th-subtle th-text-sub hover:opacity-85'
                }`}
                title={isCompared ? '移出多股 PK 比較' : '加入多股 PK 比較（最多 4 檔）'}
              >
                PK
              </button>
            )}
            <button
              type="button"
              onClick={onToggleWatch}
              className={`rounded-lg border p-2 transition ${
                isWatched
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-500'
                  : 'th-subtle th-text-sub'
              }`}
              title={isWatched ? '移出自選股' : '加入自選股'}
            >
              <Star className="h-4 w-4" fill={isWatched ? 'currentColor' : 'none'} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="th-subtle th-text-sub rounded-lg border p-2 transition hover:opacity-80"
              aria-label="關閉"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 自選標籤群組快捷歸類列（僅於已加入自選時顯示） */}
        {isWatched && onToggleWatchlistGroup && userData.watchlistGroups.length > 0 && (
          <div className="th-surface th-border flex flex-wrap items-center gap-1.5 border-b px-3 py-1.5 text-[0.6875rem] sm:px-4">
            <span className="th-text-muted shrink-0">自選群組：</span>
            {userData.watchlistGroups.map((g) => {
              const active = g.keys.includes(sKey);
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => onToggleWatchlistGroup(g.id, sKey)}
                  className={`rounded-full border px-2 py-0.5 font-medium transition ${
                    active ? 'th-accent-soft font-semibold' : 'th-subtle th-text-muted hover:opacity-85'
                  }`}
                >
                  {active ? `✓ ${g.name}` : `+ ${g.name}`}
                </button>
              );
            })}
          </div>
        )}

        {/* 四大專業分頁列（手機版圖示在上、精簡短字在下，115% 字體放大不折行不擠壓） */}
        <div className="th-subtle th-border grid grid-cols-4 border-b">
          {[
            { id: 'chart' as const, label: '技術圖表', shortLabel: '圖表', icon: CandlestickChart },
            { id: 'backtest' as const, label: '回測與試算', shortLabel: '回測', icon: Calculator },
            { id: 'ai' as const, label: 'AI 會診', shortLabel: 'AI 會診', icon: Bot },
            { id: 'info' as const, label: '籌碼・基本面', shortLabel: '籌碼', icon: FileText },
          ].map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`flex flex-col items-center justify-center gap-0.5 border-b-2 px-1 py-2 text-[0.6875rem] leading-tight font-medium whitespace-nowrap transition sm:flex-row sm:gap-1.5 sm:py-2.5 sm:text-xs ${
                  active ? 'th-accent-soft border-[var(--accent)] font-semibold' : 'th-text-sub border-transparent'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="sm:hidden">{t.shortLabel}</span>
                <span className="hidden sm:inline">{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* 分頁內容區 */}
        <div className="flex-1 overflow-x-hidden overflow-y-auto p-3 sm:p-4">
          {/* === 分頁 1：技術圖表 === */}
          {activeTab === 'chart' && (
            <div className="space-y-4">
              {loading ? (
                <div className="flex h-80 items-center justify-center rounded-xl border border-slate-800 bg-slate-900/50 text-sm text-slate-400">
                  <Loader2 className="mr-2 h-5 w-5 animate-spin text-sky-400" />
                  載入近 3 年 K 線與副圖指標中...
                </div>
              ) : detail && detail.kline.length > 0 ? (
                <KlineChart
                  market={snap.market}
                  kline={detail.kline}
                  chips={detail.chips}
                  benchmark={benchmark}
                  colorConvention={userData.colorConvention}
                  themeId={userData.theme}
                  supportPrice={activeAnalysis?.support_price}
                  resistancePrice={activeAnalysis?.resistance_price}
                  tradePlan={plan}
                  backtestMarkers={backtestResult?.markers}
                  showBacktestMarkers={showBtOnChart}
                />
              ) : (
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-center text-sm text-slate-400">
                  暫無歷史 K 線資料。
                </div>
              )}

              {/* 核心量化指標快覽（交通燈三色分級 ＋ 狀態詞） */}
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {[
                  (() => {
                    const v = snap.rsi14;
                    const [tone, status]: [MetricTone, string] =
                      v == null
                        ? ['neutral', '無資料']
                        : v >= 50 && v <= 70
                          ? ['good', '健康偏多']
                          : v > 75
                            ? ['warn', '短線過熱']
                            : v < 30
                              ? ['warn', '超賣留意']
                              : v < 40
                                ? ['bad', '動能偏弱']
                                : ['neutral', '中性區間'];
                    return {
                      label: 'RSI(14)',
                      value: v?.toFixed(1) ?? '-',
                      tone,
                      status,
                      meaning: '衡量近 14 日買賣力道的相對強弱指標（0～100）。',
                      guide: '怎麼看：50～70 偏多健康；>75 短線過熱；<30 超賣留意反彈。',
                      align: 'left' as const,
                    };
                  })(),
                  (() => {
                    const k = snap.k9;
                    const d = snap.d9;
                    const [tone, status]: [MetricTone, string] =
                      k == null || d == null
                        ? ['neutral', '無資料']
                        : k > 80
                          ? ['warn', '高檔區間']
                          : k < 25 && k > d
                            ? ['good', '低檔金叉']
                            : k > d
                              ? ['good', '多頭金叉']
                              : k < 35
                                ? ['bad', '弱勢偏空']
                                : ['warn', '高檔死叉'];
                    return {
                      label: 'K / D',
                      value: k != null && d != null ? `${k.toFixed(0)}/${d.toFixed(0)}` : '-',
                      tone,
                      status,
                      meaning: '隨機指標（9,3,3），反映股價在近期高低區間的相對位置。',
                      guide: '怎麼看：K>D 偏多；低檔 (<30) 金叉常有反彈；高檔 (>80) 留意鈍化或拉回。',
                      align: 'center' as const,
                    };
                  })(),
                  (() => {
                    const v = snap.vol_ratio;
                    const up = (snap.pct_1d ?? 0) >= 0;
                    const [tone, status]: [MetricTone, string] =
                      v == null
                        ? ['neutral', '無資料']
                        : v > 3 && !up
                          ? ['bad', '爆量收黑']
                          : v >= 1.3 && v <= 3 && up
                            ? ['good', '健康放量']
                            : v > 3 && up
                              ? ['warn', '爆量震盪']
                              : v < 0.65
                                ? ['warn', '量能萎縮']
                                : ['neutral', '量能平穩'];
                    return {
                      label: '量比',
                      value: v ? `${v.toFixed(2)}x` : '-',
                      tone,
                      status,
                      meaning: '當日成交量 ÷ 20 日平均成交量，衡量資金進場熱度。',
                      guide: '怎麼看：1.3x～3x 搭配收紅為健康攻擊量；>3x 收黑須防高檔出貨。',
                      align: 'center' as const,
                    };
                  })(),
                  (() => {
                    const v = snap.bias20;
                    const [tone, status]: [MetricTone, string] =
                      v == null
                        ? ['neutral', '無資料']
                        : v >= 0 && v <= 10
                          ? ['good', '多頭可控']
                          : v > 12
                            ? ['warn', '追高過熱']
                            : v < -10
                              ? ['bad', '破線警戒']
                              : ['neutral', '月線附近'];
                    return {
                      label: '月線乖離',
                      value: v != null ? `${v > 0 ? '+' : ''}${v.toFixed(1)}%` : '-',
                      tone,
                      status,
                      meaning: '目前股價偏離 20 日均線（月線）的百分比。',
                      guide: '怎麼看：0%～+10% 偏多可控；>+12% 短線偏熱勿過度追高；<-10% 防接刀。',
                      align: 'center' as const,
                    };
                  })(),
                  (() => {
                    const v = snap.pct_20d;
                    const [tone, status]: [MetricTone, string] =
                      v == null
                        ? ['neutral', '無資料']
                        : v >= 2 && v <= 20
                          ? ['good', '溫和走強']
                          : v > 20
                            ? ['warn', '短線急漲']
                            : v <= -10
                              ? ['bad', '波段轉弱']
                              : ['neutral', '區間整理'];
                    return {
                      label: '20日漲跌',
                      value: v != null ? `${v > 0 ? '+' : ''}${v.toFixed(1)}%` : '-',
                      tone,
                      status,
                      meaning: '近 20 個交易日（約 1 個月）的波段累計漲跌幅。',
                      guide: '怎麼看：溫和正值 (+2%～+20%) 代表波段走強且尚未暴衝。',
                      align: 'center' as const,
                    };
                  })(),
                  (() => {
                    const v = snap.quant_score;
                    const [tone, status]: [MetricTone, string] =
                      v >= 70
                        ? ['good', '條件強勢']
                        : v >= 45
                          ? ['warn', '中性觀察']
                          : ['bad', '動能偏弱'];
                    return {
                      label: '量化初篩',
                      value: `${v} 分`,
                      tone,
                      status,
                      meaning: '依均線、突破、KD/MACD、法人籌碼與動態籌碼算出的基礎分數。',
                      guide: '怎麼看：>=70 分代表命中多項強勢條件；<40 分偏弱勢整理。',
                      align: 'right' as const,
                    };
                  })(),
                ].map((m) => {
                  const tc = toneClasses(m.tone, sem);
                  return (
                    <div
                      key={m.label}
                      className={`th-surface rounded-xl border p-2.5 text-center ${tc.border}`}
                    >
                      <div className="th-text-muted flex items-center justify-center gap-1 text-[0.75rem]">
                        <span>{m.label}</span>
                        <InfoTooltip
                          title={m.label}
                          meaning={m.meaning}
                          guide={m.guide}
                          align={m.align}
                        />
                      </div>
                      <div className={`mt-1 font-mono text-sm font-bold ${tc.val}`}>
                        {m.value}
                      </div>
                      <div className={`mt-0.5 text-[0.6875rem] font-medium ${tc.badge}`}>
                        {m.status}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* === 分頁 2：3 年策略回測與盈虧比試算 === */}
          {activeTab === 'backtest' && (
            <BacktestTab
              snap={snap}
              activeAnalysis={activeAnalysis}
              sem={sem}
              isShortMode={isShortMode}
              btStrategy={btStrategy}
              onChangeStrategy={setBtStrategy}
              btStopLoss={btStopLoss}
              onChangeStopLoss={setBtStopLoss}
              btTakeProfit={btTakeProfit}
              onChangeTakeProfit={setBtTakeProfit}
              showBtOnChart={showBtOnChart}
              onToggleShowBtOnChart={() => {
                setShowBtOnChart((v) => !v);
                setActiveTab('chart');
              }}
              backtestResult={backtestResult}
              plan={plan}
              onUpdatePlanField={updatePlanField}
              rrStats={rrStats}
              position={userData.positions[sKey]}
              onUpdatePosition={(nextPos) => onUpdatePosition(sKey, nextPos)}
              onClosePosition={onClosePosition}
            />
          )}

          {/* === 分頁 3：多專科 Agent Skill 會診 === */}
          {activeTab === 'ai' && (
            <div className="space-y-4">
              <div className="th-surface rounded-2xl border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Bot className="h-5 w-5 text-[var(--accent)]" />
                    <h3 className="th-text text-sm font-bold">多專科 Agent Skill 會診面板</h3>
                    {activeAnalysis && (
                      <span className="th-subtle th-text-sub rounded border px-2 py-0.5 text-[0.6875rem]">
                        {activeAnalysis.mode === 'live_gemini' || activeAnalysis.mode === 'live_openai'
                          ? `即時 AI (${activeAnalysis.model})`
                          : activeAnalysis.mode === 'gemini_agent'
                            ? `每日排程 AI (${activeAnalysis.model})`
                            : activeAnalysis.model === 'local-6-skills'
                              ? '自選即時 6 專科會診'
                              : '規則引擎評估'}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleRunLiveAi}
                    disabled={runningAi}
                    className="th-accent-btn inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-50"
                  >
                    {runningAi ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {runningAi ? '會診中...' : '即時 AI 會診'}
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {skills.map((sk) => {
                    const checked = selectedSkillIds.includes(sk.id);
                    return (
                      <button
                        key={sk.id}
                        type="button"
                        onClick={() => toggleSkill(sk.id)}
                        className={`rounded-full border px-2.5 py-1 text-[0.75rem] font-medium transition ${
                          checked ? 'th-accent-soft' : 'th-subtle th-text-muted'
                        }`}
                      >
                        {checked ? '✓ ' : '+ '}
                        {sk.display_name}
                      </button>
                    );
                  })}
                </div>

                {aiError && (
                  <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                    {aiError}
                  </div>
                )}

                {activeAnalysis ? (
                  <div className="mt-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-950/70 p-3">
                      <div className="flex items-center gap-3">
                        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-sky-500/15 font-mono text-xl font-bold text-sky-300">
                          {isShortMode
                            ? Math.max(0, Math.min(100, 100 - activeAnalysis.overall_score))
                            : activeAnalysis.overall_score}
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            {isShortMode && (
                              <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[0.75rem] font-semibold text-emerald-300">
                                空方契合度（原分 {activeAnalysis.overall_score}）
                              </span>
                            )}
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[0.75rem] font-medium ${
                                signalBadge(activeAnalysis.signal, sem).cls
                              }`}
                            >
                              {signalBadge(activeAnalysis.signal, sem).label}
                            </span>
                            <span className="text-xs text-slate-400">
                              支撐{' '}
                              <strong className="font-mono text-emerald-300">
                                {activeAnalysis.support_price}
                              </strong>
                              {' / '}壓力{' '}
                              <strong className="font-mono text-amber-300">
                                {activeAnalysis.resistance_price}
                              </strong>
                            </span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {activeAnalysis.tags.map((t) => (
                              <span
                                key={t}
                                className="rounded bg-slate-800 px-1.5 py-0.5 text-[0.6875rem] text-slate-300"
                              >
                                #{t}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* 波段三屏多週期嵌套（月 K 戰略 → 週 K 戰役 → 日 K 戰術）三燈號儀表板 */}
                    {mtfResult && (
                      <div className="th-subtle rounded-2xl border p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="th-text flex items-center gap-1.5 text-xs font-bold">
                            <Activity className="h-4 w-4 text-[var(--accent)]" />
                            <span>多週期三屏共振（月 K → 週 K → 日 K）</span>
                            <InfoTooltip
                              title="多週期三屏嵌套系統"
                              meaning="大週期借空間、小週期控風險：月 K 定大趨勢、週 K 等縮量良性回踩、日 K 見證止跌二次確認。"
                              guide="怎麼看：三燈全綠為最高盈虧比共振點；月週偏多但日線未企穩屬「鷹式等待」；嚴禁在虧損中升級週期硬扛。"
                              align="left"
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[0.6875rem]">
                            <span
                              className={`rounded-full border px-2 py-0.5 font-semibold ${
                                mtfResult.resonance === 'bull_resonance'
                                  ? sem.posBadge
                                  : mtfResult.resonance === 'bear_resonance'
                                    ? sem.negBadge
                                    : sem.warnBadge
                              }`}
                            >
                              {mtfResult.resonanceLabel} ({mtfResult.score} 分)
                            </span>
                            {mtfResult.stopPrice != null && (
                              <span className="th-text-muted font-mono">
                                戰術防守 {mtfResult.stopPrice}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                          {[
                            {
                              layer: '戰略層・月 K',
                              val: mtfResult.monthLabel,
                              tone:
                                mtfResult.monthTrend === 'bull'
                                  ? 'good'
                                  : mtfResult.monthTrend === 'bear'
                                    ? 'bad'
                                    : 'warn',
                            },
                            {
                              layer: '戰役層・週 K',
                              val: mtfResult.weekLabel,
                              tone:
                                mtfResult.weekState === 'pullback_ready'
                                  ? 'good'
                                  : mtfResult.weekState === 'weak'
                                    ? 'bad'
                                    : 'warn',
                            },
                            {
                              layer: '戰術層・日 K',
                              val: mtfResult.dayLabel,
                              tone:
                                mtfResult.dayTrigger === 'trigger_bull'
                                  ? 'good'
                                  : mtfResult.dayTrigger === 'breakdown'
                                    ? 'bad'
                                    : 'warn',
                            },
                          ].map((cell) => {
                            const dot =
                              cell.tone === 'good'
                                ? sem.posBg
                                : cell.tone === 'bad'
                                  ? sem.negBg
                                  : sem.warnBg;
                            const valCls =
                              cell.tone === 'good'
                                ? sem.posText
                                : cell.tone === 'bad'
                                  ? sem.negText
                                  : sem.warnText;
                            return (
                              <div
                                key={cell.layer}
                                className="th-surface flex items-center justify-between rounded-xl border px-3 py-2"
                              >
                                <span className="th-text-muted text-[0.75rem]">{cell.layer}</span>
                                <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${valCls}`}>
                                  <span className={`h-2 w-2 rounded-full ${dot}`} />
                                  {cell.val}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* 分析師明日多空預測看板（權重加權總結論 ＋ 所有分析師獨立預測） */}
                    {nextDayForecast && (() => {
                      const mainStyle = outlookStyle(nextDayForecast.direction, sem);
                      const MainIcon = mainStyle.Icon;
                      const upBarCls = outlookStyle('up', sem).barCls;
                      const downBarCls = outlookStyle('down', sem).barCls;
                      const upTextCls = outlookStyle('up', sem).textCls;
                      const downTextCls = outlookStyle('down', sem).textCls;

                      return (
                        <div className="th-subtle rounded-2xl border p-4">
                          {/* 看板標題列 */}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="th-text flex items-center gap-1.5 text-sm font-bold">
                              <Compass className="h-4 w-4 text-[var(--accent)]" />
                              <span>分析師明日多空預測</span>
                              <InfoTooltip
                                title="分析師明日多空預測"
                                meaning="依 6 位專科分析師各自評分（≥65 看漲、≤42 看跌、43～64 震盪）或 Gemini 即時 AI 判讀，推演下一個交易日多空傾向。"
                                guide="怎麼看：上方「權重加權預測」會即時連動你的權重模式與啟用清單；下方並列每位分析師獨立觀點，未啟用者以灰階 0% 權重供參考。"
                                align="left"
                              />
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem]">
                              <span className="th-accent-soft rounded-md border px-2 py-0.5 font-medium">
                                {weightModeLabel}
                              </span>
                              <span className="th-surface th-text-muted rounded-md border px-2 py-0.5">
                                {nextDayForecast.isAiSource ? 'Gemini AI 預判' : '本地即時運算'}
                              </span>
                            </div>
                          </div>

                          {/* 上半部：套用評分權重後的加權預測結論 */}
                          <div className="th-surface mt-3 rounded-xl border p-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2.5">
                                <span
                                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm font-bold ${mainStyle.badgeCls}`}
                                >
                                  <MainIcon className="h-4 w-4" />
                                  {mainStyle.fullLabel}
                                </span>
                                <span className="th-text font-mono text-xs font-semibold">
                                  信心度{' '}
                                  <strong className={`text-sm ${mainStyle.textCls}`}>
                                    {nextDayForecast.confidence}%
                                  </strong>
                                </span>
                                <span className="th-text-muted font-mono text-[0.75rem]">
                                  加權總分 {nextDayForecast.weightedScore}
                                </span>
                              </div>
                            </div>

                            <p className="th-text-sub mt-2 text-xs leading-relaxed">
                              {nextDayForecast.reason}
                            </p>

                            {/* 加權多空力道比例條 */}
                            <div className="mt-3">
                              <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-500/15">
                                {nextDayForecast.upWeightPct > 0 && (
                                  <div
                                    className={`${upBarCls} transition-all`}
                                    style={{ width: `${nextDayForecast.upWeightPct}%` }}
                                    title={`看漲權重 ${nextDayForecast.upWeightPct}%`}
                                  />
                                )}
                                {nextDayForecast.flatWeightPct > 0 && (
                                  <div
                                    className="bg-amber-500/80 transition-all"
                                    style={{ width: `${nextDayForecast.flatWeightPct}%` }}
                                    title={`震盪權重 ${nextDayForecast.flatWeightPct}%`}
                                  />
                                )}
                                {nextDayForecast.downWeightPct > 0 && (
                                  <div
                                    className={`${downBarCls} transition-all`}
                                    style={{ width: `${nextDayForecast.downWeightPct}%` }}
                                    title={`看跌權重 ${nextDayForecast.downWeightPct}%`}
                                  />
                                )}
                              </div>
                              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[0.6875rem]">
                                <span className={upTextCls}>
                                  看漲權重 {nextDayForecast.upWeightPct}%
                                </span>
                                <span className="text-amber-400">
                                  震盪權重 {nextDayForecast.flatWeightPct}%
                                </span>
                                <span className={downTextCls}>
                                  看跌權重 {nextDayForecast.downWeightPct}%
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* 下半部：所有分析師各自獨立明日預測 */}
                          <div className="mt-3 grid gap-2 sm:grid-cols-2">
                            {nextDayForecast.items.map((item) => {
                              const st = outlookStyle(item.direction, sem);
                              const DirIcon = st.Icon;
                              return (
                                <div
                                  key={item.skillId}
                                  className={`th-surface rounded-xl border p-2.5 transition ${
                                    item.enabled ? '' : 'opacity-55 grayscale-[35%]'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-1.5">
                                    <div className="min-w-0">
                                      <div className="th-text truncate text-xs font-semibold">
                                        {item.displayName}
                                      </div>
                                      <div className="th-text-muted mt-0.5 font-mono text-[0.6875rem]">
                                        {item.enabled
                                          ? `權重 ${item.weightPct}% ・ ${item.score} 分`
                                          : `權重 0%（未計入）・ ${item.score} 分`}
                                      </div>
                                    </div>
                                    <div className="flex shrink-0 flex-col items-end gap-0.5">
                                      <span
                                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[0.75rem] font-bold ${st.badgeCls}`}
                                      >
                                        <DirIcon className="h-3 w-3" />
                                        {st.label}
                                      </span>
                                      <span className="th-text-muted font-mono text-[0.6875rem]">
                                        信心 {item.confidence}%
                                      </span>
                                    </div>
                                  </div>
                                  <p className="th-text-sub mt-1.5 text-[0.75rem] leading-relaxed">
                                    {item.reason}
                                  </p>
                                </div>
                              );
                            })}
                          </div>

                          <div className="th-text-muted mt-2.5 text-[0.6875rem]">
                            ※ 明日預測僅為量化指標與 AI 模型之推演參考，不構成任何投資建議。
                          </div>
                        </div>
                      );
                    })()}

                    <p className="th-text text-sm leading-relaxed">
                      {activeAnalysis.summary}
                    </p>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {activeAnalysis.skill_reports.map((rep) => {
                        const badge = signalBadge(rep.signal, sem);
                        return (
                          <div
                            key={rep.skill_id}
                            className="th-subtle rounded-xl border p-3"
                          >
                            <div className="flex items-center justify-between">
                              <span className="th-text text-xs font-semibold">
                                {rep.display_name}
                              </span>
                              <span className={`rounded border px-1.5 py-0.5 text-[0.6875rem] ${badge.cls}`}>
                                {rep.score} 分
                              </span>
                            </div>
                            <p className="th-text-sub mt-2 text-xs leading-relaxed">
                              {rep.comment}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 rounded-xl border border-dashed border-slate-700 p-5 text-center text-xs text-slate-400">
                    此標的今日未進入排程精選前 15 名。只要至「設定 & Skills」填寫 Gemini 或 OpenAI 相容 API Key，即可點擊右上角「即時 AI 會診」！
                  </div>
                )}
              </div>
            </div>
          )}

          {/* === 分頁 4：動態籌碼、三大法人、基本面、新聞與個人筆記 === */}
          {activeTab === 'info' && (
            <ChipInfoTab
              snap={snap}
              chipProfile={detail?.chip_profile}
              recentChips={recentChips}
              newsList={newsList}
              note={userData.stockNotes[sKey] || ''}
              onChangeNote={(val) => onUpdateNote(sKey, val)}
              sem={sem}
            />
          )}

          <div className="mt-4 flex items-center gap-2 rounded-xl bg-slate-900/50 px-3 py-2 text-[0.75rem] text-slate-500">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            本系統數據、回測與 Agent Skill 分析僅供技術研究與資訊整理參考，不構成任何投資買賣建議。
          </div>
        </div>
      </div>
    </div>
  );
}
