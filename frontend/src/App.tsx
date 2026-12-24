import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Filter,
  Flame,
  GripVertical,
  KeyRound,
  LayoutGrid,
  Palette,
  PanelLeft,
  RefreshCw,
  Search,
  Settings,
  Sliders,
  Star,
  TableProperties,
  TrendingDown,
  TrendingUp,
  Upload,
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
  ScreenerFilters,
  SkillManifestItem,
  StockSnapshot,
  ThemeId,
  TradePlan,
  WeightMode,
} from './types';
import {
  exportUserBackup,
  loadUserData,
  parseUserBackup,
  saveUserData,
} from './utils/storage';
import { THEME_LIST, applyFontScaleToDocument, applyThemeToDocument } from './utils/themes';
import { type MarketRegime, computeLocalSkillAnalysis } from './utils/localAnalysis';
import {
  DEFAULT_SKILLS_FALLBACK,
  applyWeightsToAnalysis,
  getEffectiveWeights,
} from './utils/analystEval';
import { StockDetailModal } from './components/StockDetailModal';
import { IndexDetailModal } from './components/IndexDetailModal';
import { AnalystPerformancePage } from './components/AnalystPerformancePage';
import { InfoTooltip } from './components/InfoTooltip';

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
  sortBy: 'ai_score',
};

/** 精緻圓形評分進度環 */
function ScoreRing({ score, signal }: { score: number; signal: string }) {
  const clamped = Math.max(0, Math.min(100, score));
  const r = 17;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped / 100);
  const stroke =
    signal === 'bullish' ? '#10b981' : signal === 'bearish' ? '#f43f5e' : '#f59e0b';

  return (
    <div className="relative flex h-11 w-11 shrink-0 items-center justify-center">
      <svg className="h-11 w-11 -rotate-90" viewBox="0 0 42 42">
        <circle
          cx="21"
          cy="21"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="3.2"
          className="opacity-15"
        />
        <circle
          cx="21"
          cy="21"
          r={r}
          fill="none"
          stroke={stroke}
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="th-text absolute font-mono text-xs font-bold">{clamped}</span>
    </div>
  );
}

/** 20 日迷你走勢折線（Sparkline，支援淡色面積陰影） */
function MiniSparkline({
  values,
  isUp,
  colorConvention,
  width = 44,
  height = 18,
  filled = false,
}: {
  values: number[];
  isUp: boolean;
  colorConvention: 'tw' | 'us';
  width?: number;
  height?: number;
  filled?: boolean;
}) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const padY = 2.5;
  const coords = values.map((v, i) => {
    const x = (i / (values.length - 1)) * width;
    const y = height - ((v - min) / span) * (height - padY * 2) - padY;
    return [Number(x.toFixed(1)), Number(y.toFixed(1))] as const;
  });
  const points = coords.map(([x, y]) => `${x},${y}`).join(' ');
  const areaPoints = `0,${height} ${points} ${width},${height}`;
  const stroke =
    colorConvention === 'tw'
      ? isUp
        ? 'var(--up-tw)'
        : 'var(--down-tw)'
      : isUp
        ? 'var(--down-tw)'
        : 'var(--up-tw)';

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0 overflow-visible"
    >
      {filled && <polygon points={areaPoints} fill={stroke} fillOpacity="0.14" />}
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

