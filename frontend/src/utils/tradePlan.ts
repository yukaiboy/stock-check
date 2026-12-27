import type { AiAnalysis, MarketBias, StockSnapshot, TradePlan } from '../types';

export interface SmartPlanLevels {
  entryPrice: string;
  stopLossPrice: string;
  targetPrice: string;
}

export interface RiskRewardStats {
  rrRatio: string;
  riskPct: string;
  rewardPct: string;
  shares: number;
  estLoss: number;
  estGain: number;
}

/** 判斷是否為反向避險 ETF（本質為買進上漲避險，非放空） */
export function isInverseEtfSymbol(stock: Pick<StockSnapshot, 'symbol' | 'name'>): boolean {
  return stock.symbol.endsWith('R') || stock.name.includes('反1');
}

/** 依個股真實技術面支撐／壓力價與目前多空模式推導合理預設停損與停利價 */
export function deriveSmartPlanLevels(
  snap: StockSnapshot,
  ai?: AiAnalysis | null,
  bias: MarketBias = 'long'
): SmartPlanLevels {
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

/** 依做多／作空模式計算風險報酬比、可買整股數與潛在損益金額（純價差） */
export function calcRiskRewardStats(
  plan: Pick<TradePlan, 'entryPrice' | 'stopLossPrice' | 'targetPrice' | 'budget'>,
  isShortMode: boolean
): RiskRewardStats | null {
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
}
