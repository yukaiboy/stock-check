import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bot,
  Calculator,
  CandlestickChart,
  Compass,
  ExternalLink,
  FileText,
  HelpCircle,
  Loader2,
  Minus,
  Newspaper,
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
  SkillManifestItem,
  StockDetailData,
  StockSnapshot,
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
import { type BacktestStrategyId, runBacktest } from '../utils/kline';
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
  onClose: () => void;
}

const BACKTEST_STRATEGIES: Array<{ id: BacktestStrategyId; name: string; desc: string }> = [
  { id: 'ma_cross', name: 'MA5 / MA20 均線交叉', desc: '短線站上月線買進，跌破月線出場' },
  { id: 'macd_cross', name: 'MACD 黃金 / 死亡交叉', desc: '柱狀體翻紅進場，翻綠出場' },
  { id: 'kd_rebound', name: 'KD 低檔轉折反彈', desc: 'K < 35 黃金交叉買進，K > 70 死亡交叉賣出' },
  { id: 'breakout_20d', name: '20 日高點突破順勢', desc: '創 20 日新高追勢買進，跌破月線出場' },
];

type MetricTone = 'good' | 'warn' | 'bad' | 'neutral';

function toneClasses(tone: MetricTone) {
  switch (tone) {
    case 'good':
      return {
        val: 'text-emerald-400',
        badge: 'text-emerald-400/90',
        border: 'border-emerald-500/30',
      };
    case 'warn':
      return {
        val: 'text-amber-400',
        badge: 'text-amber-400/90',
        border: 'border-amber-500/30',
      };
    case 'bad':
      return {
        val: 'text-rose-400',
        badge: 'text-rose-400/90',
        border: 'border-rose-500/35',
      };
    default:
      return {
        val: 'th-text',
        badge: 'th-text-muted',
        border: '',
      };
  }
}

