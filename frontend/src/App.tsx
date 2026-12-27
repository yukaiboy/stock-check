import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Check,
  Copy,
  Filter,
  Flame,
  GripVertical,
  LayoutGrid,
  Loader2,
  PanelLeft,
  Scale,
  Search,
  Settings,
  Star,
  TableProperties,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  BenchmarksData,
  DailyPicksData,
  DailyScoreLogEntry,
  EvalHorizon,
  LocalUserData,
  MarketBias,
  MarketIndexSummary,
  MetaInfo,
  PositionRecord,
  ScreenerFilters,
  SkillManifestItem,
  StockSnapshot,
  ThemeId,
  TradeJournalEntry,
  TradePlan,
} from './types';
import { loadUserData, saveUserData } from './utils/storage';
import { applyFontScaleToDocument, applyThemeToDocument } from './utils/themes';
import { getSemanticColors } from './utils/colorScheme';
import { type MarketRegime, computeLocalSkillAnalysis } from './utils/localAnalysis';
import {
  DEFAULT_SKILLS_FALLBACK,
  applyWeightsToAnalysis,
  getEffectiveWeights,
} from './utils/analystEval';
import { InfoTooltip } from './components/InfoTooltip';
import { MacroIndicesPanel, type MacroPanelTab } from './components/MacroIndicesPanel';
import { StockCard } from './components/StockCard';
import {
  calcPositionPnl,
  evaluatePriceAlert,
  formatWatchlistTextReport,
  summarizePortfolio,
} from './utils/marketAnalytics';

