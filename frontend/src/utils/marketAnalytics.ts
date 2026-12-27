import type {
  AiAnalysis,
  BenchmarkPoint,
  KlinePoint,
  PositionRecord,
  StockDetailData,
  StockSnapshot,
  TradeJournalEntry,
  TradePlan,
} from '../types';
import { isInverseEtfSymbol } from './tradePlan';

export interface MarketBreadth {
  total: number;
  upCount: number;
  downCount: number;
  flatCount: number;
  upPct: number;
  downPct: number;
  instNetTotal: number;
}

export interface PositionPnl {
  shares: number;
  avgCost: number;
  direction: 'long' | 'short';
  costBasis: number;
  marketValue: number;
  pnlAmount: number;
  pnlPct: number;
}

export interface PortfolioSummary {
  holdingCount: number;
  totalCost: number;
  totalValue: number;
  totalPnl: number;
  totalPnlPct: number;
  sectorAllocation: Array<{ sector: string; pct: number; value: number }>;
  concentratedSector: { sector: string; pct: number } | null;
}

export interface TradeJournalSummary {
  totalTrades: number;
  winCount: number;
  lossCount: number;
  winRatePct: number;
  totalPnlAmount: number;
  avgWinPct: number | null;
  avgLossPct: number | null;
  profitLossRatio: number | null;
}

export interface SectorStat {
  sector: string;
  count: number;
  upCount: number;
  upRatioPct: number;
  avgPct1d: number;
  avgPct20d: number;
  instTotal: number;
  topStock: {
    symbol: string;
    name: string;
    pct: number;
  } | null;
}

export type PriceAlertKind =
  | 'hit_stop'
  | 'hit_target'
  | 'near_stop'
  | 'breach_defense'
  | 'near_defense';

export interface PriceAlertBadge {
  kind: PriceAlertKind;
  label: string;
  tone: 'pos' | 'neg' | 'warn';
  detail: string;
  fromPlan: boolean;
}

/**
 * 聚合台股各產業族群的強弱輪動與法人資金流向。
 * - 做多模式：依平均漲跌幅由高到低排序（找最強主流族群）
 * - 做空模式：依平均漲跌幅由低到高排序（找最弱破線族群）
 */
export function computeSectorRotation(
  stocks: StockSnapshot[],
  period: '1d' | '20d',
  bias: 'long' | 'short',
  limit = 6
): SectorStat[] {
  const groups = new Map<string, StockSnapshot[]>();
  for (const s of stocks) {
    if (s.market !== 'TW') continue;
    const sec = (s.sector || '').trim();
    if (!sec || sec === '其他' || sec === '未分類') continue;
    const arr = groups.get(sec);
    if (arr) arr.push(s);
    else groups.set(sec, [s]);
  }

  const minGroupSize = groups.size >= limit ? 3 : 1;
  const stats: SectorStat[] = [];

  for (const [sector, list] of groups.entries()) {
    if (list.length < minGroupSize) continue;
    let sum1d = 0;
    let cnt1d = 0;
    let sum20d = 0;
    let cnt20d = 0;
    let upCount = 0;
    let instTotal = 0;
    let topStock: SectorStat['topStock'] = null;

    for (const s of list) {
      if (s.pct_1d != null) {
        sum1d += s.pct_1d;
        cnt1d += 1;
      }
      if (s.pct_20d != null) {
        sum20d += s.pct_20d;
        cnt20d += 1;
      }
      const metric = period === '20d' ? s.pct_20d : s.pct_1d;
      if (metric != null) {
        if (metric > 0) upCount += 1;
        const isBetter =
          !topStock ||
          (bias === 'short' ? metric < topStock.pct : metric > topStock.pct);
        if (isBetter) {
          topStock = { symbol: s.symbol, name: s.name, pct: metric };
        }
      }
      if (s.inst_total != null) instTotal += s.inst_total;
    }

    const validCount = period === '20d' ? cnt20d : cnt1d;
    if (validCount === 0) continue;

    stats.push({
      sector,
      count: list.length,
      upCount,
      upRatioPct: Math.round((upCount / validCount) * 100),
      avgPct1d: cnt1d > 0 ? Number((sum1d / cnt1d).toFixed(2)) : 0,
      avgPct20d: cnt20d > 0 ? Number((sum20d / cnt20d).toFixed(2)) : 0,
      instTotal: Math.round(instTotal),
      topStock,
    });
  }

  stats.sort((a, b) => {
    const va = period === '20d' ? a.avgPct20d : a.avgPct1d;
    const vb = period === '20d' ? b.avgPct20d : b.avgPct1d;
    return bias === 'short' ? va - vb : vb - va;
  });

  return stats.slice(0, limit);
}