export default function App() {
  const [tab, setTab] = useState<TabKey>('picks');
  const [macroPanelTab, setMacroPanelTab] = useState<'indices' | 'us_leaders'>('indices');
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
  const [userData, setUserData] = useState<LocalUserData>(() => loadUserData());
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [indicesExpanded, setIndicesExpanded] = useState(true);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [watchlistSortBy, setWatchlistSortBy] = useState<
    'custom' | 'ai_score' | 'pct_1d' | 'pct_20d' | 'rsi14' | 'vol_ratio' | 'symbol'
  >('custom');
  const [watchlistSortDir, setWatchlistSortDir] = useState<'desc' | 'asc'>('desc');
  const [draggedKey, setDraggedKey] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 同步儲存使用者設定與套用 HTML 主題、字體縮放屬性
  useEffect(() => {
    saveUserData(userData);
    applyThemeToDocument(userData.theme);
    applyFontScaleToDocument(userData.fontScale);
  }, [userData]);

  const fetchAllData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [metaRes, picksRes, screenerRes, skillsRes, benchRes, idxRes] = await Promise.all([
        fetch('./data/meta.json'),
        fetch('./data/daily_picks.json'),
        fetch('./data/screener.json'),
        fetch('./data/skills_manifest.json'),
        fetch('./data/benchmarks.json'),
        fetch('./data/indices.json'),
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
    setThemeMenuOpen(false);
  };

  const isShortMode = userData.marketBias === 'short';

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
      if (q && !s.symbol.toUpperCase().includes(q) && !s.name.toUpperCase().includes(q)) {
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

  const displayedWatchedStocks = useMemo(() => {
    if (watchlistSortBy === 'custom') return watchedStocks;
    const factor = watchlistSortDir === 'asc' ? 1 : -1;
    return [...watchedStocks].sort((a, b) => {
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
  }, [watchedStocks, watchlistSortBy, watchlistSortDir]);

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

  const handleImportFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const next = parseUserBackup(String(reader.result || ''), userData);
        setUserData(next);
        setBackupMessage(`已成功匯入 ${next.watchlist.length} 檔自選股與筆記設定！`);
      } catch {
        setBackupMessage('匯入失敗：JSON 格式不正確。');
      }
    };
    reader.readAsText(file);
  };

  /** 精緻卡片視圖（強制單行標籤 ＋ 底部嚴格置底，每張卡片高度 100% 一致） */
  const renderStockCard = (
    s: StockSnapshot,
    options?: { sortable?: boolean; index?: number; total?: number }
  ) => {
    const key = stockKey(s);
    const watched = userData.watchlist.includes(key);
    const score = getDisplayScore(s);
    const signal = getDisplaySignal(s);
    const pct = s.pct_1d ?? 0;
    const sortable = Boolean(options?.sortable);
    const isDragging = sortable && draggedKey === key;
    const isDragOver = sortable && dragOverKey === key && draggedKey !== key;

    return (
      <div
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
        onClick={() => setSelectedStock(s)}
        className={`th-surface th-surface-hover group flex h-full min-w-0 cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border p-3.5 shadow-sm transition-all duration-150 sm:p-4 ${
          isDragging ? 'scale-[0.98] opacity-50' : ''
        } ${isDragOver ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-transparent' : ''}`}
      >
        <div className="flex min-w-0 items-start justify-between gap-2">
          <div className="min-w-0 flex-1 overflow-hidden">
            <div className="flex items-center gap-1.5">
              {sortable && (
                <span
                  className="th-text-muted -ml-1 cursor-grab p-0.5 active:cursor-grabbing"
                  title="拖拉排序"
                  onClick={(e) => e.stopPropagation()}
                >
                  <GripVertical className="h-3.5 w-3.5" />
                </span>
              )}
              <span className="th-accent-soft shrink-0 rounded border px-1.5 py-0.5 text-[0.6875rem] font-bold">
                {s.market}
              </span>
              <span className="th-text shrink-0 font-mono text-sm font-bold tracking-tight">
                {s.symbol}
              </span>
              <span className="th-text-sub truncate text-sm font-medium">{s.name}</span>
            </div>

            {/* 第一行：策略標籤 */}
            <div className="mt-2.5 flex h-6 items-center gap-1.5 overflow-hidden whitespace-nowrap">
              {(s.ai_analysis?.tags || s.matched_strategies).slice(0, 2).map((tag) => (
                <span
                  key={tag}
                  className="th-subtle th-text-sub shrink-0 rounded-md border px-1.5 py-0.5 text-[0.6875rem] font-medium"
                >
                  {tag}
                </span>
              ))}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 text-right sm:gap-2">
            <div className="whitespace-nowrap">
              <div className={`font-mono text-sm font-bold sm:text-base ${formatPctClass(s.pct_1d)}`}>
                {s.close}
              </div>
              <div className={`font-mono text-[0.75rem] font-medium ${formatPctClass(s.pct_1d)}`}>
                {pct >= 0 ? `+${pct.toFixed(2)}%` : `${pct.toFixed(2)}%`}
              </div>
            </div>

            <ScoreRing score={score} signal={signal} />

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleWatch(s);
              }}
              className="th-text-muted p-1 transition hover:text-amber-500"
              aria-label="切換自選股"
            >
              <Star
                className="h-4 w-4"
                fill={watched ? '#f59e0b' : 'none'}
                color={watched ? '#f59e0b' : 'currentColor'}
              />
            </button>
          </div>
        </div>

        {/* 第二行：左側放籌碼法人 / 殖利率，右側放近 20 日迷你走勢線（填滿右下角留白） */}
        <div className="mt-2 flex h-7 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
            {s.market === 'TW' && s.inst_total != null && s.inst_total !== 0 && (
              <span
                className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[0.6875rem] font-medium ${
                  s.inst_total > 0
                    ? 'bg-rose-500/12 text-rose-500'
                    : 'bg-emerald-500/12 text-emerald-500'
                }`}
              >
                法人 {s.inst_total > 0 ? `+${s.inst_total}` : s.inst_total}張
              </span>
            )}
            {s.dividend_yield != null && s.dividend_yield >= 4 && (
              <span className="shrink-0 rounded-md bg-amber-500/12 px-1.5 py-0.5 font-mono text-[0.6875rem] font-medium text-amber-500">
                息 {s.dividend_yield.toFixed(1)}%
              </span>
            )}
          </div>

          {s.sparkline && s.sparkline.length >= 2 && (
            <MiniSparkline
              values={s.sparkline}
              isUp={(s.pct_20d ?? 0) >= 0}
              colorConvention={userData.colorConvention}
              width={86}
              height={24}
              filled
            />
          )}
        </div>

        <div className="mt-auto pt-3">
          <div className="th-border th-text-muted flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5 border-t pt-2.5 font-mono text-[0.75rem]">
            {s.foreign_streak >= 3 && (
              <span
                className={`whitespace-nowrap ${s.foreign_streak > 0 ? 'text-rose-500' : 'text-emerald-500'}`}
                title={`外資${s.foreign_streak > 0 ? '連買' : '連賣'} ${Math.abs(s.foreign_streak)} 天`}
              >
                外資{s.foreign_streak > 0 ? '連買' : '連賣'} {Math.abs(s.foreign_streak)}天
              </span>
            )}
            {s.turnover_rate != null && (
              <span className="whitespace-nowrap" title="當日換手率">
                換手 {s.turnover_rate.toFixed(2)}%
              </span>
            )}
            {s.chip_stage && s.chip_stage !== 'neutral' && (
              <span
                className={`whitespace-nowrap ${
                  s.chip_stage === 'accumulation'
                    ? 'text-sky-500'
                    : s.chip_stage === 'breakout'
                      ? 'text-emerald-500'
                      : 'text-rose-500'
                }`}
                title={
                  s.chip_stage === 'accumulation'
                    ? '低位吸籌蓄勢：換手衰減模型顯示主力仍在收集籌碼'
                    : s.chip_stage === 'breakout'
                      ? '真控盤突破觀察：籌碼高度鎖定且價格突破'
                      : '高位派發警戒：高檔換手放大，主力出貨機率高'
                }
              >
                {s.chip_stage === 'accumulation'
                  ? '吸籌'
                  : s.chip_stage === 'breakout'
                    ? '突破'
                    : '派發'}
              </span>
            )}
            <span className="whitespace-nowrap" title="RSI(14) 相對強弱指標">
              RSI {s.rsi14?.toFixed(1) ?? '-'}
            </span>
            <span className="whitespace-nowrap" title="量比：當日成交量 / 60 日均量">
              量比 {s.vol_ratio ? `${s.vol_ratio.toFixed(2)}x` : '-'}
            </span>
            <span className="whitespace-nowrap" title="近 20 個交易日漲跌">
              20日 {s.pct_20d != null ? `${s.pct_20d > 0 ? '+' : ''}${s.pct_20d.toFixed(1)}%` : '-'}
            </span>
            {sortable ? (
              <div
                className="flex items-center gap-1"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  disabled={options?.index === 0}
                  onClick={() => moveWatchlistItem(key, -1)}
                  className="th-subtle th-text-sub rounded p-1 transition hover:opacity-85 disabled:opacity-30"
                  title="向前移動"
                  aria-label="向前移動"
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  disabled={
                    options?.index !== undefined &&
                    options?.total !== undefined &&
                    options.index >= options.total - 1
                  }
                  onClick={() => moveWatchlistItem(key, 1)}
                  className="th-subtle th-text-sub rounded p-1 transition hover:opacity-85 disabled:opacity-30"
                  title="向後移動"
                  aria-label="向後移動"
                >
                  <ArrowDown className="h-3 w-3" />
                </button>
              </div>
            ) : s.ai_analysis ? (
              isShortMode ? (
                isInverseEtf(s) ? (
                  <span
                    className="font-semibold whitespace-nowrap text-[var(--accent)]"
                    title="反向避險 ETF 以買進上漲為主，參考下方支撐作防守"
                  >
                    避險防守 {s.ai_analysis.support_price}
                  </span>
                ) : (
                  <span
                    className="font-semibold whitespace-nowrap text-emerald-400"
                    title="空方防守停損位（優先取上方近端壓力：MA20 → 近20日高點 → 壓力價）"
                  >
                    空防 {getShortDefensePrice(s)}
                  </span>
                )
              ) : (
                <span className="font-semibold whitespace-nowrap text-[var(--accent)]">
                  防守 {s.ai_analysis.support_price}
                </span>
              )
            ) : (
              <span className="whitespace-nowrap">
                MA {s.ma_alignment === 'bullish' ? '多頭' : s.ma_alignment === 'bearish' ? '空頭' : '整理'}
              </span>
            )}
          </div>
        </div>
      </div>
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
                    onClick={() => setSelectedStock(s)}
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
        {/* 極簡頂部 Header */}
        <header className="th-sidebar th-border sticky top-0 z-30 border-b backdrop-blur-md">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-3 py-2 sm:gap-x-3 sm:px-4 sm:py-2.5">
            {/* 左側：品牌與當前頁面標題 */}
            <div className="flex min-w-0 items-center gap-2">
              <div className="th-accent-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-lg shadow-sm sm:h-8 sm:w-8 lg:hidden">
                <TrendingUp className="h-4 w-4" />
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                  <span className="th-text text-sm font-bold tracking-tight">Stock-Check</span>
                  <InfoTooltip
                    title="Stock-Check 版本資訊"
                    meaning={`前端版本：build ${typeof __APP_GIT_HASH__ !== 'undefined' ? __APP_GIT_HASH__ : 'dev'}（建置於 ${typeof __APP_BUILD_TIME__ !== 'undefined' ? __APP_BUILD_TIME__ : '-'}）。`}
                    guide={`盤後資料更新：${dataFreshness ? dataFreshness.displayTime : '讀取中'}。若與最新發布時間不符，請關閉 PWA 重開或下拉重新整理兩次。`}
                    align="left"
                  />
                  <span className="th-text-muted hidden text-xs sm:inline">/ {currentTabLabel}</span>
                </div>
                {dataFreshness && (
                  <span
                    title={dataFreshness.tooltip}
                    className={`hidden w-fit shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-0.5 font-mono text-[0.6875rem] sm:inline-flex ${dataFreshness.badgeCls}`}
                  >
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dataFreshness.dotCls}`} />
                    <span>更新 {dataFreshness.displayTime}</span>
                    {dataFreshness.statusTag && (
                      <span className="font-sans font-semibold">· {dataFreshness.statusTag}</span>
                    )}
                  </span>
                )}
              </div>
            </div>

          {/* 右側操作：大盤偏空柔和提示 ＋ 多空模式切換 ＋ 調色盤主題快選 ＋ 重新整理 */}
          <div className="relative flex shrink-0 items-center gap-1 sm:gap-1.5">
            {isMarketBearish && !isShortMode && (
              <button
                type="button"
                onClick={() => handleSwitchBias('short')}
                className="hidden items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/12 px-2.5 py-1.5 text-[0.75rem] font-semibold text-amber-400 transition hover:bg-amber-500/20 md:inline-flex"
                title={
                  marketRegime.twBelowMa20 && marketRegime.vixClose != null && marketRegime.vixClose > 25
                    ? '加權指數跌破月線且 VIX > 25，點擊一鍵切換至空方模式'
                    : marketRegime.twBelowMa20
                      ? '加權指數目前低於月線 (MA20)，點擊一鍵切換至空方模式'
                      : `VIX 恐慌指數偏高 (${marketRegime.vixClose?.toFixed(1)})，點擊一鍵切換至空方模式`
                }
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">大盤偏空</span>
              </button>
            )}

            {/* 多方 / 空方全域模式切換 */}
            <div
              className="th-surface inline-flex items-center rounded-xl border p-0.5 text-[0.75rem]"
              title="切換全域多方／空方操作模式"
            >
              <button
                type="button"
                onClick={() => handleSwitchBias('long')}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold whitespace-nowrap transition ${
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
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold whitespace-nowrap transition ${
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

            <button
              type="button"
              onClick={() => setThemeMenuOpen((v) => !v)}
              className="th-surface th-text-sub inline-flex items-center gap-1.5 rounded-xl border p-1.5 text-xs font-medium transition hover:opacity-90 sm:px-2.5 sm:py-1.5"
              title="切換主題"
            >
              <Palette className="h-4 w-4 text-[var(--accent)]" />
              <span className="hidden sm:inline">主題</span>
            </button>

            <button
              type="button"
              onClick={() => void fetchAllData()}
              className="th-surface th-text-sub rounded-xl border p-1.5 transition hover:opacity-90 sm:p-2"
              title="重新整理盤後資料"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-[var(--accent)]' : ''}`} />
            </button>

            {/* 調色盤主題彈出選單 */}
            {themeMenuOpen && (
              <div className="th-surface th-border absolute top-11 right-0 z-50 w-60 rounded-2xl border p-2 shadow-2xl">
                <div className="th-text-muted px-2 py-1 text-[0.75rem] font-semibold">
                  選擇介面與 K 線圖主題
                </div>
                <div className="mt-1 space-y-1">
                  {THEME_LIST.map((t) => {
                    const active = userData.theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTheme(t.id)}
                        className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs transition ${
                          active ? 'th-accent-soft border' : 'th-surface-hover border border-transparent'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <div className="flex -space-x-1">
                            {t.swatches.map((hex, i) => (
                              <span
                                key={i}
                                className="h-4 w-4 rounded-full border border-white/25"
                                style={{ backgroundColor: hex }}
                              />
                            ))}
                          </div>
                          <div>
                            <div className="th-text font-semibold">{t.name}</div>
                            <div className="th-text-muted text-[0.6875rem]">{t.subtitle}</div>
                          </div>
                        </div>
                        {active && <Check className="h-4 w-4 text-[var(--accent)]" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          {/* 手機版專屬第二行極簡狀態列：頁面名稱 ＋ 更新時間 ＋ 大盤偏空提示，絕不擠壓第一行 */}
          <div className="flex w-full items-center justify-between gap-2 sm:hidden">
            <span className="th-text-muted truncate text-[0.75rem] font-medium">
              {currentTabLabel}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              {isMarketBearish && !isShortMode && (
                <button
                  type="button"
                  onClick={() => handleSwitchBias('short')}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/12 px-1.5 py-0.5 text-[0.6875rem] font-semibold text-amber-400"
                >
                  <AlertTriangle className="h-3 w-3" />
                  偏空
                </button>
              )}
              {dataFreshness && (
                <span
                  title={dataFreshness.tooltip}
                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[0.6875rem] ${dataFreshness.badgeCls}`}
                >
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dataFreshness.dotCls}`} />
                  <span>{dataFreshness.displayTime.slice(5)}</span>
                  {dataFreshness.statusTag && (
                    <span className="font-sans font-semibold">· {dataFreshness.statusTag}</span>
                  )}
                </span>
              )}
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
            {/* 關鍵指數 ＋ 美股前 10 大風向龍頭看板 */}
            {(indices.length > 0 || usLeaders.length > 0) && (
              <div className="th-surface rounded-2xl border p-4 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <div className="th-subtle inline-flex max-w-full rounded-xl border p-1 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setMacroPanelTab('indices');
                          setIndicesExpanded(true);
                        }}
                        className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold whitespace-nowrap transition sm:gap-1.5 sm:px-3 ${
                          macroPanelTab === 'indices' ? 'th-accent-btn' : 'th-text-sub'
                        }`}
                      >
                        <TrendingUp className="hidden h-3.5 w-3.5 sm:inline" />
                        關鍵指數 ({indices.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMacroPanelTab('us_leaders');
                          setIndicesExpanded(true);
                        }}
                        className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold whitespace-nowrap transition sm:gap-1.5 sm:px-3 ${
                          macroPanelTab === 'us_leaders' ? 'th-accent-btn' : 'th-text-sub'
                        }`}
                      >
                        美股龍頭 ({usLeaders.length})
                      </button>
                    </div>
                    <span className="th-text-muted hidden text-[0.75rem] sm:inline">
                      {macroPanelTab === 'indices'
                        ? '點擊卡片查看近 3 年 K 線'
                        : 'AI / 半導體前 10 大連動指標股，點擊看完整看盤'}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setIndicesExpanded((v) => !v)}
                    className="th-subtle th-text-sub inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[0.75rem] font-medium transition hover:opacity-85"
                  >
                    {indicesExpanded ? (
                      <>
                        收合 <ChevronUp className="h-3.5 w-3.5" />
                      </>
                    ) : (
                      <>
                        展開 <ChevronDown className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>
                </div>

                {indicesExpanded && macroPanelTab === 'indices' && (
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-2.5 lg:grid-cols-5">
                    {indices.map((idx) => (
                      <button
                        key={idx.id}
                        type="button"
                        onClick={() => setSelectedIndex(idx)}
                        className="th-subtle th-surface-hover flex min-w-0 flex-col justify-between gap-1 rounded-xl border px-2.5 py-2 text-left transition sm:px-3 sm:py-2.5"
                      >
                        <div className="th-text-muted truncate text-[0.75rem] font-medium">
                          {idx.name}
                        </div>
                        <div className="th-text truncate font-mono text-sm font-bold">
                          {idx.close.toLocaleString()}
                          {idx.unit}
                        </div>
                        <div className="flex items-center justify-between gap-1.5">
                          <span
                            className={`font-mono text-[0.75rem] font-semibold whitespace-nowrap ${formatPctClass(idx.pct_1d)}`}
                          >
                            {idx.pct_1d >= 0 ? `+${idx.pct_1d.toFixed(2)}%` : `${idx.pct_1d.toFixed(2)}%`}
                          </span>
                          <MiniSparkline
                            values={idx.sparkline}
                            isUp={idx.pct_1d >= 0}
                            colorConvention={userData.colorConvention}
                            width={40}
                            height={16}
                          />
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {indicesExpanded && macroPanelTab === 'us_leaders' && (
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-2.5 lg:grid-cols-5">
                    {usLeaders.map((us) => {
                      const pct = us.pct_1d ?? 0;
                      const watched = userData.watchlist.includes(stockKey(us));
                      return (
                        <div
                          key={stockKey(us)}
                          onClick={() => setSelectedStock(us)}
                          className="th-subtle th-surface-hover flex min-w-0 cursor-pointer flex-col justify-between gap-1 rounded-xl border px-2.5 py-2 text-left transition sm:px-3 sm:py-2.5"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <div className="flex min-w-0 items-center gap-1">
                              <span className="th-text shrink-0 font-mono text-xs font-bold">
                                {us.symbol}
                              </span>
                              <span className="th-text-muted truncate text-[0.6875rem]">
                                {us.name}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleWatch(us);
                              }}
                              className="th-text-muted shrink-0 p-0.5 hover:text-amber-500"
                              title={watched ? '移出自選股' : '加入自選股'}
                            >
                              <Star
                                className="h-3.5 w-3.5"
                                fill={watched ? '#f59e0b' : 'none'}
                                color={watched ? '#f59e0b' : 'currentColor'}
                              />
                            </button>
                          </div>
                          <div className="th-text truncate font-mono text-sm font-bold">
                            {us.close}
                          </div>
                          <div className="flex items-center justify-between gap-1.5">
                            <span
                              className={`font-mono text-[0.75rem] font-semibold whitespace-nowrap ${formatPctClass(us.pct_1d)}`}
                            >
                              {pct >= 0 ? `+${pct.toFixed(2)}%` : `${pct.toFixed(2)}%`}
                            </span>
                            {us.sparkline && us.sparkline.length >= 2 && (
                              <MiniSparkline
                                values={us.sparkline}
                                isUp={(us.pct_20d ?? 0) >= 0}
                                colorConvention={userData.colorConvention}
                                width={40}
                                height={16}
                                filled
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* 台股每日精選標題列 */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                {isShortMode ? (
                  <TrendingDown className="h-4 w-4 text-emerald-400" />
                ) : (
                  <Flame className="h-4 w-4 text-[var(--accent)]" />
                )}
                <h2 className="th-text text-sm font-bold">
                  {isShortMode
                    ? `台股空方精選 (${activeTwPicks.length})`
                    : `台股每日精選 (${activeTwPicks.length})`}
                </h2>
                {isShortMode ? (
                  <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[0.75rem] font-medium text-emerald-400">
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
                {activeTwPicks.map((s) => renderStockCard(s))}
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
                        { key: 'onlyInstBuy' as const, label: '台股三大法人買超' },
                        { key: 'onlyBreakout20d' as const, label: '突破 20 日新高' },
                      ]
                    : [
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
                  {filteredScreener.slice(0, 60).map((s) => renderStockCard(s))}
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
                      })
                    )}
                  </div>
                )
              ) : (
                <div className="th-surface th-text-muted rounded-2xl border p-8 text-center text-sm">
                  目前還沒有自選股，點擊任一股票上的星星即可加入！
                </div>
              )}
            </section>
          )}

          {/* === 頁籤 4：分析師績效與動態權重 === */}
          {tab === 'performance' && (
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
            />
          )}

          {/* === 頁籤 5：設定、主題與 Skills === */}
          {tab === 'settings' && (
            <section className="space-y-4">
              {/* 分析師啟用與自訂權重管理 */}
              <div className="th-surface rounded-2xl border p-4 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="th-text flex items-center gap-2 text-sm font-bold">
                    <Sliders className="h-4 w-4 text-[var(--accent)]" />
                    分析師啟用與評分權重設定
                  </div>
                  <div className="th-subtle inline-flex rounded-xl border p-1 text-xs">
                    {(
                      [
                        { id: 'default', label: '系統預設' },
                        { id: 'custom', label: '手動自訂' },
                        { id: 'dynamic', label: '自動動態權重' },
                      ] as Array<{ id: WeightMode; label: string }>
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setUserData((prev) => ({ ...prev, weightMode: m.id }))}
                        className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                          userData.weightMode === m.id ? 'th-accent-btn' : 'th-text-sub'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="th-text-muted mt-1.5 text-xs">
                  勾選要參與總分統算的專科分析師；切換至「手動自訂」可自由拖拉權重（系統自動歸一化為 100%），或至「分析師績效」頁開啟依歷史準度調整的「自動動態權重」。
                </p>

                <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                  {skillCatalog.map((sk) => {
                    const isEnabled =
                      userData.enabledSkills.length === 0 ||
                      userData.enabledSkills.includes(sk.id);
                    const effPct = Math.round((effectiveWeights[sk.id] ?? 0) * 100);
                    const sliderVal = Math.round(
                      (userData.customWeights[sk.id] ?? sk.weight) * 100
                    );

                    const toggleEnabled = () => {
                      const allIds = skillCatalog.map((x) => x.id);
                      const current =
                        userData.enabledSkills.length === 0 ? allIds : userData.enabledSkills;
                      if (current.includes(sk.id)) {
                        if (current.length <= 1) return; // 至少保留一位分析師
                        setUserData((prev) => ({
                          ...prev,
                          enabledSkills: current.filter((id) => id !== sk.id),
                        }));
                      } else {
                        const next = [...current, sk.id];
                        setUserData((prev) => ({
                          ...prev,
                          enabledSkills: next.length === allIds.length ? [] : next,
                        }));
                      }
                    };

                    return (
                      <div
                        key={sk.id}
                        className={`th-subtle rounded-xl border p-3 transition ${
                          isEnabled ? '' : 'opacity-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex cursor-pointer items-center gap-2 text-xs font-bold">
                            <input
                              type="checkbox"
                              checked={isEnabled}
                              onChange={toggleEnabled}
                              className="h-4 w-4 rounded accent-[var(--accent)]"
                            />
                            <span className="th-text">{sk.display_name}</span>
                          </label>
                          <span className="th-accent-soft rounded border px-2 py-0.5 font-mono text-[0.6875rem] font-bold">
                            實際 {effPct}%
                          </span>
                        </div>

                        {userData.weightMode === 'custom' && isEnabled && (
                          <div className="mt-2.5 flex items-center gap-2">
                            <input
                              type="range"
                              min={0}
                              max={100}
                              step={5}
                              value={sliderVal}
                              onChange={(e) => {
                                const val = Number(e.target.value) / 100;
                                setUserData((prev) => ({
                                  ...prev,
                                  customWeights: { ...prev.customWeights, [sk.id]: val },
                                }));
                              }}
                              className="h-1.5 flex-1 cursor-pointer accent-[var(--accent)]"
                            />
                            <span className="th-text-sub w-10 text-right font-mono text-[0.75rem]">
                              {sliderVal}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setTab('performance')}
                    className="font-medium text-[var(--accent)] hover:underline"
                  >
                    前往「分析師績效」驗證準度與計算動態權重 →
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setUserData((prev) => ({
                        ...prev,
                        enabledSkills: [],
                        weightMode: 'default',
                        customWeights: {},
                      }))
                    }
                    className="th-text-muted underline hover:opacity-80"
                  >
                    重設為全部啟用與系統預設權重
                  </button>
                </div>
              </div>

              {/* 4 套金融主題大卡選擇 */}
              <div className="th-surface rounded-2xl border p-4 shadow-sm">
                <div className="th-text flex items-center gap-2 text-sm font-bold">
                  <Palette className="h-4 w-4 text-[var(--accent)]" />
                  介面與 K 線圖表主題（即時同步套用）
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {THEME_LIST.map((t) => {
                    const active = userData.theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTheme(t.id)}
                        className={`flex flex-col rounded-2xl border p-3 text-left transition ${
                          active
                            ? 'th-accent-soft ring-2 ring-[var(--accent)]'
                            : 'th-subtle hover:opacity-90'
                        }`}
                      >
                        <div
                          className="mb-2.5 flex h-12 w-full items-end justify-between rounded-xl border p-2"
                          style={{
                            backgroundColor: t.swatches[0],
                            borderColor: t.swatches[2],
                          }}
                        >
                          <div className="flex gap-1">
                            <span
                              className="h-4 w-4 rounded"
                              style={{ backgroundColor: t.swatches[1] }}
                            />
                            <span
                              className="h-4 w-8 rounded"
                              style={{ backgroundColor: t.swatches[2] }}
                            />
                          </div>
                          {active && (
                            <span
                              className="rounded-full p-0.5 text-white"
                              style={{ backgroundColor: t.swatches[2] }}
                            >
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </div>
                        <div className="th-text text-xs font-bold">{t.name}</div>
                        <div className="th-text-muted mt-0.5 text-[0.6875rem]">{t.subtitle}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* AI 會診 API 設定（Gemini 原生 / OpenAI 相容） */}
              <div className="th-surface rounded-2xl border p-4 shadow-sm">
                <div className="th-text flex items-center gap-2 text-sm font-bold">
                  <KeyRound className="h-4 w-4 text-[var(--accent)]" />
                  個人 AI API Key（選填，用於任意個股即時 AI 會診）
                </div>
                <p className="th-text-muted mt-1 text-xs">
                  此金鑰僅儲存在你的手機瀏覽器本地（localStorage），絕不會上傳至任何伺服器（直接傳你所選的 AI 供應商）。
                </p>

                {/* 供應商切換 */}
                <div className="mt-3 flex gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setUserData((p) => ({ ...p, aiProvider: 'gemini' }))}
                    className={`flex-1 rounded-xl border py-2 font-medium transition ${
                      userData.aiProvider === 'gemini' ? 'th-accent-soft' : 'th-subtle th-text-sub'
                    }`}
                  >
                    Gemini（免費）
                  </button>
                  <button
                    type="button"
                    onClick={() => setUserData((p) => ({ ...p, aiProvider: 'openai' }))}
                    className={`flex-1 rounded-xl border py-2 font-medium transition ${
                      userData.aiProvider === 'openai' ? 'th-accent-soft' : 'th-subtle th-text-sub'
                    }`}
                  >
                    OpenAI 相容 API
                  </button>
                </div>

                {userData.aiProvider === 'gemini' ? (
                  <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                    <input
                      type="password"
                      value={userData.geminiApiKey}
                      onChange={(e) =>
                        setUserData((prev) => ({ ...prev, geminiApiKey: e.target.value }))
                      }
                      placeholder="貼上你的 Gemini API Key"
                      className="th-input rounded-xl border px-3 py-2 text-xs sm:col-span-2"
                    />
                    <input
                      type="text"
                      value={userData.geminiModel}
                      onChange={(e) =>
                        setUserData((prev) => ({ ...prev, geminiModel: e.target.value }))
                      }
                      placeholder="模型名稱（預設 gemini-helium）"
                      className="th-input rounded-xl border px-3 py-2 font-mono text-xs"
                    />
                  </div>
                ) : (
                  <div className="mt-3 grid gap-2.5">
                    <div className="grid gap-2.5 sm:grid-cols-3">
                      <input
                        type="password"
                        value={userData.openaiApiKey}
                        onChange={(e) =>
                          setUserData((prev) => ({ ...prev, openaiApiKey: e.target.value }))
                        }
                        placeholder="API Key（sk-... 或供應商金鑰）"
                        className="th-input rounded-xl border px-3 py-2 text-xs sm:col-span-2"
                      />
                      <input
                        type="text"
                        value={userData.openaiModel}
                        onChange={(e) =>
                          setUserData((prev) => ({ ...prev, openaiModel: e.target.value }))
                        }
                        placeholder="模型名稱（預設 gpt-4o-mini）"
                        className="th-input rounded-xl border px-3 py-2 font-mono text-xs"
                      />
                    </div>
                    <input
                      type="url"
                      value={userData.openaiBaseUrl}
                      onChange={(e) =>
                        setUserData((prev) => ({ ...prev, openaiBaseUrl: e.target.value }))
                      }
                      placeholder="Base URL（如 https://api.openai.com/v1、https://openrouter.ai/api/v1、http://localhost:11434/v1）"
                      className="th-input rounded-xl border px-3 py-2 font-mono text-xs"
                    />
                    <p className="th-text-muted text-[0.6875rem]">
                      支援任何 OpenAI 相容端點：OpenAI、OpenRouter、Groq、Ollama、LM Studio、vLLM 等。
                      部分供應商不支援 json_schema 結構化輸出，若解析失敗請改用支援 structured output 的模型。
                    </p>
                  </div>
                )}
              </div>

              {/* 漲跌配色、字體大小與備份匯出 */}
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="th-surface rounded-2xl border p-4 shadow-sm">
                  <h3 className="th-text text-sm font-bold">漲跌顏色習慣</h3>
                  <div className="mt-3 flex gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setUserData((p) => ({ ...p, colorConvention: 'tw' }))}
                      className={`flex-1 rounded-xl border py-2 font-medium transition ${
                        userData.colorConvention === 'tw' ? 'th-accent-soft' : 'th-subtle th-text-sub'
                      }`}
                    >
                      台股（紅漲綠跌）
                    </button>
                    <button
                      type="button"
                      onClick={() => setUserData((p) => ({ ...p, colorConvention: 'us' }))}
                      className={`flex-1 rounded-xl border py-2 font-medium transition ${
                        userData.colorConvention === 'us' ? 'th-accent-soft' : 'th-subtle th-text-sub'
                      }`}
                    >
                      美股（綠漲紅跌）
                    </button>
                  </div>
                </div>

                <div className="th-surface rounded-2xl border p-4 shadow-sm">
                  <h3 className="th-text text-sm font-bold">字體大小</h3>
                  <div className="mt-3 flex gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setUserData((p) => ({ ...p, fontScale: 'normal' }))}
                      className={`flex-1 rounded-xl border py-2 font-medium transition ${
                        userData.fontScale === 'normal' ? 'th-accent-soft' : 'th-subtle th-text-sub'
                      }`}
                    >
                      標準（100%）
                    </button>
                    <button
                      type="button"
                      onClick={() => setUserData((p) => ({ ...p, fontScale: 'large' }))}
                      className={`flex-1 rounded-xl border py-2 font-medium transition ${
                        userData.fontScale === 'large' ? 'th-accent-soft' : 'th-subtle th-text-sub'
                      }`}
                    >
                      放大（115%）
                    </button>
                  </div>
                </div>

                <div className="th-surface rounded-2xl border p-4 shadow-sm">
                  <h3 className="th-text text-sm font-bold">自選股、筆記與試算備份</h3>
                  <div className="mt-3 flex gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => exportUserBackup(userData)}
                      className="th-subtle th-text inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border py-2 font-medium transition hover:opacity-85"
                    >
                      <Download className="h-3.5 w-3.5" /> 匯出 JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="th-subtle th-text inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border py-2 font-medium transition hover:opacity-85"
                    >
                      <Upload className="h-3.5 w-3.5" /> 匯入 JSON
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="application/json"
                      className="hidden"
                      onChange={(e) => handleImportFile(e.target.files?.[0])}
                    />
                  </div>
                  {backupMessage && (
                    <p className="mt-2 text-xs text-emerald-500">{backupMessage}</p>
                  )}
                </div>
              </div>

              {/* 已載入的標準 Agent Skills 總覽 */}
              <div className="th-surface rounded-2xl border p-4 shadow-sm">
                <div className="th-text flex items-center gap-2 text-sm font-bold">
                  <Bot className="h-4 w-4 text-[var(--accent)]" />
                  已載入的專科 Agent Skills ({skills.length})
                </div>
                <p className="th-text-muted mt-1 text-xs">
                  只要在專案 <code className="text-[var(--accent)]">skills/</code> 目錄新增或修改{' '}
                  <code className="text-[var(--accent)]">SKILL.md</code>，排程與本 App 會自動同步套用。
                </p>
                <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {skills.map((sk) => (
                    <div key={sk.id} className="th-subtle rounded-xl border p-3">
                      <div className="flex items-center justify-between">
                        <span className="th-text text-xs font-bold">{sk.display_name}</span>
                        <span className="th-accent-soft rounded border px-1.5 py-0.5 font-mono text-[0.6875rem] font-semibold">
                          權重 {Math.round(sk.weight * 100)}%
                        </span>
                      </div>
                      <p className="th-text-sub mt-1.5 text-xs leading-relaxed">{sk.description}</p>
                      <div className="th-text-muted mt-2 font-mono text-[0.6875rem]">{sk.path}</div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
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

      {/* 指數 3 年走勢詳情 Modal */}
      {selectedIndex && (
        <IndexDetailModal
          index={selectedIndex}
          userData={userData}
          updatedAt={meta?.updated_at.slice(0, 19)}
          onClose={() => setSelectedIndex(null)}
        />
      )}

      {/* 個股詳情 Modal */}
      {selectedStock && (
        <StockDetailModal
          stock={selectedStock}
          skills={skills}
          benchmark={benchmarks[selectedStock.market] || []}
          marketRegime={marketRegime}
          userData={userData}
          updatedAt={meta?.updated_at.slice(0, 19)}
          isWatched={userData.watchlist.includes(stockKey(selectedStock))}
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
          onClose={() => setSelectedStock(null)}
        />
      )}
    </div>
  );
}
