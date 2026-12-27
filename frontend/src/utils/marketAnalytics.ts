import type { PositionRecord, StockSnapshot, TradePlan } from '../types';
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
 * 彙總自選清單內所有有效持股之總成本、總市值與未實現總損益。
 */
export function summarizePortfolio(
  stocks: StockSnapshot[],
  positions: Record<string, PositionRecord>
): PortfolioSummary | null {
  let holdingCount = 0;
  let totalCost = 0;
  let totalValue = 0;
  let totalPnl = 0;

  for (const s of stocks) {
    const key = `${s.market}_${s.symbol}`;
    const pnl = calcPositionPnl(s.close, positions[key]);
    if (!pnl) continue;
    holdingCount += 1;
    totalCost += pnl.costBasis;
    totalValue += pnl.marketValue;
    totalPnl += pnl.pnlAmount;
  }

  if (holdingCount === 0 || totalCost <= 0) return null;
  return {
    holdingCount,
    totalCost: Math.round(totalCost),
    totalValue: Math.round(totalValue),
    totalPnl: Math.round(totalPnl),
    totalPnlPct: Number(((totalPnl / totalCost) * 100).toFixed(2)),
  };
}