/**
 * 評估自選股的觸價紀律警示（支援做多／做空雙模式與系統防守位自動回退）：
 * 1. 若有手動交易計畫且價位有效：優先比對停損價與目標停利價。
 * 2. 若未設定交易計畫：自動比對系統近端防守價（破位或 ±2% 內逼近）。
 */
export function evaluatePriceAlert(
  stock: StockSnapshot,
  plan: TradePlan | undefined,
  bias: 'long' | 'short',
  shortDefensePrice?: number | null
): PriceAlertBadge | null {
  const close = stock.close;
  if (!close || close <= 0) return null;

  const isInverse = isInverseEtfSymbol(stock);
  const effectiveShort = bias === 'short' && !isInverse;

  if (plan) {
    const entry = Number(plan.entryPrice);
    const stop = Number(plan.stopLossPrice);
    const target = Number(plan.targetPrice);

    if (!effectiveShort && entry > 0 && stop > 0 && target > 0 && target > entry && entry > stop) {
      if (close <= stop) {
        return {
          kind: 'hit_stop',
          label: `破停損 ${stop}`,
          tone: 'neg',
          detail: `收盤 ${close} 已跌破交易計畫停損價 ${stop}，請檢視停損紀律`,
          fromPlan: true,
        };
      }
      if (close >= target) {
        return {
          kind: 'hit_target',
          label: `達停利 ${target}`,
          tone: 'pos',
          detail: `收盤 ${close} 已觸及交易計畫目標價 ${target}，可評估分批停利`,
          fromPlan: true,
        };
      }
      if (close <= stop * 1.02) {
        return {
          kind: 'near_stop',
          label: `逼近停損`,
          tone: 'warn',
          detail: `收盤 ${close} 距離停損價 ${stop} 僅剩 2% 以內，留意防守`,
          fromPlan: true,
        };
      }
      return null;
    }

    if (effectiveShort && entry > 0 && stop > 0 && target > 0 && stop > entry && entry > target) {
      if (close >= stop) {
        return {
          kind: 'hit_stop',
          label: `空觸損 ${stop}`,
          tone: 'neg',
          detail: `收盤 ${close} 已突破作空停損價 ${stop}，請檢視空單回補紀律`,
          fromPlan: true,
        };
      }
      if (close <= target) {
        return {
          kind: 'hit_target',
          label: `空達標 ${target}`,
          tone: 'pos',
          detail: `收盤 ${close} 已觸及作空目標價 ${target}，可評估分批回補獲利`,
          fromPlan: true,
        };
      }
      if (close >= stop * 0.98) {
        return {
          kind: 'near_stop',
          label: `逼近空損`,
          tone: 'warn',
          detail: `收盤 ${close} 距離作空停損價 ${stop} 僅剩 2% 以內，留意軋空風險`,
          fromPlan: true,
        };
      }
      return null;
    }
  }

  // 無手動交易計畫（或方向不符）→ 自動回退至系統近端防守價
  if (effectiveShort) {
    const def = shortDefensePrice ?? stock.ma20 ?? stock.ai_analysis?.resistance_price ?? null;
    if (def && def > 0) {
      if (close > def) {
        return {
          kind: 'breach_defense',
          label: `破空防 ${def}`,
          tone: 'neg',
          detail: `收盤 ${close} 已站上空方防守位 ${def}，空方結構轉弱`,
          fromPlan: false,
        };
      }
      if (close >= def * 0.98) {
        return {
          kind: 'near_defense',
          label: `逼近空防`,
          tone: 'warn',
          detail: `收盤 ${close} 逼近上方空方防守位 ${def}（2% 內）`,
          fromPlan: false,
        };
      }
    }
    return null;
  }

  const def = stock.ai_analysis?.support_price ?? stock.ma20 ?? null;
  if (def && def > 0) {
    if (close < def) {
      return {
        kind: 'breach_defense',
        label: `破防守 ${def}`,
        tone: 'neg',
        detail: `收盤 ${close} 已跌破系統防守支撐 ${def}，留意轉弱風險`,
        fromPlan: false,
      };
    }
    if (close <= def * 1.02) {
      return {
        kind: 'near_defense',
        label: `逼近防守`,
        tone: 'warn',
        detail: `收盤 ${close} 距離系統防守支撐 ${def} 僅剩 2% 以內`,
        fromPlan: false,
      };
    }
  }
  return null;
}