function signalBadge(signal: string) {
  if (signal === 'bullish') {
    return { label: '偏多關注', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
  }
  if (signal === 'bearish') {
    return { label: '偏空警戒', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' };
  }
  return { label: '中性觀望', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
}

function outlookStyle(dir: OutlookDirection, colorConvention: 'tw' | 'us') {
  const isTw = colorConvention === 'tw';
  if (dir === 'up') {
    return {
      label: '看漲',
      fullLabel: '明日看漲',
      badgeCls: isTw
        ? 'border-rose-500/40 bg-rose-500/15 text-rose-400'
        : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400',
      barCls: isTw ? 'bg-rose-500' : 'bg-emerald-500',
      textCls: isTw ? 'text-rose-400' : 'text-emerald-400',
      Icon: TrendingUp,
    };
  }
  if (dir === 'down') {
    return {
      label: '看跌',
      fullLabel: '明日看跌',
      badgeCls: isTw
        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
        : 'border-rose-500/40 bg-rose-500/15 text-rose-400',
      barCls: isTw ? 'bg-emerald-500' : 'bg-rose-500',
      textCls: isTw ? 'text-emerald-400' : 'text-rose-400',
      Icon: TrendingDown,
    };
  }
  return {
    label: '震盪',
    fullLabel: '明日震盪',
    badgeCls: 'border-amber-500/40 bg-amber-500/15 text-amber-400',
    barCls: 'bg-amber-500',
    textCls: 'text-amber-400',
    Icon: Minus,
  };
}

/** 依個股真實技術面支撐／壓力價與目前多空模式推導合理預設停損與停利價 */
function deriveSmartPlanLevels(
  snap: StockSnapshot,
  ai?: AiAnalysis | null,
  bias: 'long' | 'short' = 'long'
): { entryPrice: string; stopLossPrice: string; targetPrice: string } {
  const close = snap.close;
  const supportCandidates = [ai?.support_price, snap.ma20, snap.low20, snap.low60].filter(
    (v): v is number => typeof v === 'number' && v > 0 && v < close * 0.995
  );
  const supportPrice =
    supportCandidates.length > 0
      ? supportCandidates[0]
      : Number((close * (bias === 'short' ? 0.88 : 0.93)).toFixed(2));

  const resistCandidates = (
    bias === 'short'
      ? [snap.ma20, snap.high20, snap.bb_upper, ai?.resistance_price, snap.high60]
      : [ai?.resistance_price, snap.bb_upper, snap.high20, snap.high60]
  ).filter(
    (v): v is number =>
      typeof v === 'number' && v > close * (bias === 'short' ? 1.005 : 1.015)
  );
  const resistPrice =
    resistCandidates.length > 0
      ? resistCandidates[0]
      : Number((close * (bias === 'short' ? 1.07 : 1.12)).toFixed(2));

  if (bias === 'short') {
    // 作空模式：上方壓力價作防守停損、下方支撐價作目標停利
    return {
      entryPrice: String(Number(close.toFixed(2))),
      stopLossPrice: String(Number(resistPrice.toFixed(2))),
      targetPrice: String(Number(supportPrice.toFixed(2))),
    };
  }

  return {
    entryPrice: String(Number(close.toFixed(2))),
    stopLossPrice: String(Number(supportPrice.toFixed(2))),
    targetPrice: String(Number(resistPrice.toFixed(2))),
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
  onClose,
}: StockDetailModalProps) {
  const sKey = `${stock.market}_${stock.symbol}`;
  const [activeTab, setActiveTab] = useState<DetailTab>('chart');
  const [detail, setDetail] = useState<StockDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [liveAnalysis, setLiveAnalysis] = useState<AiAnalysis | null>(null);
  const [runningAi, setRunningAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [showChipRules, setShowChipRules] = useState(false);

  // 回測狀態
  const [btStrategy, setBtStrategy] = useState<BacktestStrategyId>('ma_cross');
  const [btStopLoss, setBtStopLoss] = useState('8');
  const [btTakeProfit, setBtTakeProfit] = useState('0');
  const [showBtOnChart, setShowBtOnChart] = useState(false);

  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>(() => {
    if (userData.enabledSkills.length > 0) return userData.enabledSkills;
    return skills.map((s) => s.id);
  });

  const isInverseEtf = stock.symbol.endsWith('R') || stock.name.includes('反1');
  const isShortMode = userData.marketBias === 'short' && !isInverseEtf;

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
  const rrStats = useMemo(() => {
    const entry = Number(plan.entryPrice);
    const sl = Number(plan.stopLossPrice);
    const tp = Number(plan.targetPrice);
    const budget = Number(plan.budget) || 0;
    const valid = isShortMode
      ? entry > 0 && sl > 0 && tp > 0 && sl > entry && entry > tp
      : entry > 0 && sl > 0 && tp > 0 && entry > sl && tp > entry;
    if (!valid) return null;
    const riskPerShare = isShortMode ? sl - entry : entry - sl;
    const rewardPerShare = isShortMode ? entry - tp : tp - entry;
    const rrRatio = rewardPerShare / riskPerShare;
    const riskPct = (riskPerShare / entry) * 100;
    const rewardPct = (rewardPerShare / entry) * 100;
    const shares = budget > 0 ? Math.floor(budget / entry) : 0;
    return {
      rrRatio: rrRatio.toFixed(2),
      riskPct: riskPct.toFixed(2),
      rewardPct: rewardPct.toFixed(2),
      shares,
      estLoss: Math.round(shares * riskPerShare),
      estGain: Math.round(shares * rewardPerShare),
    };
  }, [plan, isShortMode]);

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

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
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
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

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
                  const tc = toneClasses(m.tone);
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
                    onClick={() => {
                      setShowBtOnChart((v) => !v);
                      setActiveTab('chart');
                    }}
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
                    onChange={(e) => setBtStrategy(e.target.value as BacktestStrategyId)}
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
                      onChange={(e) => setBtStopLoss(e.target.value)}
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
                      onChange={(e) => setBtTakeProfit(e.target.value)}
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
                          cls: backtestResult.totalReturnPct >= 0 ? 'text-rose-400' : 'text-emerald-400',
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
                                    tr.returnPct >= 0 ? 'text-rose-400' : 'text-emerald-400'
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
                        updatePlanField(smart);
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
                        onChange={(e) => updatePlanField({ showOnChart: e.target.checked })}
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
                        onChange={(e) => updatePlanField({ [f.key]: e.target.value })}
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
                      <div className="mt-1 font-mono text-base font-bold text-rose-400">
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
                      <div className="mt-1 font-mono text-base font-bold text-emerald-400">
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
            </div>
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
                                signalBadge(activeAnalysis.signal).cls
                              }`}
                            >
                              {signalBadge(activeAnalysis.signal).label}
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
                                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
                                  : mtfResult.resonance === 'bear_resonance'
                                    ? 'border-rose-500/40 bg-rose-500/15 text-rose-400'
                                    : 'border-amber-500/40 bg-amber-500/15 text-amber-400'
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
                                ? 'bg-emerald-500'
                                : cell.tone === 'bad'
                                  ? 'bg-rose-500'
                                  : 'bg-amber-500';
                            const valCls =
                              cell.tone === 'good'
                                ? 'text-emerald-400'
                                : cell.tone === 'bad'
                                  ? 'text-rose-400'
                                  : 'text-amber-400';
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
                      const mainStyle = outlookStyle(
                        nextDayForecast.direction,
                        userData.colorConvention
                      );
                      const MainIcon = mainStyle.Icon;
                      const upBarCls = outlookStyle('up', userData.colorConvention).barCls;
                      const downBarCls = outlookStyle('down', userData.colorConvention).barCls;
                      const upTextCls = outlookStyle('up', userData.colorConvention).textCls;
                      const downTextCls = outlookStyle('down', userData.colorConvention).textCls;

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
                              const st = outlookStyle(item.direction, userData.colorConvention);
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
                        const badge = signalBadge(rep.signal);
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
            <div className="space-y-4">
              {/* 動態籌碼分布與五步自查面板 */}
              {snap.chip_conc_90 != null && (
                <div className="th-surface space-y-4 rounded-2xl border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Activity className="h-4 w-4 text-[var(--accent)]" />
                      <h3 className="th-text text-sm font-bold">
                        動態籌碼分布（換手衰減模型）
                      </h3>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[0.6875rem] font-semibold ${
                          snap.chip_stage === 'breakout'
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
                            : snap.chip_stage === 'accumulation'
                              ? 'border-sky-500/40 bg-sky-500/15 text-sky-400'
                              : snap.chip_stage === 'distribution'
                                ? 'border-rose-500/40 bg-rose-500/15 text-rose-400'
                                : 'th-subtle th-text-sub'
                        }`}
                      >
                        {snap.chip_stage === 'breakout'
                          ? '真控盤突破觀察'
                          : snap.chip_stage === 'accumulation'
                            ? '低位吸籌蓄勢'
                            : snap.chip_stage === 'distribution'
                              ? '高位派發警戒'
                              : '籌碼中性整理'}
                      </span>
                    </div>
                    <span className="th-text-muted inline-flex items-center gap-1 font-mono text-[0.75rem]">
                      <span>
                        衰減係數 k = {snap.decay_k ?? 1.0}
                        {snap.turnover_estimated ? '（均量估算換手）' : '（實收股本換手）'}
                      </span>
                      <InfoTooltip
                        title="歷史換手衰減係數 (k)"
                        meaning="控制每日舊籌碼隨換手率被沖掉的速度，系統依 60 日均換手率自動分檔。"
                        guide="怎麼看：活躍小盤股用 1.3（偏近期、過濾對倒）；低換手大盤股用 0.85（延長記憶週期）。"
                        align="right"
                      />
                    </span>
                  </div>

                  {/* 4 張動態籌碼核心指標（交通燈三色分級） */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {[
                      (() => {
                        const c = snap.chip_conc_90;
                        const [tone, sub]: [MetricTone, string] =
                          c < 10
                            ? ['good', '高度鎖定 (<10%)']
                            : c <= 18
                              ? ['warn', '逐步收斂中']
                              : ['bad', '籌碼偏分散'];
                        return {
                          label: '90% 籌碼集中度',
                          val: `${c.toFixed(1)}%`,
                          sub,
                          tone,
                          meaning: '九成場內持倉者的成本價格區間寬度，數值越小代表籌碼越集中。',
                          guide: '怎麼看：<10% 為籌碼高度鎖定；7%～8% 極度集中；>20% 代表籌碼分散。',
                          align: 'left' as const,
                        };
                      })(),
                      (() => {
                        const wr = snap.winner_ratio;
                        const p30 = snap.pct_30d ?? 0;
                        const [tone, statusText]: [MetricTone, string] =
                          wr == null
                            ? ['neutral', '無資料']
                            : wr >= 70 && wr <= 92 && p30 <= 20
                              ? ['good', '蓄勢背離']
                              : wr < 35
                                ? ['bad', '套牢盤偏重']
                                : wr > 92
                                  ? ['warn', '高檔獲利豐']
                                  : ['neutral', '中性分布'];
                        return {
                          label: '獲利盤比例',
                          val: wr != null ? `${wr.toFixed(1)}%` : '-',
                          sub: `${statusText}・30日 ${p30 > 0 ? '+' : ''}${p30.toFixed(1)}%`,
                          tone,
                          meaning: '持倉成本低於目前收盤價（處於賺錢狀態）的籌碼占比。',
                          guide: '怎麼看：股價低位平盤（30日漲幅 ≤20%）但獲利盤達 70%～90%，常為主力吸籌尾聲。',
                          align: 'center' as const,
                        };
                      })(),
                      (() => {
                        const pen = snap.penetration_ratio;
                        const tr = snap.turnover_rate ?? 0;
                        const [tone, statusText]: [MetricTone, string] =
                          pen == null
                            ? ['neutral', '無資料']
                            : pen >= 3
                              ? ['good', '控盤輕盈']
                              : pen < 0
                                ? ['bad', '走弱承壓']
                                : tr >= 10 && pen < 1
                                  ? ['bad', '爆量低穿透']
                                  : ['warn', '動能普通'];
                        return {
                          label: '籌碼穿透率',
                          val: pen != null ? pen.toFixed(2) : '-',
                          sub: `${statusText}・換手 ${snap.turnover_rate?.toFixed(2) ?? '-'}%`,
                          tone,
                          meaning: '當日漲跌幅(%) ÷ 當日換手率(%)，衡量主力拉升所遇拋壓輕重。',
                          guide: '怎麼看：上漲日 >=3（甚至 >7）代表控盤輕盈真突破；大漲但穿透率 <1 須防假突破或派發。',
                          align: 'center' as const,
                        };
                      })(),
                      (() => {
                        const ok = Boolean(snap.vwma_breakout);
                        const tone: MetricTone = ok ? 'good' : 'neutral';
                        return {
                          label: 'VWMA 5/13/34',
                          val: ok ? '粘合突破' : '未粘合',
                          sub:
                            snap.vwma5 && snap.vwma34
                              ? `${snap.vwma5} / ${snap.vwma34}`
                              : '成交量加權均線',
                          tone,
                          meaning: '以成交量加權的 5 / 13 / 34 日均線，比一般 SMA 更貼近真實市場成本。',
                          guide: '怎麼看：三線高度粘合且股價收紅站上三線時，屬盈虧比相對佔優的啟動點。',
                          align: 'right' as const,
                        };
                      })(),
                    ].map((card) => {
                      const tc = toneClasses(card.tone);
                      return (
                        <div key={card.label} className={`th-subtle rounded-xl border p-3 ${tc.border}`}>
                          <div className="th-text-muted flex items-center gap-1 text-[0.75rem]">
                            <span>{card.label}</span>
                            <InfoTooltip
                              title={card.label}
                              meaning={card.meaning}
                              guide={card.guide}
                              align={card.align}
                            />
                          </div>
                          <div className={`mt-1 font-mono text-base font-bold ${tc.val}`}>
                            {card.val}
                          </div>
                          <div className={`mt-0.5 text-[0.6875rem] font-medium ${tc.badge}`}>
                            {card.sub}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* 橫向籌碼峰分布圖 ＋ 交易前五步自查清單 */}
                  <div className="grid gap-4 md:grid-cols-2">
                    {/* 左：橫向籌碼峰分布圖 */}
                    {detail?.chip_profile && detail.chip_profile.length > 0 && (
                      <div className="th-subtle rounded-xl border p-3">
                        <div className="mb-2 flex items-center justify-between text-[0.75rem]">
                          <span className="th-text inline-flex items-center gap-1 font-semibold">
                            <span>持倉成本籌碼峰分布</span>
                            <InfoTooltip
                              title="持倉成本籌碼峰分布"
                              meaning="顯示各價位目前殘留的持倉比例（柱子越長代表該價位堆積越多籌碼）。"
                              guide="怎麼看：低位單峰集中＝吸籌支撐強；上方藍色長峰＝套牢壓力區；高檔雙峰＝警戒派發。"
                              align="left"
                            />
                          </span>
                          <span className="flex items-center gap-2 text-[0.6875rem]">
                            <span className="flex items-center gap-1 text-rose-400">
                              <span className="inline-block h-2 w-2 rounded-xs bg-rose-500/80" /> 獲利盤
                            </span>
                            <span className="flex items-center gap-1 text-sky-400">
                              <span className="inline-block h-2 w-2 rounded-xs bg-sky-500/60" /> 套牢盤
                            </span>
                          </span>
                        </div>
                        <div className="flex max-h-52 flex-col-reverse gap-0.5 overflow-y-auto pr-1">
                          {detail.chip_profile.map((bin) => (
                            <div
                              key={bin.price}
                              className="group flex items-center gap-2 text-[0.6875rem]"
                              title={`價位 ${bin.price}｜籌碼占比 ${bin.pct}%（${bin.profit ? '獲利盤' : '套牢盤'}）`}
                            >
                              <span className="th-text-muted w-14 shrink-0 text-right font-mono">
                                {bin.price}
                              </span>
                              <div className="h-2 flex-1 overflow-hidden rounded-xs bg-slate-500/10">
                                <div
                                  className={`h-full rounded-xs transition-all ${
                                    bin.profit ? 'bg-rose-500/75' : 'bg-sky-500/55'
                                  }`}
                                  style={{ width: `${Math.max(3, bin.norm)}%` }}
                                />
                              </div>
                              <span className="th-text-muted w-10 shrink-0 font-mono opacity-80">
                                {bin.pct.toFixed(1)}%
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 右：交易前五步實戰校驗清單（含 X/5 結論、三色燈號、? 規則展開與底部口訣） */}
                    {(() => {
                      const isDist = snap.chip_stage === 'distribution';
                      const fiveSteps: Array<{
                        status: 'pass' | 'wait' | 'danger';
                        title: string;
                        desc: string;
                      }> = [
                        {
                          status:
                            (snap.chip_conc_90 ?? 99) < 10 && (snap.avg_turnover_60d ?? 0) >= 0.5
                              ? 'pass'
                              : 'wait',
                          title: '1. 90% 集中度夠低（< 10%）且具流動性',
                          desc: `目前 ${snap.chip_conc_90.toFixed(1)}%，60日均換手 ${snap.avg_turnover_60d?.toFixed(2) ?? '-'}%`,
                        },
                        {
                          status:
                            (snap.winner_ratio ?? 0) >= 70 &&
                            (snap.winner_ratio ?? 0) <= 92 &&
                            (snap.pct_30d ?? 0) <= 20
                              ? 'pass'
                              : 'wait',
                          title: '2. 價平獲利盤升背離（獲利盤 70～90%）',
                          desc: `獲利盤 ${snap.winner_ratio?.toFixed(1) ?? '-'}%，30日漲幅 ${snap.pct_30d != null ? `${snap.pct_30d > 0 ? '+' : ''}${snap.pct_30d.toFixed(1)}%` : '-'}`,
                        },
                        {
                          status: 'pass',
                          title: '3. 已依個股股性校準換手衰減係數',
                          desc: `系統自動套用 k = ${snap.decay_k ?? 1.0}（同尺橫向比較）`,
                        },
                        {
                          status:
                            Boolean(snap.vwma_breakout) || (snap.penetration_ratio ?? 0) >= 3
                              ? 'pass'
                              : 'wait',
                          title: '4. 突破穿透率放大或 VWMA 5/13/34 粘合站上',
                          desc: `穿透率 ${snap.penetration_ratio?.toFixed(2) ?? '-'}｜${snap.vwma_breakout ? 'VWMA 已粘合突破' : '等待突破訊號'}`,
                        },
                        {
                          status: isDist ? 'danger' : 'pass',
                          title: '5. 無高位爆量派發警訊（一票否決紅線）',
                          desc: isDist
                            ? '紅燈警戒：高檔高換手低穿透率，須嚴防主力派發！'
                            : '尚未出現高檔放量派發背離，進場仍請嚴設停損',
                        },
                      ];

                      const passCount = fiveSteps.filter((st) => st.status === 'pass').length;
                      const verdict = isDist
                        ? {
                            label: '派發警戒・一票否決',
                            cls: 'border-rose-500/50 bg-rose-500/15 text-rose-400',
                          }
                        : passCount === 5
                          ? {
                              label: '5/5 啟動觀察',
                              cls: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-400',
                            }
                          : passCount === 4
                            ? {
                                label: '4/5 蓄勢待發',
                                cls: 'border-sky-500/50 bg-sky-500/15 text-sky-400',
                              }
                            : {
                                label: `${passCount}/5 先行觀望`,
                                cls: 'border-amber-500/40 bg-amber-500/10 text-amber-400',
                              };

                      return (
                        <div className="th-subtle flex flex-col justify-between rounded-xl border p-3">
                          <div>
                            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-1.5">
                              <div className="flex items-center gap-2">
                                <span className="th-text text-[0.75rem] font-semibold">
                                  動態籌碼五步自查清單
                                </span>
                                <span
                                  className={`rounded-full border px-2 py-0.5 font-mono text-[0.6875rem] font-semibold ${verdict.cls}`}
                                >
                                  {verdict.label}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => setShowChipRules((v) => !v)}
                                className="th-surface th-text-sub inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[0.6875rem] font-medium transition hover:opacity-85"
                              >
                                <HelpCircle className="h-3 w-3 text-[var(--accent)]" />
                                {showChipRules ? '收起規則' : '規則'}
                              </button>
                            </div>

                            {showChipRules && (
                              <div className="th-surface th-border th-text-sub mb-3 space-y-1 rounded-lg border p-2.5 text-[0.6875rem] leading-relaxed">
                                <div className="th-text font-semibold">判讀原則（綠勾越多越佳）：</div>
                                <div>• <strong>5/5 通過</strong>：籌碼鎖定＋獲利盤蓄勢＋突破訊號＋無派發，屬高勝率啟動觀察。</div>
                                <div>• <strong>4/5 通過</strong>：多數已就緒（通常只差第 4 步突破），適合放自選等發動。</div>
                                <div>• <strong>3/5 以下</strong>：籌碼分散或套牢盤偏重，建議先行觀望。</div>
                                <div>• <strong>第 5 步紅燈 ✕（一票否決）</strong>：高檔爆量低穿透率代表派發風險，優先避開或嚴格停損。</div>
                                <div className="th-text-muted">※ 燈號：綠 ✓ 通過 ／ 黃 ! 未達標等待中 ／ 紅 ✕ 風險否決</div>
                              </div>
                            )}

                            <ul className="space-y-2 text-xs">
                              {fiveSteps.map((step) => (
                                <li key={step.title} className="flex items-start gap-2">
                                  <span
                                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[0.6875rem] font-bold ${
                                      step.status === 'pass'
                                        ? 'bg-emerald-500/20 text-emerald-400'
                                        : step.status === 'danger'
                                          ? 'bg-rose-500/25 text-rose-400'
                                          : 'bg-amber-500/20 text-amber-400'
                                    }`}
                                  >
                                    {step.status === 'pass' ? '✓' : step.status === 'danger' ? '✕' : '!'}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="th-text text-[0.75rem] font-medium">
                                      {step.title}
                                    </div>
                                    <div className="th-text-muted text-[0.6875rem]">{step.desc}</div>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          </div>

                          <div className="th-border th-text-muted mt-3 border-t pt-2 text-[0.6875rem]">
                            口訣：<strong className="text-emerald-400">5/5 啟動</strong> ·{' '}
                            <strong className="text-sky-400">4/5 蓄勢</strong> ·{' '}
                            <strong className="text-amber-400">≤3/5 觀望</strong> ·{' '}
                            <strong className="text-rose-400">第5步紅✕否決</strong>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}

              {/* 基本面估值卡（交通燈三色分級） */}
              <div className="grid grid-cols-3 gap-2.5">
                {[
                  (() => {
                    const v = snap.pe_ratio;
                    const [tone, status]: [MetricTone, string] =
                      v == null
                        ? ['neutral', '無公開資料']
                        : v > 0 && v <= 20
                          ? ['good', '合理偏低']
                          : v > 20 && v <= 35
                            ? ['warn', '估值適中']
                            : ['bad', '估值偏貴'];
                    return {
                      label: '本益比 (PE)',
                      val: v != null ? `${v.toFixed(2)} 倍` : '無資料',
                      tone,
                      status,
                      meaning: '股價 ÷ 每股盈餘 (EPS)，衡量買進後需要幾年獲利才能回本。',
                      guide: '怎麼看：傳統股 <15 倍、科技成長股 <25 倍屬合理；>40 倍估值偏高需靠強動能支撐。',
                      align: 'left' as const,
                    };
                  })(),
                  (() => {
                    const v = snap.dividend_yield;
                    const [tone, status]: [MetricTone, string] =
                      v == null
                        ? ['neutral', '無公開資料']
                        : v >= 4.5
                          ? ['good', '高息防禦']
                          : v >= 2.5
                            ? ['warn', '穩健配息']
                            : ['neutral', '成長低息'];
                    return {
                      label: '現金殖利率',
                      val: v != null ? `${v.toFixed(2)}%` : '無資料',
                      tone,
                      status,
                      meaning: '年度現金股利 ÷ 目前股價，代表每年配息的現金報酬率。',
                      guide: '怎麼看：台股 >=4.5% 具備良好下檔防禦力；高成長科技股偏低屬正常現象。',
                      align: 'center' as const,
                    };
                  })(),
                  (() => {
                    const v = snap.pb_ratio;
                    const [tone, status]: [MetricTone, string] =
                      v == null
                        ? ['neutral', '無公開資料']
                        : v > 0 && v <= 1.5
                          ? ['good', '安全邊際']
                          : v <= 4
                            ? ['warn', '合理區間']
                            : ['bad', '溢價偏高'];
                    return {
                      label: '股價淨值比 (PB)',
                      val: v != null ? `${v.toFixed(2)} 倍` : '無資料',
                      tone,
                      status,
                      meaning: '股價 ÷ 每股淨值，衡量股價相對於公司帳面資產的倍數。',
                      guide: '怎麼看：PB <1.2 倍在金融/傳產/景氣循環股通常具備帳面價值安全邊際。',
                      align: 'right' as const,
                    };
                  })(),
                ].map((v) => {
                  const tc = toneClasses(v.tone);
                  return (
                    <div
                      key={v.label}
                      className={`th-surface rounded-xl border p-3 text-center ${tc.border}`}
                    >
                      <div className="th-text-muted flex items-center justify-center gap-1 text-[0.75rem]">
                        <span>{v.label}</span>
                        <InfoTooltip
                          title={v.label}
                          meaning={v.meaning}
                          guide={v.guide}
                          align={v.align}
                        />
                      </div>
                      <div className={`mt-1 font-mono text-base font-bold ${tc.val}`}>
                        {v.val}
                      </div>
                      <div className={`mt-0.5 text-[0.6875rem] font-medium ${tc.badge}`}>
                        {v.status}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* 台股三大法人明細表 */}
              {recentChips.length > 0 && (
                <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                  <div className="mb-2 text-xs font-bold text-white">
                    台股三大法人近期買賣超（單位：張）
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-slate-400">
                        <tr className="border-b border-slate-800">
                          <th className="py-1.5 pr-3">日期</th>
                          <th className="py-1.5 pr-3 text-right">外資</th>
                          <th className="py-1.5 pr-3 text-right">投信</th>
                          <th className="py-1.5 pr-3 text-right">自營商</th>
                          <th className="py-1.5 text-right">合計</th>
                        </tr>
                      </thead>
                      <tbody>
                        {recentChips.map((c) => (
                          <tr key={c.date} className="border-b border-slate-800/50 last:border-none">
                            <td className="py-1.5 pr-3 text-slate-300">{c.date}</td>
                            <td className={`py-1.5 pr-3 text-right font-mono ${c.foreign >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                              {c.foreign > 0 ? `+${c.foreign}` : c.foreign}
                            </td>
                            <td className={`py-1.5 pr-3 text-right font-mono ${c.trust >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                              {c.trust > 0 ? `+${c.trust}` : c.trust}
                            </td>
                            <td className={`py-1.5 pr-3 text-right font-mono ${c.dealer >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                              {c.dealer > 0 ? `+${c.dealer}` : c.dealer}
                            </td>
                            <td className={`py-1.5 text-right font-mono font-semibold ${c.total >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                              {c.total > 0 ? `+${c.total}` : c.total}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 個人交易筆記 */}
              <div className="th-surface rounded-2xl border p-4">
                <div className="th-text mb-2 flex items-center justify-between text-xs font-bold">
                  <span>個人觀察與交易筆記（自動存於手機本地）</span>
                  <span className="th-text-muted font-normal">可隨設定頁 JSON 備份匯出</span>
                </div>
                <textarea
                  rows={4}
                  value={userData.stockNotes[sKey] || ''}
                  onChange={(e) => onUpdateNote(sKey, e.target.value)}
                  placeholder="記錄你的進場理由、觀察重點、法說會日期或操作紀律..."
                  className="th-input w-full rounded-xl border p-3 text-xs placeholder:opacity-60"
                />
              </div>

              {/* 近期相關新聞 */}
              {newsList.length > 0 && (
                <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                  <div className="mb-2.5 flex items-center gap-2 text-sm font-bold text-white">
                    <Newspaper className="h-4 w-4 text-sky-400" />
                    近期相關新聞
                  </div>
                  <ul className="space-y-2">
                    {newsList.map((n, idx) => (
                      <li key={`${n.title}-${idx}`}>
                        <a
                          href={n.link}
                          target="_blank"
                          rel="noreferrer"
                          className="group flex items-start justify-between gap-2 rounded-lg p-2 text-xs text-slate-300 transition hover:bg-slate-800/70 hover:text-white"
                        >
                          <span>
                            {n.source && (
                              <span className="mr-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[0.6875rem] text-sky-300">
                                {n.source}
                              </span>
                            )}
                            {n.title}
                          </span>
                          <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500 group-hover:text-sky-400" />
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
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
