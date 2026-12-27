export type Market = 'TW' | 'US';

declare global {
  const __APP_BUILD_TIME__: string;
  const __APP_GIT_HASH__: string;
}
export type SignalType = 'bullish' | 'neutral' | 'bearish';
export type ThemeId = 'midnight' | 'obsidian' | 'editorial' | 'emerald';
export type ViewMode = 'cards' | 'table';
export type FontScale = 'normal' | 'large';
export type WeightMode = 'default' | 'custom' | 'dynamic';
export type EvalHorizon = 1 | 5 | 20;
export type MarketBias = 'long' | 'short';

export interface StrategyInfo {
  id: string;
  name: string;
  description: string;
}

export interface MetaInfo {
  updated_at: string;
  market_updated: Record<string, string>;
  counts: {
    TW: number;
    US: number;
    total: number;
  };
  strategies: StrategyInfo[];
  default_gemini_model: string;
  demo_mode?: boolean;
}

export type OutlookDirection = 'up' | 'flat' | 'down';

export interface NextDayOutlook {
  direction: OutlookDirection;
  confidence: number; // 50~95
  reason: string;
}

export interface SkillReport {
  skill_id: string;
  display_name: string;
  score: number;
  signal: SignalType;
  comment: string;
  next_day_outlook?: NextDayOutlook;
}

export interface AiAnalysis {
  mode: 'gemini_agent' | 'rule_fallback' | 'live_gemini' | 'live_openai';
  model: string;
  overall_score: number;
  signal: SignalType;
  tags: string[];
  support_price: number;
  resistance_price: number;
  summary: string;
  next_day_outlook?: NextDayOutlook;
  skill_reports: SkillReport[];
}

export interface NewsItem {
  title: string;
  source: string;
  published: string;
  link: string;
}

export interface StockSnapshot {
  symbol: string;
  name: string;
  market: Market;
  sector: string;
  date: string;
  close: number;
  open: number | null;
  high: number | null;
  low: number | null;
  volume: number;
  pct_1d: number | null;
  pct_5d: number | null;
  pct_20d: number | null;
  ma5: number | null;
  ma10: number | null;
  ma20: number | null;
  ma60: number | null;
  ma120: number | null;
  ma_alignment: SignalType;
  bias20: number | null;
  vol_ratio: number | null;
  rsi14: number | null;
  k9: number | null;
  d9: number | null;
  macd_dif: number | null;
  macd_dea: number | null;
  macd_hist: number | null;
  bb_upper: number | null;
  bb_lower: number | null;
  high20: number | null;
  low20: number | null;
  high60: number | null;
  low60: number | null;
  macd_golden_cross: boolean;
  kd_golden_cross: boolean;
  breakout_20d: boolean;
  foreign_net: number | null;
  trust_net: number | null;
  dealer_net: number | null;
  inst_total: number | null;
  foreign_streak: number;
  trust_streak: number;
  pe_ratio?: number | null;
  pb_ratio?: number | null;
  dividend_yield?: number | null;
  chip_conc_90?: number | null;
  winner_ratio?: number | null;
  turnover_rate?: number | null;
  avg_turnover_60d?: number | null;
  decay_k?: number | null;
  penetration_ratio?: number | null;
  pct_30d?: number | null;
  vwma5?: number | null;
  vwma13?: number | null;
  vwma34?: number | null;
  vwma_breakout?: boolean;
  chip_stage?: 'accumulation' | 'breakout' | 'distribution' | 'neutral';
  turnover_estimated?: boolean;
  mtf_month_trend?: 'bull' | 'neutral' | 'bear';
  mtf_week_state?: 'pullback_ready' | 'overextended' | 'weak' | 'neutral';
  mtf_day_trigger?: 'trigger_bull' | 'breakdown' | 'waiting' | 'neutral';
  mtf_resonance?: 'bull_resonance' | 'bear_resonance' | 'pullback_wait' | 'conflict';
  mtf_score?: number;
  mtf_stop_price?: number | null;
  sparkline?: number[];
  matched_strategies: string[];
  quant_score: number;
  ai_score?: number;
  ai_signal?: SignalType;
  news?: NewsItem[];
  ai_analysis?: AiAnalysis;
}