/**
 * 統計台股全市場廣度（上漲／下跌／平盤家數與三大法人合計淨買賣超張數），
 * 幫助快速辨別「全面普漲」或「權值拉積盤」。
 */
export function computeMarketBreadth(stocks: StockSnapshot[]): MarketBreadth | null {
  let total = 0;
  let upCount = 0;
  let downCount = 0;
  let flatCount = 0;
  let instNetTotal = 0;

  for (const s of stocks) {
    if (s.market !== 'TW') continue;
    if (s.pct_1d == null) continue;
    total += 1;
    if (s.pct_1d > 0) upCount += 1;
    else if (s.pct_1d < 0) downCount += 1;
    else flatCount += 1;
    if (s.inst_total != null) instNetTotal += s.inst_total;
  }

  if (total === 0) return null;
  return {
    total,
    upCount,
    downCount,
    flatCount,
    upPct: Number(((upCount / total) * 100).toFixed(1)),
    downPct: Number(((downCount / total) * 100).toFixed(1)),
    instNetTotal: Math.round(instNetTotal),
  };
}

/**
 * 計算單一持股之未實現損益（支援做多／做空方向；未填股數或成本回傳 null）。
 */
export function calcPositionPnl(
  close: number,
  pos: PositionRecord | undefined
): PositionPnl | null {
  if (!pos || !close || close <= 0) return null;
  const shares = Number(pos.shares);
  const avgCost = Number(pos.avgCost);
  if (!Number.isFinite(shares) || !Number.isFinite(avgCost) || shares <= 0 || avgCost <= 0) {
    return null;
  }
  const direction = pos.direction === 'short' ? 'short' : 'long';
  const costBasis = shares * avgCost;
  const marketValue = shares * close;
  const pnlAmount = direction === 'short' ? (avgCost - close) * shares : (close - avgCost) * shares;
  const pnlPct = (pnlAmount / costBasis) * 100;
  return {
    shares,
    avgCost,
    direction,
    costBasis: Math.round(costBasis),
    marketValue: Math.round(marketValue),
    pnlAmount: Math.round(pnlAmount),
    pnlPct: Number(pnlPct.toFixed(2)),
  };
}

/**
 * 彙總自選清單內所有有效持股之總成本、總市值、未實現總損益與產業集中度分布。
 */
export function summarizePortfolio(
  stocks: StockSnapshot[],
  positions: Record<string, PositionRecord>
): PortfolioSummary | null {
  let holdingCount = 0;
  let totalCost = 0;
  let totalValue = 0;
  let totalPnl = 0;
  const sectorValues = new Map<string, number>();

  for (const s of stocks) {
    const key = `${s.market}_${s.symbol}`;
    const pnl = calcPositionPnl(s.close, positions[key]);
    if (!pnl) continue;
    holdingCount += 1;
    totalCost += pnl.costBasis;
    totalValue += pnl.marketValue;
    totalPnl += pnl.pnlAmount;
    const sec = (s.sector || '').trim() || '其他';
    sectorValues.set(sec, (sectorValues.get(sec) || 0) + pnl.marketValue);
  }

  if (holdingCount === 0 || totalCost <= 0) return null;

  const sectorAllocation = Array.from(sectorValues.entries())
    .map(([sector, value]) => ({
      sector,
      value: Math.round(value),
      pct: totalValue > 0 ? Math.round((value / totalValue) * 100) : 0,
    }))
    .sort((a, b) => b.value - a.value);

  const topSec = sectorAllocation[0];
  const concentratedSector =
    holdingCount >= 2 && topSec && topSec.pct >= 60
      ? { sector: topSec.sector, pct: topSec.pct }
      : null;

  return {
    holdingCount,
    totalCost: Math.round(totalCost),
    totalValue: Math.round(totalValue),
    totalPnl: Math.round(totalPnl),
    totalPnlPct: Number(((totalPnl / totalCost) * 100).toFixed(2)),
    sectorAllocation,
    concentratedSector,
  };
}

