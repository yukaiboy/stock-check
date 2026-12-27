import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Calculator,
  CandlestickChart,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  Link2,
  Loader2,
  ShieldAlert,
  Star,
  X,
} from 'lucide-react';
import type {
  AiAnalysis,
  BenchmarkPoint,
  LocalUserData,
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
import { getSemanticColors } from '../utils/colorScheme';
import { type BacktestStrategyId, runBacktest } from '../utils/kline';
import { computePricePositionMetrics } from '../utils/marketAnalytics';
import {
  calcRiskRewardStats,
  deriveSmartPlanLevels,
  isInverseEtfSymbol,
} from '../utils/tradePlan';
import { AiConsultTab } from './AiConsultTab';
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
  const [reloadSeq, setReloadSeq] = useState(0);
  const [liveAnalysis, setLiveAnalysis] = useState<AiAnalysis | null>(null);
  const [runningAi, setRunningAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const headerSwipeRef = useRef<{ x: number; y: number } | null>(null);

  const handleCopyShareLink = async () => {
    try {
      const shareUrl = `${window.location.origin}${window.location.pathname}#${sKey}`;
      await navigator.clipboard.writeText(shareUrl);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 1800);
    } catch {
      // 忽略剪貼簿權限拒絕
    }
  };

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
  }, [stock.market, stock.symbol, reloadSeq]);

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
        {/* 頂部固定報價列（手機版支援左右滑動切換上一檔／下一檔，不與 K 線拖曳衝突） */}
        <div
          onTouchStart={(e) => {
            const t = e.touches[0];
            if (t) headerSwipeRef.current = { x: t.clientX, y: t.clientY };
          }}
          onTouchEnd={(e) => {
            const start = headerSwipeRef.current;
            headerSwipeRef.current = null;
            const t = e.changedTouches[0];
            if (!start || !t) return;
            const dx = t.clientX - start.x;
            const dy = t.clientY - start.y;
            if (Math.abs(dx) >= 65 && Math.abs(dx) > Math.abs(dy) * 1.4) {
              if (dx < 0 && onNavigateNext) onNavigateNext();
              else if (dx > 0 && onNavigatePrev) onNavigatePrev();
            }
          }}
          className="th-surface th-border flex items-start justify-between gap-2 border-b px-3 py-2.5 sm:items-center sm:px-4 sm:py-3"
        >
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
              onClick={handleCopyShareLink}
              className="th-subtle th-text-sub rounded-lg border p-2 transition hover:opacity-80"
              title="複製個股專屬連結（貼到 LINE 點開直達此股會診）"
              aria-label="複製個股連結"
            >
              {linkCopied ? (
                <Check className="h-4 w-4 text-emerald-400" />
              ) : (
                <Link2 className="h-4 w-4" />
              )}
            </button>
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
                  <div>暫無歷史 K 線資料，或網路暫時中斷。</div>
                  <button
                    type="button"
                    onClick={() => setReloadSeq((n) => n + 1)}
                    className="th-accent-btn mt-3 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition hover:opacity-90"
                  >
                    重新載入 K 線
                  </button>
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

              {/* 位階體檢 ＋ 支撐／壓力距離速覽列 */}
              {(() => {
                const pos = computePricePositionMetrics(snap);
                const sup = activeAnalysis?.support_price ?? snap.ma20 ?? null;
                const res = activeAnalysis?.resistance_price ?? snap.high20 ?? null;
                const supDist =
                  sup && snap.close > 0 ? Number((((sup - snap.close) / snap.close) * 100).toFixed(1)) : null;
                const resDist =
                  res && snap.close > 0 ? Number((((res - snap.close) / snap.close) * 100).toFixed(1)) : null;

                const items = [
                  {
                    label: '距 20 日高點',
                    text: pos.distHigh20Pct != null ? `${pos.distHigh20Pct > 0 ? '+' : ''}${pos.distHigh20Pct}%` : '-',
                    tone:
                      pos.distHigh20Pct == null
                        ? 'neutral'
                        : pos.distHigh20Pct >= -3
                          ? 'good'
                          : pos.distHigh20Pct <= -12
                            ? 'bad'
                            : 'warn',
                  },
                  {
                    label: '距 60 日高點',
                    text: pos.distHigh60Pct != null ? `${pos.distHigh60Pct > 0 ? '+' : ''}${pos.distHigh60Pct}%` : '-',
                    tone:
                      pos.distHigh60Pct == null
                        ? 'neutral'
                        : pos.distHigh60Pct >= -5
                          ? 'good'
                          : pos.distHigh60Pct <= -18
                            ? 'bad'
                            : 'warn',
                  },
                  {
                    label: '月線乖離 (MA20)',
                    text: pos.biasMa20Pct != null ? `${pos.biasMa20Pct > 0 ? '+' : ''}${pos.biasMa20Pct}%` : '-',
                    tone:
                      pos.biasMa20Pct == null
                        ? 'neutral'
                        : pos.biasMa20Pct >= 0 && pos.biasMa20Pct <= 10
                          ? 'good'
                          : pos.biasMa20Pct > 12
                            ? 'warn'
                            : pos.biasMa20Pct < -8
                              ? 'bad'
                              : 'neutral',
                  },
                  {
                    label: '季線乖離 (MA60)',
                    text: pos.biasMa60Pct != null ? `${pos.biasMa60Pct > 0 ? '+' : ''}${pos.biasMa60Pct}%` : '-',
                    tone:
                      pos.biasMa60Pct == null
                        ? 'neutral'
                        : pos.biasMa60Pct >= 0 && pos.biasMa60Pct <= 15
                          ? 'good'
                          : pos.biasMa60Pct > 20
                            ? 'warn'
                            : pos.biasMa60Pct < -10
                              ? 'bad'
                              : 'neutral',
                  },
                  {
                    label: '支撐防守距離',
                    text:
                      sup != null && supDist != null
                        ? `${sup} (${supDist > 0 ? '+' : ''}${supDist}%)`
                        : '-',
                    tone:
                      supDist == null
                        ? 'neutral'
                        : supDist >= -5 && supDist <= 0
                          ? 'good'
                          : supDist > 0
                            ? 'bad'
                            : 'warn',
                  },
                  {
                    label: '上方壓力空間',
                    text:
                      res != null && resDist != null
                        ? `${res} (${resDist > 0 ? '+' : ''}${resDist}%)`
                        : '-',
                    tone:
                      resDist == null
                        ? 'neutral'
                        : resDist >= 8
                          ? 'good'
                          : resDist <= 2
                            ? 'warn'
                            : 'neutral',
                  },
                ] as const;
                return (
                  <div className="th-subtle grid grid-cols-2 gap-2 rounded-xl border p-2.5 sm:grid-cols-3 lg:grid-cols-6">
                    {items.map((it) => {
                      const tc = toneClasses(it.tone, sem);
                      return (
                        <div key={it.label} className="text-center">
                          <div className="th-text-muted text-[0.6875rem]">{it.label}</div>
                          <div className={`mt-0.5 font-mono text-xs font-bold ${tc.val}`}>
                            {it.text}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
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
            <AiConsultTab
              snap={snap}
              skills={skills}
              selectedSkillIds={selectedSkillIds}
              onToggleSkill={toggleSkill}
              activeAnalysis={activeAnalysis}
              mtfResult={mtfResult}
              nextDayForecast={nextDayForecast}
              weightModeLabel={weightModeLabel}
              isShortMode={isShortMode}
              runningAi={runningAi}
              aiError={aiError}
              onRunLiveAi={handleRunLiveAi}
              sem={sem}
            />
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