export interface KlinePoint {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ChipPoint {
  date: string;
  foreign: number;
  trust: number;
  dealer: number;
  total: number;
}

export interface ChipProfileBin {
  price: number;
  pct: number;
  norm: number;
  profit: boolean;
}

export interface StockDetailData {
  snapshot: StockSnapshot;
  kline: KlinePoint[];
  chips: ChipPoint[];
  chip_profile?: ChipProfileBin[];
  news: NewsItem[];
  ai_analysis: AiAnalysis | null;
}

export interface SkillManifestItem {
  id: string;
  display_name: string;
  description: string;
  weight: number;
  markets: Market[];
  content: string;
  raw_markdown: string;
  path: string;
}

export interface DailyPicksData {
  TW: StockSnapshot[];
  US: StockSnapshot[];
}

export interface ScreenerFilters {
  market: 'ALL' | Market;
  search: string;
  maAlignment: 'ALL' | SignalType;
  strategy: string;
  minRsi: string;
  maxRsi: string;
  minVolRatio: string;
  maxPe: string;
  minYield: string;
  maxConc90: string;
  onlyBreakout20d: boolean;
  onlyMacdCross: boolean;
  onlyKdCross: boolean;
  onlyInstBuy: boolean;
  onlyInstSell: boolean;
  onlyVwmaBreakout: boolean;
  onlyDistribution: boolean;
  onlyMtfResonance: boolean;
  sortBy: 'ai_score' | 'quant_score' | 'pct_1d' | 'pct_20d' | 'vol_ratio' | 'rsi14' | 'dividend_yield';
}

export interface BenchmarkPoint {
  date: string;
  close: number;
}

export interface BenchmarksData {
  TW: BenchmarkPoint[];
  US: BenchmarkPoint[];
}

export interface MarketIndexSummary {
  id: string;
  ticker: string;
  name: string;
  market: Market;
  unit: string;
  date: string;
  close: number;
  change: number;
  pct_1d: number;
  sparkline: number[];
}

export interface MarketIndexDetail {
  summary: MarketIndexSummary;
  kline: KlinePoint[];
}

export interface TradePlan {
  entryPrice: string;
  stopLossPrice: string;
  targetPrice: string;
  budget: string;
  showOnChart: boolean;
}

export interface PositionRecord {
  shares: string;
  avgCost: string;
  direction: 'long' | 'short';
}

export interface TradeJournalEntry {
  id: string;
  closedAt: string; // YYYY-MM-DD
  stockKey: string;
  symbol: string;
  name: string;
  direction: 'long' | 'short';
  shares: number;
  entryPrice: number;
  exitPrice: number;
  pnlAmount: number;
  pnlPct: number;
  note: string;
}

export interface WatchlistGroup {
  id: string;
  name: string;
  keys: string[]; // 例如 ["TW_2330", "TW_2454"]
}

export interface SavedScreenerPreset {
  id: string;
  name: string;
  filters: ScreenerFilters;
}

export interface DailyScoreLogEntry {
  date: string;
  stockKey: string;
  symbol: string;
  name: string;
  close: number;
  overallScore: number;
  skillScores: Record<string, number>;
}

export interface LocalUserData {
  watchlist: string[]; // 格式: "TW_2330", "US_NVDA"
  enabledSkills: string[]; // 空陣列代表預設全啟用
  weightMode: WeightMode;
  customWeights: Record<string, number>;
  dynamicWeights: Record<string, number>;
  evalHorizon: EvalHorizon;
  marketBias: MarketBias;
  dailyScoreLogs: DailyScoreLogEntry[];
  geminiApiKey: string;
  geminiModel: string;
  aiProvider: 'gemini' | 'openai'; // 即時 AI 會診供應商：Gemini 原生 或 OpenAI 相容 API
  openaiBaseUrl: string; // OpenAI 相容端點（如 https://api.openai.com/v1 或自建 proxy）
  openaiApiKey: string;
  openaiModel: string;
  colorConvention: 'tw' | 'us'; // tw: 紅漲綠跌, us: 綠漲紅跌
  theme: ThemeId;
  viewMode: ViewMode;
  fontScale: FontScale;
  stockNotes: Record<string, string>;
  tradePlans: Record<string, TradePlan>;
  positions: Record<string, PositionRecord>;
  tradeJournal: TradeJournalEntry[];
  watchlistGroups: WatchlistGroup[];
  savedScreenerPresets: SavedScreenerPreset[];
}