// 懶載入大型分頁與互動視窗，讓手機首屏下載體積大幅瘦身
const StockDetailModal = lazy(() =>
  import('./components/StockDetailModal').then((m) => ({ default: m.StockDetailModal }))
);
const IndexDetailModal = lazy(() =>
  import('./components/IndexDetailModal').then((m) => ({ default: m.IndexDetailModal }))
);
const QuickSearchModal = lazy(() =>
  import('./components/QuickSearchModal').then((m) => ({ default: m.QuickSearchModal }))
);
const StockCompareModal = lazy(() =>
  import('./components/StockCompareModal').then((m) => ({ default: m.StockCompareModal }))
);
const AnalystPerformancePage = lazy(() =>
  import('./components/AnalystPerformancePage').then((m) => ({
    default: m.AnalystPerformancePage,
  }))
);
const SettingsPage = lazy(() =>
  import('./components/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);

type TabKey = 'picks' | 'screener' | 'watchlist' | 'performance' | 'settings';

const INITIAL_FILTERS: ScreenerFilters = {
  market: 'ALL',
  search: '',
  maAlignment: 'ALL',
  strategy: 'ALL',
  minRsi: '',
  maxRsi: '',
  minVolRatio: '',
  maxPe: '',
  minYield: '',
  maxConc90: '',
  onlyBreakout20d: false,
  onlyMacdCross: false,
  onlyKdCross: false,
  onlyInstBuy: false,
  onlyInstSell: false,
  onlyVwmaBreakout: false,
  onlyDistribution: false,
  onlyMtfResonance: false,
  sortBy: 'ai_score',
};

export default function App() {
  const [tab, setTab] = useState<TabKey>('picks');
  const [macroPanelTab, setMacroPanelTab] = useState<MacroPanelTab>('indices');
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);
  const [compareKeys, setCompareKeys] = useState<string[]>([]);
  const [compareModalOpen, setCompareModalOpen] = useState(false);
  const [reportCopied, setReportCopied] = useState(false);
  const [meta, setMeta] = useState<MetaInfo | null>(null);
  const [picks, setPicks] = useState<DailyPicksData>({ TW: [], US: [] });
  const [screener, setScreener] = useState<StockSnapshot[]>([]);
  const [skills, setSkills] = useState<SkillManifestItem[]>([]);
  const [benchmarks, setBenchmarks] = useState<BenchmarksData>({ TW: [], US: [] });
  const [indices, setIndices] = useState<MarketIndexSummary[]>([]);
  const [selectedIndex, setSelectedIndex] = useState<MarketIndexSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [filters, setFilters] = useState<ScreenerFilters>(INITIAL_FILTERS);
  const [selectedStock, setSelectedStock] = useState<StockSnapshot | null>(null);
  const [selectedStockList, setSelectedStockList] = useState<StockSnapshot[]>([]);
  const [watchlistHealthFilter, setWatchlistHealthFilter] = useState<
    'ALL' | 'BULL' | 'FLAT' | 'BEAR' | 'WARN' | 'ALERT' | 'HOLDING'
  >('ALL');
  const [activeGroupId, setActiveGroupId] = useState<string>('ALL');
  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [userData, setUserData] = useState<LocalUserData>(() => loadUserData());
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [indicesExpanded, setIndicesExpanded] = useState(true);
  const [watchlistSortBy, setWatchlistSortBy] = useState<
    'custom' | 'ai_score' | 'pct_1d' | 'pct_20d' | 'rsi14' | 'vol_ratio' | 'symbol'
  >('custom');
  const [watchlistSortDir, setWatchlistSortDir] = useState<'desc' | 'asc'>('desc');
  const [draggedKey, setDraggedKey] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);

  // 同步儲存使用者設定與套用 HTML 主題、字體縮放屬性
  useEffect(() => {
    saveUserData(userData);
    applyThemeToDocument(userData.theme);
    applyFontScaleToDocument(userData.fontScale);
  }, [userData]);

  const fetchAllData = async (forceNoCache = false) => {
    setLoading(true);
    setLoadError(null);
    const reqInit: RequestInit = forceNoCache ? { cache: 'no-store' } : {};
    try {
      const [metaRes, picksRes, screenerRes, skillsRes, benchRes, idxRes] = await Promise.all([
        fetch('./data/meta.json', reqInit),
        fetch('./data/daily_picks.json', reqInit),
        fetch('./data/screener.json', reqInit),
        fetch('./data/skills_manifest.json', reqInit),
        fetch('./data/benchmarks.json', reqInit),
        fetch('./data/indices.json', reqInit),
      ]);
      if (!metaRes.ok || !picksRes.ok || !screenerRes.ok) {
        throw new Error('找不到盤後靜態資料，請先執行 Python 管線或等待 GitHub Actions 完成首次更新。');
      }
      const [metaJson, picksJson, screenerJson, skillsJson, benchJson, idxJson] = await Promise.all([
        metaRes.json() as Promise<MetaInfo>,
        picksRes.json() as Promise<DailyPicksData>,
        screenerRes.json() as Promise<StockSnapshot[]>,
        skillsRes.ok
          ? (skillsRes.json() as Promise<{ skills: SkillManifestItem[] }>)
          : Promise.resolve({ skills: [] }),
        benchRes.ok
          ? (benchRes.json() as Promise<BenchmarksData>)
          : Promise.resolve({ TW: [], US: [] }),
        idxRes.ok
          ? (idxRes.json() as Promise<MarketIndexSummary[]>)
          : Promise.resolve([]),
      ]);
      setMeta(metaJson);
      setPicks(picksJson);
      setScreener(screenerJson);
      setSkills(skillsJson.skills || []);
      setBenchmarks(benchJson);
      setIndices(idxJson);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '資料載入失敗');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchAllData();
  }, []);

  const stockKey = (s: Pick<StockSnapshot, 'market' | 'symbol'>) => `${s.market}_${s.symbol}`;

  const toggleWatch = (s: StockSnapshot) => {
    const key = stockKey(s);
    setUserData((prev) => ({
      ...prev,
      watchlist: prev.watchlist.includes(key)
        ? prev.watchlist.filter((k) => k !== key)
        : [...prev.watchlist, key],
    }));
  };

  const setTheme = (theme: ThemeId) => {
    setUserData((prev) => ({ ...prev, theme }));
  };

  const isShortMode = userData.marketBias === 'short';
  const sem = getSemanticColors(userData.colorConvention);

  /** 切換全域多空模式並自動聯動動態篩選條件 */
  const handleSwitchBias = (nextBias: MarketBias) => {
    setUserData((prev) => ({ ...prev, marketBias: nextBias }));
    if (nextBias === 'short') {
      setFilters((f) => ({
        ...f,
        maAlignment: 'bearish',
        onlyBreakout20d: false,
        onlyVwmaBreakout: false,
        onlyMacdCross: false,
        onlyKdCross: false,
        onlyInstBuy: false,
      }));
    } else {
      setFilters((f) => ({
        ...f,
        maAlignment: 'ALL',
        onlyInstSell: false,
        onlyDistribution: false,
      }));
    }
  };

  const isInverseEtf = (s: Pick<StockSnapshot, 'symbol' | 'name'>) =>
    s.symbol.endsWith('R') || s.name.includes('反1');

  /** 取得空方近端防守停損價（優先取高於現價的 MA20 月線 → 近 20 日高點 → 布林上軌 → 壓力價） */
  const getShortDefensePrice = (s: StockSnapshot) => {
    const candidates = [
      s.ma20,
      s.high20,
      s.bb_upper,
      s.ai_analysis?.resistance_price,
      s.high60,
    ].filter((v): v is number => typeof v === 'number' && v > s.close * 1.005);
    const chosen = candidates.length > 0 ? candidates[0] : s.close * 1.07;
    return Number(chosen.toFixed(2));
  };

  /** 依目前多／空模式取得顯示用「方向契合度分數」（空方模式為 100 - 原分，高分永遠代表越契合當前方向） */
  const getDisplayScore = (s: StockSnapshot) => {
    const raw = s.ai_analysis?.overall_score ?? s.ai_score ?? s.quant_score;
    return isShortMode ? Math.max(0, Math.min(100, 100 - raw)) : raw;
  };

  const getDisplaySignal = (s: StockSnapshot) => {
    if (!isShortMode) return s.ai_analysis?.signal ?? s.ai_signal ?? 'neutral';
    const shortFit = getDisplayScore(s);
    if (shortFit >= 58) return 'bullish'; // 高空方契合度（原分 ≤ 42）
    if (shortFit <= 35) return 'bearish'; // 低空方契合度（原分 ≥ 65，屬強多不適合空）
    return 'neutral';
  };

  const formatPctClass = (pct: number | null | undefined) => {
    const val = pct ?? 0;
    if (userData.colorConvention === 'tw') {
      return val >= 0 ? 'th-price-up-tw' : 'th-price-down-tw';
    }
    return val >= 0 ? 'th-price-down-tw' : 'th-price-up-tw';
  };

  const currentTabLabel =
    tab === 'picks'
      ? '每日精選'
      : tab === 'screener'
        ? '動態篩選'
        : tab === 'watchlist'
          ? '自選股'
          : tab === 'performance'
            ? '分析師績效'
            : '設定 & Skills';

  // 目前啟用的分析師歸一化權重（支援預設 / 手動自訂 / 自動動態權重）
  const effectiveWeights = useMemo(
    () => getEffectiveWeights(skills, userData),
    [skills, userData]
  );

  const skillCatalog = useMemo(
    () => (skills.length > 0 ? skills : DEFAULT_SKILLS_FALLBACK),
    [skills]
  );

  // 台股每日精選（套用使用者目前分析師開關與權重即時重算總分）
  const weightedTwPicks = useMemo(
    () =>
      picks.TW
        .map((s) => {
          if (!s.ai_analysis) return s;
          const nextAi = applyWeightsToAnalysis(s.ai_analysis, effectiveWeights);
          return {
            ...s,
            ai_score: nextAi.overall_score,
            ai_signal: nextAi.signal,
            ai_analysis: nextAi,
          };
        })
        .sort((a, b) => (b.ai_score ?? b.quant_score) - (a.ai_score ?? a.quant_score)),
    [picks.TW, effectiveWeights]
  );

  // 美股前 10 大風向龍頭（置於關鍵指數看板旁供大盤判斷參考）
  const usLeaders = useMemo(
    () => screener.filter((s) => s.market === 'US'),
    [screener]
  );

  // 台股全市場本地毫秒級篩選
  const filteredScreener = useMemo(() => {
    const q = filters.search.trim().toUpperCase();
    const minRsi = filters.minRsi !== '' ? Number(filters.minRsi) : null;
    const maxRsi = filters.maxRsi !== '' ? Number(filters.maxRsi) : null;
    const minVol = filters.minVolRatio !== '' ? Number(filters.minVolRatio) : null;
    const maxPe = filters.maxPe !== '' ? Number(filters.maxPe) : null;
    const minYield = filters.minYield !== '' ? Number(filters.minYield) : null;
    const maxConc90 = filters.maxConc90 !== '' ? Number(filters.maxConc90) : null;

    const list = screener.filter((s) => {
      if (s.market !== 'TW') return false;
      if (
        q &&
        !s.symbol.toUpperCase().includes(q) &&
        !s.name.toUpperCase().includes(q) &&
        !(s.sector || '').toUpperCase().includes(q)
      ) {
        return false;
      }
      if (filters.maAlignment !== 'ALL' && s.ma_alignment !== filters.maAlignment) return false;
      if (filters.strategy !== 'ALL' && !s.matched_strategies.includes(filters.strategy)) {
        return false;
      }
      if (minRsi !== null && (s.rsi14 === null || s.rsi14 < minRsi)) return false;
      if (maxRsi !== null && (s.rsi14 === null || s.rsi14 > maxRsi)) return false;
      if (minVol !== null && (s.vol_ratio === null || s.vol_ratio < minVol)) return false;
      if (maxPe !== null && (s.pe_ratio == null || s.pe_ratio <= 0 || s.pe_ratio > maxPe)) return false;
      if (minYield !== null && (s.dividend_yield == null || s.dividend_yield < minYield)) return false;
      if (maxConc90 !== null && (s.chip_conc_90 == null || s.chip_conc_90 > maxConc90)) return false;
      if (filters.onlyBreakout20d && !s.breakout_20d) return false;
      if (filters.onlyMacdCross && !s.macd_golden_cross) return false;
      if (filters.onlyKdCross && !s.kd_golden_cross) return false;
      if (filters.onlyInstBuy && (s.inst_total ?? 0) <= 0) return false;
      if (filters.onlyInstSell && (s.inst_total ?? 0) >= 0) return false;
      if (filters.onlyVwmaBreakout && !s.vwma_breakout) return false;
      if (filters.onlyDistribution && s.chip_stage !== 'distribution') return false;
      if (
        filters.onlyMtfResonance &&
        s.mtf_resonance !== 'bull_resonance' &&
        (s.mtf_score ?? 0) < 75
      ) {
        return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      const getVal = (item: StockSnapshot) => {
        switch (filters.sortBy) {
          case 'ai_score':
            return getDisplayScore(item);
          case 'quant_score':
            return isShortMode ? 100 - item.quant_score : item.quant_score;
          case 'pct_1d':
            return isShortMode ? -(item.pct_1d ?? 999) : (item.pct_1d ?? -999);
          case 'pct_20d':
            return isShortMode ? -(item.pct_20d ?? 999) : (item.pct_20d ?? -999);
          case 'vol_ratio':
            return item.vol_ratio ?? -999;
          case 'rsi14':
            return isShortMode ? -(item.rsi14 ?? 999) : (item.rsi14 ?? -999);
          case 'dividend_yield':
            return item.dividend_yield ?? -999;
        }
      };
      return getVal(b) - getVal(a);
    });
  }, [screener, filters, isShortMode]);

  // 大盤環境濾網狀態（加權指數是否低於 MA20 ＋ VIX 最新值），供風控師與空方提醒即時套用
  const marketRegime = useMemo<MarketRegime>(() => {
    const twSeries = benchmarks.TW || [];
    let twBelowMa20 = false;
    if (twSeries.length >= 20) {
      const recent20 = twSeries.slice(-20);
      const ma20 = recent20.reduce((sum, p) => sum + p.close, 0) / recent20.length;
      twBelowMa20 = recent20[recent20.length - 1].close < ma20;
    }
    const vixIdx = indices.find((x) => x.id === 'VIX');
    return {
      twBelowMa20,
      vixClose: vixIdx?.close ?? null,
    };
  }, [benchmarks.TW, indices]);

  const isMarketBearish = Boolean(
    marketRegime.twBelowMa20 || (marketRegime.vixClose != null && marketRegime.vixClose > 25)
  );

  // 計算盤後靜態資料的新鮮度（24h 內綠燈、24~72h 琥珀黃偏舊、>72h 紅燈請更新）
  const dataFreshness = useMemo(() => {
    if (!meta?.updated_at) return null;
    const displayTime = meta.updated_at.slice(0, 19);
    const iso = `${displayTime.replace(' ', 'T')}+08:00`;
    const ts = Date.parse(iso);
    const diffHours = Number.isFinite(ts) ? (Date.now() - ts) / 3_600_000 : 0;

    let dotCls = 'bg-emerald-500';
    let badgeCls = 'th-subtle th-text-muted border';
    let statusTag = '';
    if (diffHours > 72) {
      dotCls = 'bg-rose-500';
      badgeCls = 'border border-rose-500/40 bg-rose-500/12 text-rose-400';
      statusTag = '請更新';
    } else if (diffHours > 24) {
      dotCls = 'bg-amber-500';
      badgeCls = 'border border-amber-500/40 bg-amber-500/12 text-amber-400';
      statusTag = '偏舊';
    }

    const twUpd = meta.market_updated?.TW?.slice(0, 19) || '-';
    const usUpd = meta.market_updated?.US?.slice(0, 19) || '-';
    const tooltip = `最後更新：${displayTime}\n台股資料：${twUpd}\n美股資料：${usUpd}`;

    return { displayTime, dotCls, badgeCls, statusTag, tooltip };
  }, [meta]);

  // 台股空方精選榜（空方模式啟用時，從全市場即時挑出弱勢破線／法人賣超／高位派發／反向避險 ETF，依空方契合度排序）
  const shortTwPicks = useMemo(() => {
    if (!isShortMode) return [];
    const twAll = screener.filter((s) => s.market === 'TW');
    const isInverseEtf = (s: StockSnapshot) =>
      s.symbol.endsWith('R') || s.name.includes('反1');

    const preCandidates = twAll
      .filter((s) => {
        if (isInverseEtf(s)) return s.volume >= 50000;
        if (s.volume < 300000) return false; // 過濾低流動性冷門股
        return (
          s.ma_alignment === 'bearish' ||
          s.chip_stage === 'distribution' ||
          (s.inst_total ?? 0) < -300 ||
          (s.bias20 ?? 0) < -4
        );
      })
      .map((s) => {
        // 快速空方弱勢初評，先取前 40 檔再做完整 6 專科運算
        let rawWeakness = 0;
        if (s.ma_alignment === 'bearish') rawWeakness += 35;
        if (s.chip_stage === 'distribution') rawWeakness += 25;
        if ((s.inst_total ?? 0) < -500) rawWeakness += 20;
        else if ((s.inst_total ?? 0) < 0) rawWeakness += 8;
        if ((s.bias20 ?? 0) < -5) rawWeakness += 12;
        if ((s.pct_20d ?? 0) < -10) rawWeakness += 10;
        if (isInverseEtf(s)) rawWeakness += 45;
        return { s, rawWeakness };
      })
      .sort((a, b) => b.rawWeakness - a.rawWeakness)
      .slice(0, 40);

    return preCandidates
      .map(({ s }) => {
        const baseAi =
          s.ai_analysis || computeLocalSkillAnalysis(s, s.news || [], skills, marketRegime);
        const weightedAi = applyWeightsToAnalysis(baseAi, effectiveWeights);
        const tags = [...weightedAi.tags];
        if (isInverseEtf(s) && !tags.includes('反向避險 ETF')) {
          tags.unshift('反向避險 ETF');
        } else if (s.chip_stage === 'distribution' && !tags.includes('高位派發')) {
          tags.unshift('高位派發');
        } else if (s.ma_alignment === 'bearish' && !tags.includes('空頭排列')) {
          tags.unshift('空頭排列');
        }
        return {
          ...s,
          ai_score: weightedAi.overall_score,
          ai_signal: weightedAi.signal,
          ai_analysis: { ...weightedAi, tags: tags.slice(0, 4) },
        };
      })
      .sort((a, b) => (100 - (b.ai_score ?? 50)) - (100 - (a.ai_score ?? 50)))
      .slice(0, 15);
  }, [isShortMode, screener, skills, marketRegime, effectiveWeights]);

  const activeTwPicks = isShortMode ? shortTwPicks : weightedTwPicks;

  const watchedStocks = useMemo(() => {
    const map = new Map<string, StockSnapshot>();
    for (const s of screener) {
      map.set(stockKey(s), s);
    }
    return userData.watchlist
      .map((k) => map.get(k))
      .filter((x): x is StockSnapshot => Boolean(x))
      .map((s) => {
        const baseAi =
          s.ai_analysis || computeLocalSkillAnalysis(s, s.news || [], skills, marketRegime);
        const weightedAi = applyWeightsToAnalysis(baseAi, effectiveWeights);
        return {
          ...s,
          ai_score: weightedAi.overall_score,
          ai_signal: weightedAi.signal,
          ai_analysis: weightedAi,
        };
      });
  }, [screener, userData.watchlist, skills, effectiveWeights, marketRegime]);

  // 每次偵測到新交易日時，自動為自選股記錄一筆每日實盤評分快照（同日同股不重複）
  useEffect(() => {
    if (watchedStocks.length === 0) return;
    const existingKeys = new Set(
      userData.dailyScoreLogs.map((l) => `${l.date}_${l.stockKey}`)
    );
    const toAdd: DailyScoreLogEntry[] = [];
    for (const s of watchedStocks) {
      if (!s.date || !s.ai_analysis) continue;
      const sk = stockKey(s);
      const logId = `${s.date}_${sk}`;
      if (existingKeys.has(logId)) continue;
      const skillScores: Record<string, number> = {};
      for (const r of s.ai_analysis.skill_reports) {
        skillScores[r.skill_id] = r.score;
      }
      toAdd.push({
        date: s.date,
        stockKey: sk,
        symbol: s.symbol,
        name: s.name,
        close: s.close,
        overallScore: s.ai_analysis.overall_score,
        skillScores,
      });
    }
    if (toAdd.length > 0) {
      setUserData((prev) => ({
        ...prev,
        dailyScoreLogs: [...prev.dailyScoreLogs, ...toAdd].slice(-300),
      }));
    }
  }, [watchedStocks]);

  // 自選股總體體檢統計（明日偏多 / 區間震盪 / 偏空警戒 / 結構警示 / 觸價提醒 / 我的持股）
  const watchlistHealth = useMemo(() => {
    let bull = 0;
    let flat = 0;
    let bear = 0;
    let warn = 0;
    let alert = 0;
    let holding = 0;
    for (const s of watchedStocks) {
      const key = stockKey(s);
      const rawScore = s.ai_analysis?.overall_score ?? s.ai_score ?? s.quant_score;
      if (rawScore >= 65) bull += 1;
      else if (rawScore <= 42) bear += 1;
      else flat += 1;
      if (s.ma_alignment === 'bearish' || s.chip_stage === 'distribution') warn += 1;
      if (evaluatePriceAlert(s, userData.tradePlans[key], userData.marketBias, getShortDefensePrice(s))) {
        alert += 1;
      }
      if (calcPositionPnl(s.close, userData.positions[key])) {
        holding += 1;
      }
    }
    return { bull, flat, bear, warn, alert, holding };
  }, [watchedStocks, userData.tradePlans, userData.marketBias, userData.positions]);

  const portfolioSummary = useMemo(
    () => summarizePortfolio(watchedStocks, userData.positions),
    [watchedStocks, userData.positions]
  );

  const displayedWatchedStocks = useMemo(() => {
    const activeGroup =
      activeGroupId === 'ALL'
        ? null
        : userData.watchlistGroups.find((g) => g.id === activeGroupId) || null;
    const groupScoped = activeGroup
      ? watchedStocks.filter((s) => activeGroup.keys.includes(stockKey(s)))
      : watchedStocks;
    const base =
      watchlistHealthFilter === 'ALL'
        ? groupScoped
        : groupScoped.filter((s) => {
            const key = stockKey(s);
            const rawScore = s.ai_analysis?.overall_score ?? s.ai_score ?? s.quant_score;
            if (watchlistHealthFilter === 'BULL') return rawScore >= 65;
            if (watchlistHealthFilter === 'FLAT') return rawScore > 42 && rawScore < 65;
            if (watchlistHealthFilter === 'BEAR') return rawScore <= 42;
            if (watchlistHealthFilter === 'ALERT') {
              return Boolean(
                evaluatePriceAlert(s, userData.tradePlans[key], userData.marketBias, getShortDefensePrice(s))
              );
            }
            if (watchlistHealthFilter === 'HOLDING') {
              return Boolean(calcPositionPnl(s.close, userData.positions[key]));
            }
            return s.ma_alignment === 'bearish' || s.chip_stage === 'distribution';
          });
    if (watchlistSortBy === 'custom') return base;
    const factor = watchlistSortDir === 'asc' ? 1 : -1;
    return [...base].sort((a, b) => {
      if (watchlistSortBy === 'symbol') {
        return a.symbol.localeCompare(b.symbol) * factor;
      }
      const getVal = (item: StockSnapshot) => {
        switch (watchlistSortBy) {
          case 'ai_score':
            return getDisplayScore(item);
          case 'pct_1d':
            return item.pct_1d ?? -999;
          case 'pct_20d':
            return item.pct_20d ?? -999;
          case 'rsi14':
            return item.rsi14 ?? -999;
          case 'vol_ratio':
            return item.vol_ratio ?? -999;
        }
      };
      return (getVal(a) - getVal(b)) * factor;
    });
  }, [
    watchedStocks,
    watchlistHealthFilter,
    watchlistSortBy,
    watchlistSortDir,
    userData.tradePlans,
    userData.marketBias,
    userData.positions,
    activeGroupId,
    userData.watchlistGroups,
  ]);

  const toggleWatchlistGroupMember = (groupId: string, key: string) => {
    setUserData((prev) => ({
      ...prev,
      watchlistGroups: prev.watchlistGroups.map((g) => {
        if (g.id !== groupId) return g;
        const exists = g.keys.includes(key);
        return {
          ...g,
          keys: exists ? g.keys.filter((k) => k !== key) : [...g.keys, key],
        };
      }),
    }));
  };

  const handleCreateWatchlistGroup = () => {
    const name = newGroupName.trim();
    if (!name) return;
    const id = `grp_${Date.now()}`;
    setUserData((prev) => ({
      ...prev,
      watchlistGroups: [...prev.watchlistGroups, { id, name, keys: [] }],
    }));
    setNewGroupName('');
    setAddingGroup(false);
    setActiveGroupId(id);
  };

  const handleDeleteWatchlistGroup = (groupId: string) => {
    setUserData((prev) => ({
      ...prev,
      watchlistGroups: prev.watchlistGroups.filter((g) => g.id !== groupId),
    }));
    if (activeGroupId === groupId) setActiveGroupId('ALL');
  };

  const handleSaveScreenerPreset = () => {
    const name = newPresetName.trim();
    if (!name) return;
    setUserData((prev) => ({
      ...prev,
      savedScreenerPresets: [
        ...prev.savedScreenerPresets,
        { id: `preset_${Date.now()}`, name, filters: { ...filters } },
      ].slice(-20),
    }));
    setNewPresetName('');
    setSavingPreset(false);
  };

  const handleDeleteScreenerPreset = (id: string) => {
    setUserData((prev) => ({
      ...prev,
      savedScreenerPresets: prev.savedScreenerPresets.filter((p) => p.id !== id),
    }));
  };

  const toggleCompareStock = (s: StockSnapshot) => {
    const key = stockKey(s);
    setCompareKeys((prev) => {
      if (prev.includes(key)) return prev.filter((k) => k !== key);
      if (prev.length >= 4) return [...prev.slice(1), key];
      return [...prev, key];
    });
  };

  const comparedStocks = useMemo(() => {
    if (compareKeys.length === 0) return [];
    const map = new Map<string, StockSnapshot>();
    for (const s of screener) map.set(stockKey(s), s);
    for (const s of weightedTwPicks) map.set(stockKey(s), s);
    for (const s of watchedStocks) map.set(stockKey(s), s);
    return compareKeys.map((k) => map.get(k)).filter((x): x is StockSnapshot => Boolean(x));
  }, [compareKeys, screener, weightedTwPicks, watchedStocks]);

  const handleCopyWatchlistReport = async () => {
    const text = formatWatchlistTextReport({
      updatedAt: meta?.updated_at.slice(0, 19) || new Date().toISOString().slice(0, 10),
      isMarketBearish,
      marketBias: userData.marketBias,
      watchedStocks,
      tradePlans: userData.tradePlans,
      positions: userData.positions,
      portfolioSummary,
    });
    try {
      await navigator.clipboard.writeText(text);
      setReportCopied(true);
      setTimeout(() => setReportCopied(false), 2000);
    } catch {
      // 忽略剪貼簿權限拒絕
    }
  };

  const openStockModal = (stock: StockSnapshot, contextList: StockSnapshot[]) => {
    setSelectedStockList(contextList);
    setSelectedStock(stock);
  };

  const selectedModalNav = useMemo(() => {
    if (!selectedStock || selectedStockList.length <= 1) return null;
    const idx = selectedStockList.findIndex(
      (item) => item.market === selectedStock.market && item.symbol === selectedStock.symbol
    );
    if (idx === -1) return null;
    return {
      idx,
      total: selectedStockList.length,
      prev: idx > 0 ? selectedStockList[idx - 1] : null,
      next: idx < selectedStockList.length - 1 ? selectedStockList[idx + 1] : null,
    };
  }, [selectedStock, selectedStockList]);

  /** 以目前顯示順序為基準重排自選股，並切換回 custom 模式以保留拖拉結果 */
  const applyReorderedWatchlist = (newVisibleKeys: string[]) => {
    const visibleSet = new Set(newVisibleKeys);
    const hiddenKeys = userData.watchlist.filter((k) => !visibleSet.has(k));
    setUserData((prev) => ({
      ...prev,
      watchlist: [...newVisibleKeys, ...hiddenKeys],
    }));
    setWatchlistSortBy('custom');
  };

  const reorderWatchlist = (sourceKey: string, targetKey: string) => {
    if (!sourceKey || !targetKey || sourceKey === targetKey) return;
    const keys = displayedWatchedStocks.map((s) => stockKey(s));
    const fromIdx = keys.indexOf(sourceKey);
    const toIdx = keys.indexOf(targetKey);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = keys.splice(fromIdx, 1);
    keys.splice(toIdx, 0, moved);
    applyReorderedWatchlist(keys);
  };

  const moveWatchlistItem = (key: string, dir: -1 | 1) => {
    const keys = displayedWatchedStocks.map((s) => stockKey(s));
    const idx = keys.indexOf(key);
    const nextIdx = idx + dir;
    if (idx === -1 || nextIdx < 0 || nextIdx >= keys.length) return;
    [keys[idx], keys[nextIdx]] = [keys[nextIdx], keys[idx]];
    applyReorderedWatchlist(keys);
  };

  // 全域鍵盤快捷鍵：按 / 開啟極速查股（輸入框聚焦或詳情視窗開啟時不攔截）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (selectedStock || selectedIndex) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      setQuickSearchOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedStock, selectedIndex]);

  /** 精緻卡片視圖（委派獨立 StockCard 元件，自選股頁自動附帶觸價紀律警示） */
  const renderStockCard = (
    s: StockSnapshot,
    options?: {
      sortable?: boolean;
      index?: number;
      total?: number;
      contextList?: StockSnapshot[];
    }
  ) => {
    const key = stockKey(s);
    const watched = userData.watchlist.includes(key);
    const score = getDisplayScore(s);
    const signal = getDisplaySignal(s);
    const sortable = Boolean(options?.sortable);
    const shortDef = getShortDefensePrice(s);
    const priceAlert = watched
      ? evaluatePriceAlert(s, userData.tradePlans[key], userData.marketBias, shortDef)
      : null;
    const positionPnl = watched ? calcPositionPnl(s.close, userData.positions[key]) : null;
    const note = watched ? userData.stockNotes[key] : undefined;

    return (
      <StockCard
        key={key}
        stock={s}
        stockKeyId={key}
        watched={watched}
        score={score}
        signal={signal}
        colorConvention={userData.colorConvention}
        sem={sem}
        isShortMode={isShortMode}
        isInverseEtf={isInverseEtf(s)}
        shortDefensePrice={shortDef}
        priceAlert={priceAlert}
        positionPnl={positionPnl}
        note={note}
        isCompared={compareKeys.includes(key)}
        onToggleCompare={() => toggleCompareStock(s)}
        sortable={sortable}
        index={options?.index}
        total={options?.total}
        isDragging={sortable && draggedKey === key}
        isDragOver={sortable && dragOverKey === key && draggedKey !== key}
        formatPctClass={formatPctClass}
        onOpen={() => openStockModal(s, options?.contextList || [s])}
        onToggleWatch={() => toggleWatch(s)}
        onMove={sortable ? (dir) => moveWatchlistItem(key, dir) : undefined}
        onDragStart={(e) => {
          if (!sortable) return;
          setDraggedKey(key);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', key);
        }}
        onDragOver={(e) => {
          if (!sortable) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (dragOverKey !== key) setDragOverKey(key);
        }}
        onDragLeave={() => {
          if (sortable && dragOverKey === key) setDragOverKey(null);
        }}
        onDrop={(e) => {
          if (!sortable) return;
          e.preventDefault();
          const source = e.dataTransfer.getData('text/plain') || draggedKey;
          if (source) reorderWatchlist(source, key);
          setDraggedKey(null);
          setDragOverKey(null);
        }}
        onDragEnd={() => {
          setDraggedKey(null);
          setDragOverKey(null);
        }}
      />
    );
  };

  /** 高密度專業看盤表格視圖 */
  const renderStockTable = (list: StockSnapshot[], options?: { sortable?: boolean }) => {
    const sortable = Boolean(options?.sortable);
    return (
      <div className="th-surface overflow-hidden rounded-2xl border shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="th-subtle th-border th-text-muted border-b text-[0.75rem] uppercase">
              <tr>
                {sortable && <th className="w-16 px-2.5 py-2.5 font-semibold">排序</th>}
                <th className="px-3.5 py-2.5 font-semibold">標的</th>
                <th className="px-3 py-2.5 text-right font-semibold">現價</th>
                <th className="px-3 py-2.5 text-right font-semibold">單日</th>
                <th className="px-3 py-2.5 text-right font-semibold">20日</th>
                <th className="px-3 py-2.5 text-right font-semibold">RSI</th>
                <th className="px-3 py-2.5 text-right font-semibold">量比</th>
                <th className="px-3 py-2.5 text-right font-semibold">法人 / PE</th>
                <th className="px-3 py-2.5 text-center font-semibold">評分</th>
                <th className="px-3 py-2.5 text-center font-semibold">自選</th>
              </tr>
            </thead>
            <tbody>
              {list.map((s, idx) => {
                const key = stockKey(s);
                const watched = userData.watchlist.includes(key);
                const score = getDisplayScore(s);
                const pct = s.pct_1d ?? 0;
                const isDragging = sortable && draggedKey === key;
                const isDragOver = sortable && dragOverKey === key && draggedKey !== key;
                return (
                  <tr
                    key={key}
                    draggable={sortable}
                    onDragStart={(e) => {
                      if (!sortable) return;
                      setDraggedKey(key);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', key);
                    }}
                    onDragOver={(e) => {
                      if (!sortable) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverKey !== key) setDragOverKey(key);
                    }}
                    onDragLeave={() => {
                      if (sortable && dragOverKey === key) setDragOverKey(null);
                    }}
                    onDrop={(e) => {
                      if (!sortable) return;
                      e.preventDefault();
                      const source = e.dataTransfer.getData('text/plain') || draggedKey;
                      if (source) reorderWatchlist(source, key);
                      setDraggedKey(null);
                      setDragOverKey(null);
                    }}
                    onDragEnd={() => {
                      setDraggedKey(null);
                      setDragOverKey(null);
                    }}
                    onClick={() => openStockModal(s, list)}
                    className={`th-border th-surface-hover cursor-pointer border-b transition last:border-none ${
                      isDragging ? 'opacity-45' : ''
                    } ${isDragOver ? 'bg-[var(--accent-soft)]' : ''}`}
                  >
                    {sortable && (
                      <td className="px-2 py-2.5" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-0.5">
                          <span
                            className="th-text-muted cursor-grab p-0.5 active:cursor-grabbing"
                            title="拖拉排序"
                          >
                            <GripVertical className="h-3.5 w-3.5" />
                          </span>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveWatchlistItem(key, -1)}
                            className="th-text-sub rounded p-0.5 hover:opacity-80 disabled:opacity-25"
                            title="上移"
                            aria-label="上移"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx >= list.length - 1}
                            onClick={() => moveWatchlistItem(key, 1)}
                            className="th-text-sub rounded p-0.5 hover:opacity-80 disabled:opacity-25"
                            title="下移"
                            aria-label="下移"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                    )}
                    <td className="px-3.5 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="th-accent-soft rounded border px-1 py-0.5 text-[0.625rem] font-bold">
                          {s.market}
                        </span>
                        <span className="th-text font-mono font-bold">{s.symbol}</span>
                        <span className="th-text-sub max-w-[120px] truncate">{s.name}</span>
                      </div>
                    </td>
                    <td className={`px-3 py-2.5 text-right font-mono font-bold ${formatPctClass(s.pct_1d)}`}>
                      {s.close}
                    </td>
                    <td className={`px-3 py-2.5 text-right font-mono font-medium ${formatPctClass(s.pct_1d)}`}>
                      {pct >= 0 ? `+${pct.toFixed(2)}%` : `${pct.toFixed(2)}%`}
                    </td>
                    <td className={`px-3 py-2.5 text-right font-mono ${formatPctClass(s.pct_20d)}`}>
                      {s.pct_20d != null ? `${s.pct_20d > 0 ? '+' : ''}${s.pct_20d.toFixed(1)}%` : '-'}
                    </td>
                    <td className="th-text-sub px-3 py-2.5 text-right font-mono">
                      {s.rsi14?.toFixed(1) ?? '-'}
                    </td>
                    <td className="th-text-sub px-3 py-2.5 text-right font-mono">
                      {s.vol_ratio ? `${s.vol_ratio.toFixed(2)}x` : '-'}
                    </td>
                    <td className="th-text-sub px-3 py-2.5 text-right font-mono">
                      {s.market === 'TW' && s.inst_total != null
                        ? `${s.inst_total > 0 ? '+' : ''}${s.inst_total}張`
                        : s.pe_ratio != null
                          ? `PE ${s.pe_ratio.toFixed(1)}`
                          : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <span className="th-accent-soft inline-block min-w-[36px] rounded-md border px-1.5 py-0.5 font-mono font-bold">
                        {score}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleWatch(s);
                        }}
                        className="th-text-muted p-1 hover:text-amber-500"
                      >
                        <Star
                          className="h-3.5 w-3.5"
                          fill={watched ? '#f59e0b' : 'none'}
                          color={watched ? '#f59e0b' : 'currentColor'}
                        />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  const renderViewToggle = () => (
    <div className="th-subtle inline-flex rounded-xl border p-1 text-xs">
      <button
        type="button"
        onClick={() => setUserData((p) => ({ ...p, viewMode: 'cards' }))}
        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition ${
          userData.viewMode === 'cards' ? 'th-accent-btn' : 'th-text-sub'
        }`}
        title="卡片視圖"
      >
        <LayoutGrid className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">卡片</span>
      </button>
      <button
        type="button"
        onClick={() => setUserData((p) => ({ ...p, viewMode: 'table' }))}
        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition ${
          userData.viewMode === 'table' ? 'th-accent-btn' : 'th-text-sub'
        }`}
        title="高密度表格"
      >
        <TableProperties className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">表格</span>
      </button>
    </div>
  );

  const mainNavItems = [
    { id: 'picks' as const, label: '每日精選', icon: Flame },
    { id: 'screener' as const, label: '動態篩選', icon: Filter },
    { id: 'watchlist' as const, label: '自選股', icon: Star },
    { id: 'performance' as const, label: '分析師績效', icon: BarChart3 },
  ];

  const navItems = [
    ...mainNavItems,
    { id: 'settings' as const, label: '設定 & Skills', icon: Settings },
  ];

  return (
    <div className="th-app flex min-h-screen pb-20 lg:pb-0">
      {/* 桌面版側邊欄：預設 64px 圖示列，展開為 240px 完整側邊欄（並排推開主畫面，無模糊遮罩） */}
      <aside
        className={`th-sidebar th-border sticky top-0 hidden h-screen shrink-0 flex-col justify-between border-r transition-all duration-200 lg:flex ${
          sidebarExpanded ? 'w-60 px-3 py-3' : 'w-16 items-center px-2 py-3'
        }`}
      >
        {/* 上半部：展開/收合 ＋ 品牌 ＋ 主要導覽 */}
        <div className={`flex flex-col gap-4 ${sidebarExpanded ? 'w-full' : 'items-center'}`}>
          {/* 頂部切換列 */}
          {sidebarExpanded ? (
            <div className="flex w-full items-center justify-between px-1">
              <div className="flex items-center gap-2.5">
                <div className="th-accent-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-lg shadow-sm">
                  <TrendingUp className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h1 className="th-text truncate text-sm font-bold tracking-tight">Stock-Check</h1>
                  <p className="th-text-muted truncate text-[0.6875rem]">篩篩股票</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSidebarExpanded(false)}
                className="th-subtle th-text-sub flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition hover:opacity-85"
                title="收合側邊欄"
                aria-label="收合側邊欄"
              >
                <PanelLeft className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSidebarExpanded(true)}
              className="th-surface th-text-sub flex h-10 w-10 items-center justify-center rounded-xl border transition hover:opacity-85"
              title="展開側邊欄"
              aria-label="展開側邊欄"
            >
              <PanelLeft className="h-4 w-4" />
            </button>
          )}

          {/* 主要導覽按鈕 */}
          <nav className={`flex flex-col gap-1.5 ${sidebarExpanded ? 'w-full' : 'items-center'}`}>
            {mainNavItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              if (sidebarExpanded) {
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                      active
                        ? 'th-accent-soft border font-semibold'
                        : 'th-text-sub th-surface-hover border border-transparent'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                    {item.id === 'watchlist' && (
                      <span className="th-subtle th-text-muted ml-auto rounded-full px-2 py-0.5 font-mono text-[0.6875rem]">
                        {watchedStocks.length}
                      </span>
                    )}
                  </button>
                );
              }
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  title={item.label}
                  aria-label={item.label}
                  className={`relative flex h-10 w-10 items-center justify-center rounded-xl border transition ${
                    active
                      ? 'th-accent-soft font-semibold'
                      : 'th-text-sub th-surface-hover border-transparent'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.id === 'watchlist' && watchedStocks.length > 0 && (
                    <span className="th-accent-btn absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 font-mono text-[0.625rem] font-bold">
                      {watchedStocks.length}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* 下半部：系統狀態 ＋ 設定 & Skills */}
        <div className={`flex flex-col gap-2 ${sidebarExpanded ? 'w-full' : 'items-center'}`}>
          {sidebarExpanded ? (
            <div className="th-surface space-y-1.5 rounded-xl border p-3 text-xs">
              <div className="th-text-muted flex items-center justify-between text-[0.75rem]">
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  收錄標的
                </span>
                <span className="th-text font-mono font-semibold">
                  {meta ? `${meta.counts.total} 檔` : '-'}
                </span>
              </div>
              <div className="th-text-muted flex items-center justify-between text-[0.75rem]">
                <span>專科 Skills</span>
                <span className="font-mono font-semibold text-[var(--accent)]">
                  {skills.length} 位待命
                </span>
              </div>
              {meta && (
                <div className="th-border th-text-muted border-t pt-1.5 font-mono text-[0.6875rem]">
                  更新：{meta.updated_at.slice(0, 19)}
                </div>
              )}
            </div>
          ) : (
            <div
              className="th-subtle th-text-sub relative flex h-10 w-10 items-center justify-center rounded-xl border"
              title={
                meta
                  ? `收錄 ${meta.counts.total} 檔・${skills.length} 位 Skills・更新 ${meta.updated_at.slice(0, 19)}`
                  : '載入系統狀態中'
              }
            >
              <Activity className="h-4 w-4" />
              <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-emerald-500" />
            </div>
          )}

          {sidebarExpanded ? (
            <button
              type="button"
              onClick={() => setTab('settings')}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                tab === 'settings'
                  ? 'th-accent-soft border font-semibold'
                  : 'th-text-sub th-surface-hover border border-transparent'
              }`}
            >
              <Settings className="h-4 w-4 shrink-0" />
              <span className="truncate">設定 &amp; Skills</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setTab('settings')}
              title="設定 & Skills"
              aria-label="設定 & Skills"
              className={`flex h-10 w-10 items-center justify-center rounded-xl border transition ${
                tab === 'settings'
                  ? 'th-accent-soft font-semibold'
                  : 'th-text-sub th-surface-hover border-transparent'
              }`}
            >
              <Settings className="h-4 w-4" />
            </button>
          )}
        </div>
      </aside>

      {/* 右側主工作區 */}
      <div className="flex min-w-0 flex-1 flex-col overflow-x-hidden">
        {/* 極簡單行頂部 Header（全平台統一：左品牌+?狀態整合、右做多/做空切換） */}
        <header className="th-sidebar th-border sticky top-0 z-30 border-b backdrop-blur-md">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2 sm:px-4 sm:py-2.5">
            {/* 左側：品牌 ＋ 整合式 ? 狀態鈕（含迷你狀態點） ＋ 桌面版當前頁名 */}
            <div className="flex min-w-0 items-center gap-2">
              <div className="th-accent-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-lg shadow-sm sm:h-8 sm:w-8 lg:hidden">
                <TrendingUp className="h-4 w-4" />
              </div>
              <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
                <span className="th-text text-sm font-bold tracking-tight">Stock-Check</span>
                {(() => {
                  const statusDotCls =
                    dataFreshness?.statusTag === '請更新'
                      ? 'bg-rose-500'
                      : dataFreshness?.statusTag === '偏舊' || isMarketBearish
                        ? 'bg-amber-500'
                        : 'bg-emerald-500';
                  const regimeDesc = isMarketBearish
                    ? marketRegime.twBelowMa20 &&
                      marketRegime.vixClose != null &&
                      marketRegime.vixClose > 25
                      ? '⚠️ 大盤偏空警戒（加權跌破月線且 VIX > 25），建議切換「做空」或降低倉位。'
                      : marketRegime.twBelowMa20
                        ? '⚠️ 大盤偏空警戒（加權指數低於月線 MA20），建議留意避險或切換「做空」。'
                        : `⚠️ 市場恐慌升溫（VIX=${marketRegime.vixClose?.toFixed(1)}），建議嚴守風控。`
                    : '大盤環境正常順風（加權站穩月線且 VIX 穩定）。';
                  const buildVer =
                    typeof __APP_GIT_HASH__ !== 'undefined' ? __APP_GIT_HASH__ : 'dev';
                  const buildTime =
                    typeof __APP_BUILD_TIME__ !== 'undefined' ? __APP_BUILD_TIME__ : '-';
                  const dataTime = dataFreshness
                    ? `${dataFreshness.displayTime}${dataFreshness.statusTag ? `（${dataFreshness.statusTag}）` : '（最新）'}`
                    : '讀取中';
                  return (
                    <span className="relative inline-flex items-center">
                      <InfoTooltip
                        title="Stock-Check 系統與大盤狀態"
                        meaning={`前端版本：build ${buildVer}（${buildTime}）｜盤後資料：${dataTime}。`}
                        guide={regimeDesc}
                        align="left"
                      />
                      <span
                        className={`pointer-events-none -ml-0.5 h-1.5 w-1.5 rounded-full ${statusDotCls}`}
                        aria-hidden="true"
                      />
                    </span>
                  );
                })()}
                <span className="th-text-muted hidden text-xs sm:inline">/ {currentTabLabel}</span>
              </div>
            </div>

            {/* 右側操作：極速查股按鈕 ＋ 多方 / 空方全域模式切換 */}
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setQuickSearchOpen(true)}
                title="全站極速查股（快捷鍵 /）"
                aria-label="全站極速查股"
                className="th-surface th-text-sub flex h-8 w-8 items-center justify-center rounded-xl border transition hover:opacity-85 sm:h-auto sm:w-auto sm:gap-1.5 sm:px-2.5 sm:py-1.5"
              >
                <Search className="h-3.5 w-3.5" />
                <span className="hidden text-[0.75rem] font-medium sm:inline">查股</span>
                <kbd className="th-subtle th-text-muted hidden rounded border px-1 font-mono text-[0.625rem] md:inline">
                  /
                </kbd>
              </button>
              <div
                className="th-surface inline-flex shrink-0 items-center rounded-xl border p-0.5 text-[0.75rem]"
                title="切換全域多方／空方操作模式"
              >
                <button
                  type="button"
                  onClick={() => handleSwitchBias('long')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold whitespace-nowrap transition ${
                    !isShortMode
                      ? userData.colorConvention === 'tw'
                        ? 'bg-rose-500/20 text-rose-400'
                        : 'bg-emerald-500/20 text-emerald-400'
                      : 'th-text-muted hover:opacity-85'
                  }`}
                >
                  <TrendingUp className="hidden h-3.5 w-3.5 sm:inline" />
                  <span>做多</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchBias('short')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold whitespace-nowrap transition ${
                    isShortMode
                      ? userData.colorConvention === 'tw'
                        ? 'bg-emerald-500/20 text-emerald-400'
                        : 'bg-rose-500/20 text-rose-400'
                      : 'th-text-muted hover:opacity-85'
                  }`}
                >
                  <TrendingDown className="hidden h-3.5 w-3.5 sm:inline" />
                  <span>做空</span>
                </button>
              </div>
            </div>
          </div>
        </header>

      {/* 主內容區 */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-3 py-4 sm:px-4 sm:py-5">
        {loadError && (
          <div className="mb-4 rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-400">
            {loadError}
          </div>
        )}

        {/* === 頁籤 1：每日精選 === */}
        {tab === 'picks' && (
          <section className="space-y-5">
            {/* 關鍵指數 ＋ 美股前 10 大風向龍頭 ＋ 台股族群輪動看板 */}
            <MacroIndicesPanel
              indices={indices}
              usLeaders={usLeaders}
              allStocks={screener}
              marketBias={userData.marketBias}
              macroPanelTab={macroPanelTab}
              indicesExpanded={indicesExpanded}
              colorConvention={userData.colorConvention}
              watchlist={userData.watchlist}
              onChangePanelTab={(next) => {
                setMacroPanelTab(next);
                setIndicesExpanded(true);
              }}
              onToggleExpanded={() => setIndicesExpanded((v) => !v)}
              onSelectIndex={setSelectedIndex}
              onSelectStock={(us) => openStockModal(us, usLeaders)}
              onSelectSector={(sector) => {
                setFilters({ ...INITIAL_FILTERS, market: 'TW', search: sector });
                setTab('screener');
              }}
              onToggleWatch={toggleWatch}
              formatPctClass={formatPctClass}
            />

            {/* 台股每日精選標題列 */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                {isShortMode ? (
                  <TrendingDown className={`h-4 w-4 ${sem.negText}`} />
                ) : (
                  <Flame className="h-4 w-4 text-[var(--accent)]" />
                )}
                <h2 className="th-text text-sm font-bold">
                  {isShortMode
                    ? `台股空方精選 (${activeTwPicks.length})`
                    : `台股每日精選 (${activeTwPicks.length})`}
                </h2>
                {isShortMode ? (
                  <span className={`rounded-md border px-2 py-0.5 text-[0.75rem] font-medium ${sem.negBadge}`}>
                    空方契合度排序（100 − 原分・含反向避險）
                  </span>
                ) : (
                  meta && (
                    <span className="th-text-muted hidden text-xs sm:inline">
                      全市場掃描：{meta.counts.TW} 檔台股
                    </span>
                  )
                )}
              </div>
              {renderViewToggle()}
            </div>

            {userData.viewMode === 'table' ? (
              renderStockTable(activeTwPicks)
            ) : (
              <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
                {activeTwPicks.map((s) => renderStockCard(s, { contextList: activeTwPicks }))}
              </div>
            )}

            {!loading && activeTwPicks.length === 0 && (
              <div className="th-surface th-text-muted rounded-2xl border p-8 text-center text-sm">
                {isShortMode ? '目前無符合空方精選條件的標的。' : '尚無台股每日精選資料。'}
              </div>
            )}
          </section>
        )}

          {/* === 頁籤 2：台股全市場動態篩選器 === */}
          {tab === 'screener' && (
            <section className="space-y-4">
              <div className="th-surface space-y-3 rounded-2xl border p-4 shadow-sm">
                {/* 一鍵策略快選膠囊（手機快速出名單） */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="th-text-muted text-[0.75rem] font-medium">一鍵快選：</span>
                  {[
                    {
                      label: '三屏共振回踩',
                      apply: () =>
                        setFilters({
                          ...INITIAL_FILTERS,
                          maAlignment: 'bullish',
                          onlyMtfResonance: true,
                        }),
                    },
                    {
                      label: '籌碼吸籌鎖定',
                      apply: () =>
                        setFilters({
                          ...INITIAL_FILTERS,
                          maxConc90: '10',
                          onlyVwmaBreakout: true,
                        }),
                    },
                    {
                      label: '法人買超高息',
                      apply: () =>
                        setFilters({
                          ...INITIAL_FILTERS,
                          onlyInstBuy: true,
                          minYield: '4',
                        }),
                    },
                    {
                      label: '空方破線賣超',
                      apply: () =>
                        setFilters({
                          ...INITIAL_FILTERS,
                          maAlignment: 'bearish',
                          onlyInstSell: true,
                        }),
                    },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={preset.apply}
                      className="th-accent-soft rounded-full border px-2.5 py-1 text-[0.75rem] font-semibold transition hover:opacity-85"
                    >
                      {preset.label}
                    </button>
                  ))}
                  {userData.savedScreenerPresets.map((p) => (
                    <div
                      key={p.id}
                      className="th-surface th-text-sub inline-flex items-center rounded-full border text-[0.75rem]"
                    >
                      <button
                        type="button"
                        onClick={() => setFilters({ ...INITIAL_FILTERS, ...p.filters })}
                        className="px-2.5 py-1 font-medium hover:text-[var(--accent)]"
                        title={`套用自訂策略「${p.name}」`}
                      >
                        ★ {p.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteScreenerPreset(p.id)}
                        className="pr-2 opacity-60 hover:text-rose-400 hover:opacity-100"
                        title={`刪除自訂策略「${p.name}」`}
                        aria-label={`刪除 ${p.name}`}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  {savingPreset ? (
                    <div className="inline-flex items-center gap-1">
                      <input
                        value={newPresetName}
                        onChange={(e) => setNewPresetName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveScreenerPreset();
                          if (e.key === 'Escape') setSavingPreset(false);
                        }}
                        placeholder="策略名稱..."
                        autoFocus
                        className="th-input th-text w-28 rounded-full border px-2.5 py-1 text-xs focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleSaveScreenerPreset}
                        className="th-accent-btn rounded-full px-2.5 py-1 text-xs font-semibold"
                      >
                        儲存
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSavingPreset(false);
                          setNewPresetName('');
                        }}
                        className="th-subtle th-text-muted rounded-full border px-2 py-1 text-xs"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSavingPreset(true)}
                      className="th-subtle th-text-muted rounded-full border border-dashed px-2.5 py-1 text-[0.75rem] font-medium hover:opacity-90"
                      title="將目前條件存成自訂策略按鈕（支援跨裝置同步碼）"
                    >
                      + 存為自訂策略
                    </button>
                  )}
                </div>

                <div className="grid gap-2.5 sm:grid-cols-4">
                  <div className="relative sm:col-span-3">
                    <Search className="th-text-muted pointer-events-none absolute top-2.5 left-3 h-4 w-4" />
                    <input
                      type="text"
                      value={filters.search}
                      onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
                      placeholder="搜尋台股代號或名稱（例：2330、台積電、2454）"
                      className="th-input w-full rounded-xl border py-2 pr-3 pl-9 text-xs placeholder:opacity-60"
                    />
                  </div>

                  <select
                    value={filters.sortBy}
                    onChange={(e) =>
                      setFilters((f) => ({
                        ...f,
                        sortBy: e.target.value as ScreenerFilters['sortBy'],
                      }))
                    }
                    className="th-input rounded-xl border px-3 py-2 text-xs"
                  >
                    <option value="ai_score">排序：AI / 綜合評分</option>
                    <option value="quant_score">排序：量化初篩分數</option>
                    <option value="pct_1d">排序：單日漲跌幅</option>
                    <option value="pct_20d">排序：近 20 日漲幅</option>
                    <option value="vol_ratio">排序：量能倍數</option>
                    <option value="rsi14">排序：RSI(14)</option>
                    <option value="dividend_yield">排序：現金殖利率</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
                  <select
                    value={filters.maAlignment}
                    onChange={(e) =>
                      setFilters((f) => ({
                        ...f,
                        maAlignment: e.target.value as ScreenerFilters['maAlignment'],
                      }))
                    }
                    className="th-input rounded-xl border px-2.5 py-1.5 text-xs"
                  >
                    <option value="ALL">均線排列：全部</option>
                    <option value="bullish">多頭排列</option>
                    <option value="neutral">盤整整理</option>
                    <option value="bearish">空頭排列</option>
                  </select>

                  <select
                    value={filters.strategy}
                    onChange={(e) => setFilters((f) => ({ ...f, strategy: e.target.value }))}
                    className="th-input rounded-xl border px-2.5 py-1.5 text-xs"
                  >
                    <option value="ALL">預設策略：全部</option>
                    {(meta?.strategies || []).map((st) => (
                      <option key={st.id} value={st.name}>
                        {st.name}
                      </option>
                    ))}
                  </select>

                  <input
                    type="number"
                    value={filters.minRsi}
                    onChange={(e) => setFilters((f) => ({ ...f, minRsi: e.target.value }))}
                    placeholder="RSI 下限"
                    className="th-input rounded-xl border px-2.5 py-1.5 font-mono text-xs placeholder:opacity-60"
                  />
                  <input
                    type="number"
                    value={filters.maxRsi}
                    onChange={(e) => setFilters((f) => ({ ...f, maxRsi: e.target.value }))}
                    placeholder="RSI 上限"
                    className="th-input rounded-xl border px-2.5 py-1.5 font-mono text-xs placeholder:opacity-60"
                  />
                  <input
                    type="number"
                    step="0.1"
                    value={filters.minVolRatio}
                    onChange={(e) => setFilters((f) => ({ ...f, minVolRatio: e.target.value }))}
                    placeholder="最小量比"
                    className="th-input rounded-xl border px-2.5 py-1.5 font-mono text-xs placeholder:opacity-60"
                  />
                  <input
                    type="number"
                    value={filters.maxPe}
                    onChange={(e) => setFilters((f) => ({ ...f, maxPe: e.target.value }))}
                    placeholder="PE 上限"
                    className="th-input rounded-xl border px-2.5 py-1.5 font-mono text-xs placeholder:opacity-60"
                  />
                  <input
                    type="number"
                    step="0.5"
                    value={filters.minYield}
                    onChange={(e) => setFilters((f) => ({ ...f, minYield: e.target.value }))}
                    placeholder="殖利率% ≥"
                    className="th-input rounded-xl border px-2.5 py-1.5 font-mono text-xs placeholder:opacity-60"
                  />
                  <input
                    type="number"
                    step="1"
                    value={filters.maxConc90}
                    onChange={(e) => setFilters((f) => ({ ...f, maxConc90: e.target.value }))}
                    placeholder="集中度% ≤10"
                    className="th-input rounded-xl border px-2.5 py-1.5 font-mono text-xs placeholder:opacity-60"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {(isShortMode
                    ? [
                        { key: 'onlyInstSell' as const, label: '台股三大法人賣超' },
                        { key: 'onlyDistribution' as const, label: '高位籌碼派發' },
                        { key: 'onlyMtfResonance' as const, label: '多週期三屏共振' },
                        { key: 'onlyInstBuy' as const, label: '台股三大法人買超' },
                      ]
                    : [
                        { key: 'onlyMtfResonance' as const, label: '多週期三屏共振' },
                        { key: 'onlyBreakout20d' as const, label: '突破 20 日新高' },
                        { key: 'onlyVwmaBreakout' as const, label: 'VWMA 粘合突破' },
                        { key: 'onlyMacdCross' as const, label: 'MACD 黃金交叉' },
                        { key: 'onlyKdCross' as const, label: 'KD 黃金交叉' },
                        { key: 'onlyInstBuy' as const, label: '台股三大法人買超' },
                        { key: 'onlyInstSell' as const, label: '台股三大法人賣超' },
                        { key: 'onlyDistribution' as const, label: '高位籌碼派發' },
                      ]
                  ).map((toggle) => (
                    <button
                      key={toggle.key}
                      type="button"
                      onClick={() => setFilters((f) => ({ ...f, [toggle.key]: !f[toggle.key] }))}
                      className={`rounded-full border px-3 py-1 font-medium transition ${
                        filters[toggle.key] ? 'th-accent-soft' : 'th-subtle th-text-sub'
                      }`}
                    >
                      {toggle.label}
                    </button>
                  ))}

                  <button
                    type="button"
                    onClick={() => setFilters(INITIAL_FILTERS)}
                    className="th-text-muted ml-auto text-xs underline hover:opacity-80"
                  >
                    重設條件
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="th-text-sub">
                  符合條件：<strong className="th-text font-mono">{filteredScreener.length}</strong> 檔（顯示前 60 筆）
                </span>
                {renderViewToggle()}
              </div>

              {userData.viewMode === 'table' ? (
                renderStockTable(filteredScreener.slice(0, 60))
              ) : (
                <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
                  {filteredScreener.slice(0, 60).map((s) =>
                    renderStockCard(s, { contextList: filteredScreener.slice(0, 60) })
                  )}
                </div>
              )}
            </section>
          )}

          {/* === 頁籤 3：自選股 === */}
          {tab === 'watchlist' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2">
                  <h2 className="th-text text-sm font-bold">
                    我的自選股 ({watchedStocks.length})
                  </h2>
                  {watchedStocks.length > 1 && (
                    <span className="th-text-muted hidden text-[0.75rem] sm:inline">
                      可拖拉或點箭頭調整順序
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={watchlistSortBy}
                    onChange={(e) =>
                      setWatchlistSortBy(
                        e.target.value as typeof watchlistSortBy
                      )
                    }
                    className="th-input rounded-xl border px-2.5 py-1.5 text-xs"
                  >
                    <option value="custom">排序：自訂拖拉順序</option>
                    <option value="ai_score">排序：AI / 綜合評分</option>
                    <option value="pct_1d">排序：單日漲跌幅</option>
                    <option value="pct_20d">排序：近 20 日漲幅</option>
                    <option value="rsi14">排序：RSI(14)</option>
                    <option value="vol_ratio">排序：量比</option>
                    <option value="symbol">排序：股票代號</option>
                  </select>
                  {watchlistSortBy !== 'custom' && (
                    <button
                      type="button"
                      onClick={() =>
                        setWatchlistSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))
                      }
                      className="th-surface th-text-sub inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition hover:opacity-85"
                      title="切換遞增/遞減"
                    >
                      <ArrowUpDown className="h-3.5 w-3.5" />
                      {watchlistSortDir === 'desc' ? '高→低' : '低→高'}
                    </button>
                  )}
                  {watchedStocks.length > 0 && (
                    <button
                      type="button"
                      onClick={handleCopyWatchlistReport}
                      className="th-surface th-text-sub inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition hover:opacity-85"
                      title="一鍵複製今日自選盤後戰報（可貼至 LINE 記事本或 Notion）"
                    >
                      {reportCopied ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                          <span className="text-emerald-400">已複製</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>複製戰報</span>
                        </>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setTab('screener')}
                    className="px-1 text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    + 從全市場加入
                  </button>
                  {renderViewToggle()}
                </div>
              </div>

              {/* 自選股標籤式分類群組膠囊列 */}
              {watchedStocks.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setActiveGroupId('ALL')}
                    className={`rounded-full border px-2.5 py-1 font-medium transition ${
                      activeGroupId === 'ALL' ? 'th-accent-btn border-transparent' : 'th-surface th-text-sub hover:opacity-85'
                    }`}
                  >
                    全部 ({watchedStocks.length})
                  </button>
                  {userData.watchlistGroups.map((g) => {
                    const count = watchedStocks.filter((s) => g.keys.includes(stockKey(s))).length;
                    const active = activeGroupId === g.id;
                    return (
                      <div
                        key={g.id}
                        className={`inline-flex items-center rounded-full border transition ${
                          active ? 'th-accent-btn border-transparent' : 'th-surface th-text-sub hover:opacity-85'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveGroupId(g.id)}
                          className="px-2.5 py-1 font-medium"
                        >
                          {g.name} ({count})
                        </button>
                        {userData.watchlistGroups.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteWatchlistGroup(g.id)}
                            className="pr-2 text-[0.75rem] opacity-65 hover:opacity-100"
                            title={`刪除「${g.name}」群組`}
                            aria-label={`刪除 ${g.name}`}
                          >
                            ×
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {addingGroup ? (
                    <div className="inline-flex items-center gap-1">
                      <input
                        value={newGroupName}
                        onChange={(e) => setNewGroupName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleCreateWatchlistGroup();
                          if (e.key === 'Escape') setAddingGroup(false);
                        }}
                        placeholder="群組名稱..."
                        autoFocus
                        className="th-input th-text w-28 rounded-full border px-2.5 py-1 text-xs focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleCreateWatchlistGroup}
                        className="th-accent-btn rounded-full px-2.5 py-1 text-xs font-semibold"
                      >
                        建立
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAddingGroup(false);
                          setNewGroupName('');
                        }}
                        className="th-subtle th-text-muted rounded-full border px-2 py-1 text-xs"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAddingGroup(true)}
                      className="th-subtle th-text-muted rounded-full border border-dashed px-2.5 py-1 font-medium hover:opacity-90"
                    >
                      + 新增群組
                    </button>
                  )}
                </div>
              )}

              {/* 我的持股總損益與產業集中度彙總條（有填寫持股紀錄時自動出現） */}
              {portfolioSummary && (
                <div className="th-surface space-y-2 rounded-2xl border px-4 py-3 text-xs shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span className="th-text font-bold">
                        我的持股總覽（{portfolioSummary.holdingCount} 檔）
                      </span>
                      <span className="th-text-sub font-mono">
                        成本 {portfolioSummary.totalCost.toLocaleString()}
                      </span>
                      <span className="th-text-sub font-mono">
                        市值 {portfolioSummary.totalValue.toLocaleString()}
                      </span>
                    </div>
                    <div
                      className={`font-mono text-sm font-bold ${
                        portfolioSummary.totalPnl >= 0 ? sem.posText : sem.negText
                      }`}
                    >
                      未實現 {portfolioSummary.totalPnl >= 0 ? '+' : ''}
                      {portfolioSummary.totalPnl.toLocaleString()} (
                      {portfolioSummary.totalPnlPct >= 0 ? '+' : ''}
                      {portfolioSummary.totalPnlPct}%)
                    </div>
                  </div>
                  {portfolioSummary.sectorAllocation.length > 0 && (
                    <div className="th-border flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-[0.75rem]">
                      <div className="th-text-muted flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono">
                        <span className="font-sans">產業分布：</span>
                        {portfolioSummary.sectorAllocation.slice(0, 4).map((sec) => (
                          <span key={sec.sector}>
                            {sec.sector} {sec.pct}%
                          </span>
                        ))}
                      </div>
                      {portfolioSummary.concentratedSector && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 text-[0.6875rem] font-medium text-amber-400">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          {portfolioSummary.concentratedSector.sector} 占{' '}
                          {portfolioSummary.concentratedSector.pct}%，留意族群集中風險
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* 自選股總體體檢摘要條（點擊任一格一鍵過濾對應自選股） */}
              {watchedStocks.length > 0 && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6 sm:gap-2.5">
                  {[
                    {
                      id: 'BULL' as const,
                      label: '明日偏多',
                      count: watchlistHealth.bull,
                      valCls: sem.posText,
                      activeBorder: sem.posBorder,
                    },
                    {
                      id: 'FLAT' as const,
                      label: '區間震盪',
                      count: watchlistHealth.flat,
                      valCls: sem.warnText,
                      activeBorder: sem.warnBorder,
                    },
                    {
                      id: 'BEAR' as const,
                      label: '偏空警戒',
                      count: watchlistHealth.bear,
                      valCls: sem.negText,
                      activeBorder: sem.negBorder,
                    },
                    {
                      id: 'WARN' as const,
                      label: '結構警示',
                      count: watchlistHealth.warn,
                      valCls: watchlistHealth.warn > 0 ? sem.negText : 'th-text-muted',
                      activeBorder: sem.negBorder,
                    },
                    {
                      id: 'ALERT' as const,
                      label: '觸價提醒',
                      count: watchlistHealth.alert,
                      valCls: watchlistHealth.alert > 0 ? sem.warnText : 'th-text-muted',
                      activeBorder: sem.warnBorder,
                    },
                    {
                      id: 'HOLDING' as const,
                      label: '我的持股',
                      count: watchlistHealth.holding,
                      valCls: watchlistHealth.holding > 0 ? 'text-[var(--accent)]' : 'th-text-muted',
                      activeBorder: 'border-[var(--accent)]',
                    },
                  ].map((box) => {
                    const active = watchlistHealthFilter === box.id;
                    return (
                      <button
                        key={box.id}
                        type="button"
                        onClick={() =>
                          setWatchlistHealthFilter((cur) => (cur === box.id ? 'ALL' : box.id))
                        }
                        className={`th-surface flex items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
                          active ? `ring-2 ring-[var(--accent)] ${box.activeBorder}` : 'hover:opacity-90'
                        }`}
                      >
                        <span className="th-text-muted truncate text-[0.75rem] font-medium">
                          {box.label}
                        </span>
                        <span className={`ml-2 shrink-0 font-mono text-base font-bold ${box.valCls}`}>
                          {box.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {displayedWatchedStocks.length > 0 ? (
                userData.viewMode === 'table' ? (
                  renderStockTable(displayedWatchedStocks, { sortable: true })
                ) : (
                  <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
                    {displayedWatchedStocks.map((s, idx) =>
                      renderStockCard(s, {
                        sortable: true,
                        index: idx,
                        total: displayedWatchedStocks.length,
                        contextList: displayedWatchedStocks,
                      })
                    )}
                  </div>
                )
              ) : (
                <div className="th-surface th-text-muted rounded-2xl border p-8 text-center text-sm">
                  {watchlistHealthFilter !== 'ALL'
                    ? '此體檢分類目前無符合的自選股，點擊上方摘要格即可顯示全部。'
                    : '目前還沒有自選股，點擊任一股票上的星星即可加入！'}
                </div>
              )}
            </section>
          )}

          {/* === 頁籤 4：分析師績效與動態權重 === */}
          {tab === 'performance' && (
            <Suspense
              fallback={
                <div className="th-surface th-text-muted flex h-48 items-center justify-center rounded-2xl border text-sm">
                  <Loader2 className="mr-2 h-5 w-5 animate-spin text-[var(--accent)]" />
                  載入分析師績效模組中...
                </div>
              }
            >
              <AnalystPerformancePage
                watchedStocks={watchedStocks}
                skills={skills}
                twBenchmark={benchmarks.TW || []}
                userData={userData}
                onChangeHorizon={(h: EvalHorizon) =>
                  setUserData((prev) => ({ ...prev, evalHorizon: h }))
                }
                onApplyDynamicWeights={(weights, mode) =>
                  setUserData((prev) => ({
                    ...prev,
                    weightMode: mode,
                    dynamicWeights: weights,
                    customWeights: mode === 'custom' ? weights : prev.customWeights,
                  }))
                }
                onSyncDynamicWeights={(weights) =>
                  setUserData((prev) => ({ ...prev, dynamicWeights: weights }))
                }
                onDeleteJournalEntry={(id) =>
                  setUserData((prev) => ({
                    ...prev,
                    tradeJournal: prev.tradeJournal.filter((e) => e.id !== id),
                  }))
                }
              />
            </Suspense>
          )}

          {/* === 頁籤 5：設定、主題與 Skills === */}
          {tab === 'settings' && (
            <Suspense
              fallback={
                <div className="th-surface th-text-muted flex h-48 items-center justify-center rounded-2xl border text-sm">
                  <Loader2 className="mr-2 h-5 w-5 animate-spin text-[var(--accent)]" />
                  載入設定頁面中...
                </div>
              }
            >
              <SettingsPage
                userData={userData}
                skills={skills}
                skillCatalog={skillCatalog}
                effectiveWeights={effectiveWeights}
                meta={meta}
                loadingData={loading}
                onUpdateUserData={setUserData}
                onSelectTheme={setTheme}
                onGoPerformance={() => setTab('performance')}
                onCheckRefresh={() => fetchAllData(true)}
              />
            </Suspense>
          )}
        </main>
      </div>

      {/* 手機 / 平板底部導覽列 */}
      <nav className="th-sidebar th-border fixed right-0 bottom-0 left-0 z-30 grid grid-cols-5 border-t backdrop-blur-md lg:hidden">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          const shortLabel =
            item.id === 'picks'
              ? '精選'
              : item.id === 'screener'
                ? '篩選'
                : item.id === 'watchlist'
                  ? '自選'
                  : item.id === 'performance'
                    ? '績效'
                    : '設定';
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex flex-col items-center justify-center px-0.5 py-2 text-[0.6875rem] leading-tight font-medium whitespace-nowrap ${
                active ? 'text-[var(--accent)]' : 'th-text-muted'
              }`}
            >
              <Icon className="mb-0.5 h-4 w-4 sm:h-5 sm:w-5" />
              <span>{shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* 多股 PK 比較浮動膠囊列（已選 ≥1 檔時顯示） */}
      {comparedStocks.length > 0 && (
        <div className="fixed right-3 bottom-20 left-3 z-40 mx-auto flex max-w-xl items-center justify-between gap-2 rounded-2xl border border-[var(--accent)]/50 bg-slate-950/95 px-3 py-2 shadow-2xl backdrop-blur-md lg:bottom-5">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
            <Scale className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
            {comparedStocks.map((cs) => (
              <span
                key={stockKey(cs)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[0.75rem] text-slate-200"
              >
                {cs.symbol}
                <button
                  type="button"
                  onClick={() => toggleCompareStock(cs)}
                  className="text-slate-400 hover:text-rose-400"
                  aria-label={`移除 ${cs.symbol}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCompareKeys([])}
              className="rounded-lg px-2 py-1 text-xs text-slate-400 hover:text-slate-200"
            >
              清除
            </button>
            <button
              type="button"
              disabled={comparedStocks.length < 2}
              onClick={() => setCompareModalOpen(true)}
              className="th-accent-btn rounded-lg px-3 py-1 text-xs font-bold transition disabled:opacity-40"
            >
              開始 PK ({comparedStocks.length}/4)
            </button>
          </div>
        </div>
      )}

      {/* 多股並排 PK 比較視窗（懶載入） */}
      {compareModalOpen && comparedStocks.length >= 2 && (
        <Suspense fallback={null}>
          <StockCompareModal
            stocks={comparedStocks}
            watchlist={userData.watchlist}
            colorConvention={userData.colorConvention}
            getDisplayScore={getDisplayScore}
            formatPctClass={formatPctClass}
            onRemoveStock={(k) => {
              setCompareKeys((prev) => {
                const next = prev.filter((x) => x !== k);
                if (next.length < 2) setCompareModalOpen(false);
                return next;
              });
            }}
            onOpenStock={(s) => openStockModal(s, comparedStocks)}
            onToggleWatch={toggleWatch}
            onClose={() => setCompareModalOpen(false)}
          />
        </Suspense>
      )}

      {/* 全站極速查股彈窗（快捷鍵 /，懶載入） */}
      {quickSearchOpen && (
        <Suspense fallback={null}>
          <QuickSearchModal
            stocks={screener}
            watchlist={userData.watchlist}
            getDisplayScore={getDisplayScore}
            formatPctClass={formatPctClass}
            onSelectStock={(s, list) => openStockModal(s, list)}
            onToggleWatch={toggleWatch}
            onClose={() => setQuickSearchOpen(false)}
          />
        </Suspense>
      )}

      {/* 指數 3 年走勢詳情 Modal（懶載入） */}
      {selectedIndex && (
        <Suspense fallback={null}>
          <IndexDetailModal
            index={selectedIndex}
            userData={userData}
            updatedAt={meta?.updated_at.slice(0, 19)}
            onClose={() => setSelectedIndex(null)}
          />
        </Suspense>
      )}

      {/* 個股詳情 Modal（懶載入，支援上一檔／下一檔連看） */}
      {selectedStock && (
        <Suspense fallback={null}>
          <StockDetailModal
            key={`${selectedStock.market}_${selectedStock.symbol}`}
            stock={selectedStock}
            skills={skills}
            benchmark={benchmarks[selectedStock.market] || []}
            marketRegime={marketRegime}
            userData={userData}
            updatedAt={meta?.updated_at.slice(0, 19)}
            isWatched={userData.watchlist.includes(stockKey(selectedStock))}
            positionLabel={
              selectedModalNav ? `${selectedModalNav.idx + 1}/${selectedModalNav.total}` : undefined
            }
            onNavigatePrev={
              selectedModalNav?.prev ? () => setSelectedStock(selectedModalNav.prev) : undefined
            }
            onNavigateNext={
              selectedModalNav?.next ? () => setSelectedStock(selectedModalNav.next) : undefined
            }
            onToggleWatch={() => toggleWatch(selectedStock)}
            onUpdateNote={(k, note) =>
              setUserData((prev) => ({
                ...prev,
                stockNotes: { ...prev.stockNotes, [k]: note },
              }))
            }
            onUpdateTradePlan={(k, nextPlan: TradePlan) =>
              setUserData((prev) => ({
                ...prev,
                tradePlans: { ...prev.tradePlans, [k]: nextPlan },
              }))
            }
            onUpdatePosition={(k, nextPos: PositionRecord | null) =>
              setUserData((prev) => {
                const nextPositions = { ...prev.positions };
                if (nextPos === null) {
                  delete nextPositions[k];
                } else {
                  nextPositions[k] = nextPos;
                }
                return { ...prev, positions: nextPositions };
              })
            }
            onClosePosition={(entry: TradeJournalEntry) =>
              setUserData((prev) => ({
                ...prev,
                tradeJournal: [...prev.tradeJournal, entry].slice(-300),
              }))
            }
            onToggleWatchlistGroup={toggleWatchlistGroupMember}
            isCompared={compareKeys.includes(stockKey(selectedStock))}
            onToggleCompare={() => toggleCompareStock(selectedStock)}
            onClose={() => setSelectedStock(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