/**
 * 統計個人已實現交易覆盤日誌（勝率、累計損益、平均獲利／虧損與賺賠比）。
 */
export function summarizeTradeJournal(entries: TradeJournalEntry[]): TradeJournalSummary | null {
  if (entries.length === 0) return null;
  let winCount = 0;
  let lossCount = 0;
  let totalPnlAmount = 0;
  let sumWinPct = 0;
  let sumLossPct = 0;

  for (const e of entries) {
    totalPnlAmount += e.pnlAmount;
    if (e.pnlAmount > 0) {
      winCount += 1;
      sumWinPct += e.pnlPct;
    } else if (e.pnlAmount < 0) {
      lossCount += 1;
      sumLossPct += Math.abs(e.pnlPct);
    }
  }

  const avgWinPct = winCount > 0 ? Number((sumWinPct / winCount).toFixed(2)) : null;
  const avgLossPct = lossCount > 0 ? Number((sumLossPct / lossCount).toFixed(2)) : null;
  const profitLossRatio =
    avgWinPct != null && avgLossPct != null && avgLossPct > 0
      ? Number((avgWinPct / avgLossPct).toFixed(2))
      : null;

  return {
    totalTrades: entries.length,
    winCount,
    lossCount,
    winRatePct: Number(((winCount / entries.length) * 100).toFixed(1)),
    totalPnlAmount: Math.round(totalPnlAmount),
    avgWinPct,
    avgLossPct,
    profitLossRatio,
  };
}

/**
 * 產生排版整齊的繁體中文純文字「今日自選戰報」，方便一鍵貼至 LINE 記事本或 Notion 留存。
 */
export function formatWatchlistTextReport(params: {
  updatedAt: string;
  isMarketBearish: boolean;
  marketBias: 'long' | 'short';
  watchedStocks: StockSnapshot[];
  tradePlans: Record<string, TradePlan>;
  positions: Record<string, PositionRecord>;
  portfolioSummary: PortfolioSummary | null;
}): string {
  const {
    updatedAt,
    isMarketBearish,
    marketBias,
    watchedStocks,
    tradePlans,
    positions,
    portfolioSummary,
  } = params;

  const lines: string[] = [
    `📊 Stock-Check 自選股盤後戰報（${updatedAt}）`,
    `大盤濾網：${isMarketBearish ? '⚠️ 偏空警戒（注意風控）' : '✅ 環境順風'}｜操作模式：${marketBias === 'short' ? '做空' : '做多'}`,
  ];

  if (portfolioSummary) {
    const sign = portfolioSummary.totalPnl >= 0 ? '+' : '';
    const pctSign = portfolioSummary.totalPnlPct >= 0 ? '+' : '';
    lines.push(
      `💼 我的持股（${portfolioSummary.holdingCount} 檔）：市值 ${portfolioSummary.totalValue.toLocaleString()}｜未實現 ${sign}${portfolioSummary.totalPnl.toLocaleString()} (${pctSign}${portfolioSummary.totalPnlPct}%)`
    );
    if (portfolioSummary.concentratedSector) {
      lines.push(
        `⚠️ 產業集中提醒：${portfolioSummary.concentratedSector.sector} 占總市值 ${portfolioSummary.concentratedSector.pct}%`
      );
    }
  }

  const alerts: string[] = [];
  const bullish: string[] = [];
  const bearish: string[] = [];

  for (const s of watchedStocks) {
    const key = `${s.market}_${s.symbol}`;
    const score = s.ai_analysis?.overall_score ?? s.ai_score ?? s.quant_score;
    const pctStr = s.pct_1d != null ? `${s.pct_1d >= 0 ? '+' : ''}${s.pct_1d.toFixed(2)}%` : '-';
    const pnl = calcPositionPnl(s.close, positions[key]);
    const pnlTag = pnl ? ` [持 ${pnl.pnlPct >= 0 ? '+' : ''}${pnl.pnlPct}%]` : '';
    const line = `• ${s.symbol} ${s.name}｜收 ${s.close} (${pctStr})｜評分 ${score}${pnlTag}`;

    const alert = evaluatePriceAlert(s, tradePlans[key], marketBias);
    if (alert) {
      alerts.push(`• ${s.symbol} ${s.name}｜${alert.label}（現價 ${s.close}）`);
    }
    if (score >= 65) bullish.push(line);
    else if (score <= 42) bearish.push(line);
  }

  if (alerts.length > 0) {
    lines.push('', `🔔 觸價紀律提醒 (${alerts.length})`, ...alerts);
  }
  if (bullish.length > 0) {
    lines.push('', `🔴 明日偏多關注 (${bullish.length})`, ...bullish.slice(0, 10));
  }
  if (bearish.length > 0) {
    lines.push('', `🟢 偏空警戒清單 (${bearish.length})`, ...bearish.slice(0, 10));
  }

  lines.push('', '※ 本戰報僅供技術研究與個人紀錄參考，不構成投資建議。');
  return lines.join('\n');
}

export interface NormalizedSeriesItem {
  key: string;
  points: Array<{ date: string; pct: number }>;
  totalReturnPct: number;
}

/**
 * 將多檔個股最近 N 個交易日收盤價歸一化為起點 0% 的累計報酬率序列，供 PK 疊圖比較。
 */
export function buildNormalizedReturnSeries(
  klineByKey: Record<string, KlinePoint[]>,
  keys: string[],
  days: number
): NormalizedSeriesItem[] {
  const result: NormalizedSeriesItem[] = [];
  for (const key of keys) {
    const raw = klineByKey[key];
    if (!raw || raw.length < 2) continue;
    const slice = raw.slice(-Math.max(2, days));
    const baseClose = slice[0].close;
    if (!baseClose || baseClose <= 0) continue;
    const points = slice.map((bar) => ({
      date: bar.date,
      pct: Number((((bar.close - baseClose) / baseClose) * 100).toFixed(2)),
    }));
    result.push({
      key,
      points,
      totalReturnPct: points[points.length - 1].pct,
    });
  }
  return result;
}

export interface MonthlyJournalStat {
  month: string; // YYYY-MM
  pnlAmount: number;
  trades: number;
  wins: number;
}

/**
 * 依月份 (YYYY-MM) 彙總個人已實現損益與勝場數，最新月份在前。
 */
export function summarizeMonthlyJournal(entries: TradeJournalEntry[]): MonthlyJournalStat[] {
  const map = new Map<string, MonthlyJournalStat>();
  for (const e of entries) {
    const month = (e.closedAt || '').slice(0, 7) || '未知';
    const cur = map.get(month) || { month, pnlAmount: 0, trades: 0, wins: 0 };
    cur.pnlAmount += e.pnlAmount;
    cur.trades += 1;
    if (e.pnlAmount > 0) cur.wins += 1;
    map.set(month, cur);
  }
  return Array.from(map.values())
    .map((m) => ({ ...m, pnlAmount: Math.round(m.pnlAmount) }))
    .sort((a, b) => b.month.localeCompare(a.month));
}

function escapeCsvCell(val: string | number): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * 產生 Excel 友善的個人交易覆盤 CSV 字串（含 UTF-8 BOM，避免中文亂碼）。
 */
export function buildTradeJournalCsv(entries: TradeJournalEntry[]): string {
  const header = [
    '結算日',
    '股票代號',
    '股票名稱',
    '方向',
    '股數',
    '進場均價',
    '出場價',
    '已實現損益',
    '報酬率(%)',
    '覆盤檢討',
  ];
  const rows = [...entries]
    .reverse()
    .map((e) =>
      [
        e.closedAt,
        e.symbol,
        e.name,
        e.direction === 'short' ? '做空' : '做多',
        e.shares,
        e.entryPrice,
        e.exitPrice,
        e.pnlAmount,
        e.pnlPct,
        e.note || '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  return `\uFEFF${header.join(',')}\r\n${rows.join('\r\n')}`;
}

/**
 * 產生 Excel 友善的「分析師 60 日績效驗證報表 CSV」（含 UTF-8 BOM）。
 */
export function buildAnalystPerformanceCsv(
  analysts: Array<{
    displayName: string;
    signalCount: number;
    hitRatePct: number | null;
    bullCount: number;
    bullHitRatePct: number | null;
    bearCount: number;
    bearHitRatePct: number | null;
    avgBullReturnPct: number | null;
    currentWeight: number;
    suggestedWeight: number;
  }>,
  horizonDays: number
): string {
  const header = [
    '分析師',
    `驗證週期`,
    '有效訊號數',
    '總命中率(%)',
    '看多訊號數',
    '看多勝率(%)',
    '看空訊號數',
    '看空勝率(%)',
    '偏多平均報酬(%)',
    '目前權重(%)',
    '建議動態權重(%)',
  ];
  const rows = analysts.map((a) =>
    [
      a.displayName,
      `T+${horizonDays}`,
      a.signalCount,
      a.hitRatePct ?? '',
      a.bullCount,
      a.bullHitRatePct ?? '',
      a.bearCount,
      a.bearHitRatePct ?? '',
      a.avgBullReturnPct ?? '',
      Math.round(a.currentWeight * 100),
      Math.round(a.suggestedWeight * 100),
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  return `\uFEFF${header.join(',')}\r\n${rows.join('\r\n')}`;
}

/**
 * 產生排版整齊的繁體中文純文字「個股 AI 會診摘要」，供一鍵複製分享或貼入交易筆記。
 */
export function formatAiConsultSummary(params: {
  snap: StockSnapshot;
  analysis: AiAnalysis;
  forecast?: {
    direction: 'up' | 'flat' | 'down';
    confidence: number;
    weightedScore: number;
    reason: string;
  } | null;
}): string {
  const { snap, analysis, forecast } = params;
  const pctStr =
    snap.pct_1d != null ? `${snap.pct_1d >= 0 ? '+' : ''}${snap.pct_1d.toFixed(2)}%` : '-';
  const signalText =
    analysis.signal === 'bullish'
      ? '偏多關注'
      : analysis.signal === 'bearish'
        ? '偏空警戒'
        : '中性觀望';

  const lines: string[] = [
    `🤖 Stock-Check 個股會診｜${snap.symbol} ${snap.name}（${snap.market}）`,
    `收盤：${snap.close} (${pctStr})｜綜合評分：${analysis.overall_score} 分（${signalText}）`,
    `支撐：${analysis.support_price}｜壓力：${analysis.resistance_price}`,
  ];

  if (forecast) {
    const dirLabel =
      forecast.direction === 'up'
        ? '明日看漲'
        : forecast.direction === 'down'
          ? '明日看跌'
          : '明日震盪';
    lines.push(
      `🧭 明日多空共識：${dirLabel}（信心度 ${forecast.confidence}%｜加權 ${forecast.weightedScore} 分）`
    );
  }

  lines.push('', `摘要：${analysis.summary}`);

  if (analysis.skill_reports.length > 0) {
    lines.push('', '專科分析師明細：');
    for (const r of analysis.skill_reports) {
      lines.push(`• ${r.display_name}（${r.score} 分）：${r.comment}`);
    }
  }

  lines.push('', '※ 僅供技術研究與資訊整理參考，不構成任何投資建議。');
  return lines.join('\n');
}

export interface PricePositionMetrics {
  distHigh20Pct: number | null;
  distHigh60Pct: number | null;
  biasMa20Pct: number | null;
  biasMa60Pct: number | null;
}

/**
 * 計算個股目前價位之位階體檢指標（距 20日/60日高點回檔幅度、月線/季線乖離率 %）。
 */
export function computePricePositionMetrics(snap: StockSnapshot): PricePositionMetrics {
  const close = snap.close;
  const pctFrom = (ref: number | null | undefined): number | null => {
    if (!close || close <= 0 || ref == null || ref <= 0) return null;
    return Number((((close - ref) / ref) * 100).toFixed(2));
  };
  return {
    distHigh20Pct: pctFrom(snap.high20),
    distHigh60Pct: pctFrom(snap.high60),
    biasMa20Pct: snap.bias20 != null ? Number(snap.bias20.toFixed(2)) : pctFrom(snap.ma20),
    biasMa60Pct: pctFrom(snap.ma60),
  };
}

export interface PortfolioBenchmarkResult {
  points: Array<{ date: string; portfolioPct: number; benchmarkPct: number }>;
  portfolioReturnPct: number;
  benchmarkReturnPct: number;
  alphaPct: number;
  maxDrawdownPct: number;
  stockCount: number;
  startDate: string;
  endDate: string;
}

/**
 * 計算「自選股等權重」或「現行持股（市值加權）」過去 N 個交易日淨值走勢對比台股大盤基準。
 */
export function computePortfolioVsBenchmark(
  details: StockDetailData[],
  benchmark: BenchmarkPoint[],
  mode: 'equal' | 'holdings',
  positions: Record<string, PositionRecord>,
  days = 240
): PortfolioBenchmarkResult | null {
  if (details.length === 0 || benchmark.length < 10) return null;

  const benchSlice = benchmark.slice(-days);
  if (benchSlice.length < 10) return null;
  const benchBase = benchSlice[0].close;
  if (!benchBase || benchBase <= 0) return null;

  // 挑選納入計算的標的與權重
  const weightedStocks: Array<{
    weight: number;
    closeByDate: Map<string, number>;
    baseClose: number;
  }> = [];

  for (const d of details) {
    if (!d.kline || d.kline.length < 10) continue;
    const key = `${d.snapshot.market}_${d.snapshot.symbol}`;
    let weight = 1;
    if (mode === 'holdings') {
      const pnl = calcPositionPnl(d.snapshot.close, positions[key]);
      if (!pnl) continue;
      weight = Math.max(1, pnl.costBasis);
    }
    const closeByDate = new Map<string, number>();
    for (const bar of d.kline) {
      closeByDate.set(bar.date, bar.close);
    }
    // 找起點日期（或最接近基準起點的第一個有效收盤價）
    let baseClose: number | null = null;
    for (const bp of benchSlice) {
      const c = closeByDate.get(bp.date);
      if (c != null && c > 0) {
        baseClose = c;
        break;
      }
    }
    if (!baseClose) continue;
    weightedStocks.push({ weight, closeByDate, baseClose });
  }

  if (weightedStocks.length === 0) return null;

  const lastClose = weightedStocks.map((s) => s.baseClose);
  const points: PortfolioBenchmarkResult['points'] = [];
  let peakNav = 1;
  let maxDd = 0;

  for (const bp of benchSlice) {
    let sumWeight = 0;
    let sumNav = 0;
    weightedStocks.forEach((s, i) => {
      const c = s.closeByDate.get(bp.date);
      if (c != null && c > 0) lastClose[i] = c;
      sumWeight += s.weight;
      sumNav += (lastClose[i] / s.baseClose) * s.weight;
    });
    const nav = sumWeight > 0 ? sumNav / sumWeight : 1;
    if (nav > peakNav) peakNav = nav;
    const dd = peakNav > 0 ? ((peakNav - nav) / peakNav) * 100 : 0;
    if (dd > maxDd) maxDd = dd;

    points.push({
      date: bp.date,
      portfolioPct: Number(((nav - 1) * 100).toFixed(2)),
      benchmarkPct: Number((((bp.close - benchBase) / benchBase) * 100).toFixed(2)),
    });
  }

  const last = points[points.length - 1];
  return {
    points,
    portfolioReturnPct: last.portfolioPct,
    benchmarkReturnPct: last.benchmarkPct,
    alphaPct: Number((last.portfolioPct - last.benchmarkPct).toFixed(2)),
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    stockCount: weightedStocks.length,
    startDate: points[0].date,
    endDate: last.date,
  };
}

/**
 * 計算多檔個股最近 N 個交易日之「日報酬率皮爾森相關係數矩陣」(-1.00 ~ +1.00)。
 * 對角線為 1；共同有效日報酬筆數不足 5 筆時回傳 null。
 */
export function computeCorrelationMatrix(
  klineByKey: Record<string, KlinePoint[]>,
  keys: string[],
  days = 60
): Array<Array<number | null>> {
  const dailyRetByKey = new Map<string, Map<string, number>>();
  for (const key of keys) {
    const raw = klineByKey[key];
    const map = new Map<string, number>();
    if (raw && raw.length >= 2) {
      const slice = raw.slice(-Math.max(2, days + 1));
      for (let i = 1; i < slice.length; i += 1) {
        const prev = slice[i - 1].close;
        const cur = slice[i].close;
        if (prev > 0 && cur > 0) {
          map.set(slice[i].date, (cur - prev) / prev);
        }
      }
    }
    dailyRetByKey.set(key, map);
  }

  return keys.map((ki, i) =>
    keys.map((kj, j) => {
      if (i === j) return 1;
      const mi = dailyRetByKey.get(ki);
      const mj = dailyRetByKey.get(kj);
      if (!mi || !mj) return null;
      const xs: number[] = [];
      const ys: number[] = [];
      for (const [dt, ri] of mi.entries()) {
        const rj = mj.get(dt);
        if (rj !== undefined) {
          xs.push(ri);
          ys.push(rj);
        }
      }
      if (xs.length < 5) return null;
      const n = xs.length;
      const meanX = xs.reduce((a, b) => a + b, 0) / n;
      const meanY = ys.reduce((a, b) => a + b, 0) / n;
      let cov = 0;
      let varX = 0;
      let varY = 0;
      for (let k = 0; k < n; k += 1) {
        const dx = xs[k] - meanX;
        const dy = ys[k] - meanY;
        cov += dx * dy;
        varX += dx * dx;
        varY += dy * dy;
      }
      if (varX <= 1e-12 || varY <= 1e-12) return null;
      const corr = cov / Math.sqrt(varX * varY);
      return Number(Math.max(-1, Math.min(1, corr)).toFixed(2));
    })
  );
}

/**
 * 產生 Excel 友善的自選股清單 CSV（含 UTF-8 BOM，避免中文亂碼），
 * 包含收盤價、漲跌、綜合評分、持股損益、觸價提醒與個人筆記。
 */
export function buildWatchlistCsv(params: {
  stocks: StockSnapshot[];
  positions: Record<string, PositionRecord>;
  tradePlans: Record<string, TradePlan>;
  notes: Record<string, string>;
  marketBias: 'long' | 'short';
}): string {
  const { stocks, positions, tradePlans, notes, marketBias } = params;
  const header = [
    '市場',
    '代號',
    '名稱',
    '產業',
    '收盤價',
    '單日漲跌(%)',
    '20日漲跌(%)',
    '綜合評分',
    '持有股數',
    '平均成本',
    '未實現損益',
    '報酬率(%)',
    '觸價提醒',
    '個人筆記',
  ];
  const rows = stocks.map((s) => {
    const key = `${s.market}_${s.symbol}`;
    const score = s.ai_analysis?.overall_score ?? s.ai_score ?? s.quant_score;
    const pnl = calcPositionPnl(s.close, positions[key]);
    const alert = evaluatePriceAlert(s, tradePlans[key], marketBias);
    return [
      s.market,
      s.symbol,
      s.name,
      s.sector || '',
      s.close,
      s.pct_1d != null ? s.pct_1d.toFixed(2) : '',
      s.pct_20d != null ? s.pct_20d.toFixed(2) : '',
      score,
      pnl ? pnl.shares : '',
      pnl ? pnl.avgCost : '',
      pnl ? pnl.pnlAmount : '',
      pnl ? pnl.pnlPct : '',
      alert ? alert.label : '',
      (notes[key] || '').trim(),
    ]
      .map(escapeCsvCell)
      .join(',');
  });
  return `\uFEFF${header.join(',')}\r\n${rows.join('\r\n')}`;
}
