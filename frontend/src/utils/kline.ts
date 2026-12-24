import type { KlinePoint } from '../types';

export interface TimeValuePoint {
  time: string;
  value: number;
}

export interface ChartMarker {
  time: string;
  position: 'aboveBar' | 'belowBar';
  color: string;
  shape: 'arrowUp' | 'arrowDown' | 'circle';
  text: string;
}

export type BacktestStrategyId = 'ma_cross' | 'macd_cross' | 'kd_rebound' | 'breakout_20d';

export interface BacktestTrade {
  entryDate: string;
  entryPrice: number;
  exitDate: string;
  exitPrice: number;
  returnPct: number;
  reason: string;
}

export interface BacktestResult {
  strategyId: BacktestStrategyId;
  totalReturnPct: number;
  buyHoldReturnPct: number;
  annualizedReturnPct: number;
  winRatePct: number;
  maxDrawdownPct: number;
  tradeCount: number;
  trades: BacktestTrade[];
  markers: ChartMarker[];
}

/** 將日 K 線聚合成週 K 線（以每週一為起點） */
export function aggregateToWeekly(daily: KlinePoint[]): KlinePoint[] {
  if (daily.length === 0) return [];
  const buckets = new Map<string, KlinePoint>();

  for (const bar of daily) {
    const d = new Date(`${bar.date}T00:00:00`);
    const day = d.getDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const monday = new Date(d);
    monday.setDate(d.getDate() + diffToMonday);
    const key = monday.toISOString().slice(0, 10);

    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, { ...bar });
    } else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume += bar.volume;
      existing.date = bar.date;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/** 將日 K 線聚合成月 K 線 */
export function aggregateToMonthly(daily: KlinePoint[]): KlinePoint[] {
  if (daily.length === 0) return [];
  const buckets = new Map<string, KlinePoint>();

  for (const bar of daily) {
    const key = bar.date.slice(0, 7); // YYYY-MM
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, { ...bar });
    } else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume += bar.volume;
      existing.date = bar.date;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/** 簡單移動平均線（SMA） */
export function calcSmaSeries(bars: KlinePoint[], period: number): TimeValuePoint[] {
  const result: TimeValuePoint[] = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close;
    if (i >= period) sum -= bars[i - period].close;
    if (i >= period - 1) {
      result.push({
        time: bars[i].date,
        value: Number((sum / period).toFixed(2)),
      });
    }
  }
  return result;
}

/** 成交量加權移動平均線（VWMA） */
export function calcVwmaSeries(bars: KlinePoint[], period: number): TimeValuePoint[] {
  const result: TimeValuePoint[] = [];
  for (let i = period - 1; i < bars.length; i++) {
    let pvSum = 0;
    let vSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const vol = Math.max(0, bars[j].volume);
      pvSum += bars[j].close * vol;
      vSum += vol;
    }
    const val = vSum > 0 ? pvSum / vSum : bars[i].close;
    result.push({
      time: bars[i].date,
      value: Number(val.toFixed(2)),
    });
  }
  return result;
}

/** 布林通道（預設 20, 2） */
export function calcBollingerBands(bars: KlinePoint[], period = 20, mult = 2) {
  const upper: TimeValuePoint[] = [];
  const middle: TimeValuePoint[] = [];
  const lower: TimeValuePoint[] = [];

  for (let i = period - 1; i < bars.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += bars[j].close;
    const mean = sum / period;
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const diff = bars[j].close - mean;
      variance += diff * diff;
    }
    const std = Math.sqrt(variance / period);
    const time = bars[i].date;
    middle.push({ time, value: Number(mean.toFixed(2)) });
    upper.push({ time, value: Number((mean + mult * std).toFixed(2)) });
    lower.push({ time, value: Number((mean - mult * std).toFixed(2)) });
  }
  return { upper, middle, lower };
}

/** 計算完整 MACD (12, 26, 9) 序列 */
export function calcMacdSeries(bars: KlinePoint[]) {
  const dif: TimeValuePoint[] = [];
  const dea: TimeValuePoint[] = [];
  const hist: Array<{ time: string; value: number; color: string }> = [];
  if (bars.length === 0) return { dif, dea, hist };

  const k12 = 2 / 13;
  const k26 = 2 / 27;
  const k9 = 2 / 10;
  let ema12 = bars[0].close;
  let ema26 = bars[0].close;
  let signal = 0;

  for (let i = 0; i < bars.length; i++) {
    const c = bars[i].close;
    ema12 = i === 0 ? c : c * k12 + ema12 * (1 - k12);
    ema26 = i === 0 ? c : c * k26 + ema26 * (1 - k26);
    const d = ema12 - ema26;
    signal = i === 0 ? d : d * k9 + signal * (1 - k9);
    const h = d - signal;
    const time = bars[i].date;
    dif.push({ time, value: Number(d.toFixed(3)) });
    dea.push({ time, value: Number(signal.toFixed(3)) });
    hist.push({
      time,
      value: Number(h.toFixed(3)),
      color: h >= 0 ? 'rgba(239, 68, 68, 0.75)' : 'rgba(34, 197, 94, 0.75)',
    });
  }
  return { dif, dea, hist };
}

/** 計算完整 KD (9, 3, 3) 序列 */
export function calcKdSeries(bars: KlinePoint[], period = 9) {
  const kSeries: TimeValuePoint[] = [];
  const dSeries: TimeValuePoint[] = [];
  let prevK = 50;
  let prevD = 50;

  for (let i = 0; i < bars.length; i++) {
    if (i < period - 1) continue;
    let lowN = Infinity;
    let highN = -Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (bars[j].low < lowN) lowN = bars[j].low;
      if (bars[j].high > highN) highN = bars[j].high;
    }
    const rsv = highN === lowN ? 50 : ((bars[i].close - lowN) / (highN - lowN)) * 100;
    prevK = (2 / 3) * prevK + (1 / 3) * rsv;
    prevD = (2 / 3) * prevD + (1 / 3) * prevK;
    const time = bars[i].date;
    kSeries.push({ time, value: Number(prevK.toFixed(2)) });
    dSeries.push({ time, value: Number(prevD.toFixed(2)) });
  }
  return { kSeries, dSeries };
}

/** 計算完整 RSI 序列（Wilder 平滑） */
export function calcRsiSeries(bars: KlinePoint[], period = 14): TimeValuePoint[] {
  const res: TimeValuePoint[] = [];
  if (bars.length <= period) return res;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = bars[i].close - bars[i - 1].close;
    if (diff > 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;

  const pushVal = (idx: number, g: number, l: number) => {
    const rsi = l === 0 ? (g > 0 ? 100 : 50) : 100 - 100 / (1 + g / l);
    res.push({ time: bars[idx].date, value: Number(rsi.toFixed(2)) });
  };
  pushVal(period, avgGain, avgLoss);

  for (let i = period + 1; i < bars.length; i++) {
    const diff = bars[i].close - bars[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    pushVal(i, avgGain, avgLoss);
  }
  return res;
}

/** 在 K 線上偵測歷史技術訊號（MACD 金叉、KD 低檔金叉、20 日突破） */
export function detectSignalMarkers(bars: KlinePoint[]): ChartMarker[] {
  if (bars.length < 30) return [];
  const macd = calcMacdSeries(bars);
  const kd = calcKdSeries(bars);
  const kdByTime = new Map<string, { k: number; d: number }>();
  for (let i = 0; i < kd.kSeries.length; i++) {
    kdByTime.set(kd.kSeries[i].time, { k: kd.kSeries[i].value, d: kd.dSeries[i].value });
  }

  const markers: ChartMarker[] = [];
  let lastBreakoutIdx = -10;

  for (let i = 20; i < bars.length; i++) {
    const time = bars[i].date;
    const prevTime = bars[i - 1].date;

    // 1. MACD 黃金交叉
    if (macd.hist[i - 1].value <= 0 && macd.hist[i].value > 0) {
      markers.push({
        time,
        position: 'belowBar',
        color: '#38bdf8',
        shape: 'arrowUp',
        text: 'MACD金叉',
      });
      continue;
    }

    // 2. KD 低檔黃金交叉（K < 35）
    const currKd = kdByTime.get(time);
    const prevKd = kdByTime.get(prevTime);
    if (currKd && prevKd && prevKd.k <= prevKd.d && currKd.k > currKd.d && currKd.k < 35) {
      markers.push({
        time,
        position: 'belowBar',
        color: '#a855f7',
        shape: 'arrowUp',
        text: 'KD低檔金叉',
      });
      continue;
    }

    // 3. 突破 20 日新高（間隔至少 8 根 K 棒避免太密集）
    if (i - lastBreakoutIdx >= 8) {
      let prevHigh20 = -Infinity;
      for (let j = i - 20; j < i; j++) {
        if (bars[j].high > prevHigh20) prevHigh20 = bars[j].high;
      }
      if (bars[i].close > prevHigh20) {
        lastBreakoutIdx = i;
        markers.push({
          time,
          position: 'belowBar',
          color: '#f59e0b',
          shape: 'circle',
          text: '20日突破',
        });
      }
    }
  }

  // 避免標記過多影響閱讀，取最近 35 個訊號
  return markers.slice(-35);
}

/** 單股 3 年簡易策略回測引擎（支援自訂停損/停利 %） */
export function runBacktest(
  bars: KlinePoint[],
  strategyId: BacktestStrategyId,
  stopLossPct = 0,
  takeProfitPct = 0
): BacktestResult {
  if (bars.length < 30) {
    return {
      strategyId,
      totalReturnPct: 0,
      buyHoldReturnPct: 0,
      annualizedReturnPct: 0,
      winRatePct: 0,
      maxDrawdownPct: 0,
      tradeCount: 0,
      trades: [],
      markers: [],
    };
  }

  const ma5Map = new Map(calcSmaSeries(bars, 5).map((p) => [p.time, p.value]));
  const ma20Map = new Map(calcSmaSeries(bars, 20).map((p) => [p.time, p.value]));
  const macd = calcMacdSeries(bars);
  const kd = calcKdSeries(bars);
  const kdMap = new Map<string, { k: number; d: number }>();
  for (let i = 0; i < kd.kSeries.length; i++) {
    kdMap.set(kd.kSeries[i].time, { k: kd.kSeries[i].value, d: kd.dSeries[i].value });
  }

  let cash = 100_000;
  let shares = 0;
  let entryPrice = 0;
  let entryDate = '';
  let peakEquity = cash;
  let maxDd = 0;

  const trades: BacktestTrade[] = [];
  const markers: ChartMarker[] = [];

  for (let i = 20; i < bars.length; i++) {
    const bar = bars[i];
    const prevBar = bars[i - 1];
    const time = bar.date;
    const prevTime = prevBar.date;

    let buySignal = false;
    let sellSignal = false;
    let exitReason = '策略訊號';

    if (strategyId === 'ma_cross') {
      const m5 = ma5Map.get(time);
      const m20 = ma20Map.get(time);
      const pm5 = ma5Map.get(prevTime);
      const pm20 = ma20Map.get(prevTime);
      if (m5 && m20 && pm5 && pm20) {
        if (pm5 <= pm20 && m5 > m20) buySignal = true;
        if (pm5 >= pm20 && m5 < m20) sellSignal = true;
      }
    } else if (strategyId === 'macd_cross') {
      if (macd.hist[i - 1].value <= 0 && macd.hist[i].value > 0) buySignal = true;
      if (macd.hist[i - 1].value >= 0 && macd.hist[i].value < 0) sellSignal = true;
    } else if (strategyId === 'kd_rebound') {
      const curr = kdMap.get(time);
      const prev = kdMap.get(prevTime);
      if (curr && prev) {
        if (prev.k <= prev.d && curr.k > curr.d && curr.k < 35) buySignal = true;
        if (prev.k >= prev.d && curr.k < curr.d && curr.k > 70) sellSignal = true;
      }
    } else if (strategyId === 'breakout_20d') {
      let prevHigh20 = -Infinity;
      for (let j = i - 20; j < i; j++) {
        if (bars[j].high > prevHigh20) prevHigh20 = bars[j].high;
      }
      const m20 = ma20Map.get(time);
      if (bar.close > prevHigh20) buySignal = true;
      if (m20 && bar.close < m20) sellSignal = true;
    }

    // 持倉中先檢查停損 / 停利
    if (shares > 0) {
      const currRet = ((bar.close - entryPrice) / entryPrice) * 100;
      if (stopLossPct > 0 && currRet <= -stopLossPct) {
        sellSignal = true;
        exitReason = `觸發停損 (-${stopLossPct}%)`;
      } else if (takeProfitPct > 0 && currRet >= takeProfitPct) {
        sellSignal = true;
        exitReason = `觸發停利 (+${takeProfitPct}%)`;
      }
    }

    if (shares === 0 && buySignal) {
      shares = cash / bar.close;
      cash = 0;
      entryPrice = bar.close;
      entryDate = time;
      markers.push({
        time,
        position: 'belowBar',
        color: '#22c55e',
        shape: 'arrowUp',
        text: '買 B',
      });
    } else if (shares > 0 && sellSignal) {
      cash = shares * bar.close;
      shares = 0;
      const retPct = ((bar.close - entryPrice) / entryPrice) * 100;
      trades.push({
        entryDate,
        entryPrice,
        exitDate: time,
        exitPrice: bar.close,
        returnPct: Number(retPct.toFixed(2)),
        reason: exitReason,
      });
      markers.push({
        time,
        position: 'aboveBar',
        color: '#ef4444',
        shape: 'arrowDown',
        text: `賣 ${retPct >= 0 ? '+' : ''}${retPct.toFixed(0)}%`,
      });
    }

    const equity = shares > 0 ? shares * bar.close : cash;
    if (equity > peakEquity) peakEquity = equity;
    const dd = ((peakEquity - equity) / peakEquity) * 100;
    if (dd > maxDd) maxDd = dd;
  }

  // 若最後一日仍持倉，以最後收盤價結算績效（標示為未平倉）
  const lastBar = bars[bars.length - 1];
  const finalEquity = shares > 0 ? shares * lastBar.close : cash;
  if (shares > 0) {
    const retPct = ((lastBar.close - entryPrice) / entryPrice) * 100;
    trades.push({
      entryDate,
      entryPrice,
      exitDate: `${lastBar.date} (持倉中)`,
      exitPrice: lastBar.close,
      returnPct: Number(retPct.toFixed(2)),
      reason: '期末持倉',
    });
  }

  const totalReturnPct = ((finalEquity - 100_000) / 100_000) * 100;
  const buyHoldReturnPct = ((lastBar.close - bars[20].close) / bars[20].close) * 100;
  const years = Math.max(0.25, (bars.length - 20) / 252);
  const annualizedReturnPct =
    finalEquity > 0 ? (Math.pow(finalEquity / 100_000, 1 / years) - 1) * 100 : -100;
  const wins = trades.filter((t) => t.returnPct > 0).length;
  const winRatePct = trades.length > 0 ? (wins / trades.length) * 100 : 0;

  return {
    strategyId,
    totalReturnPct: Number(totalReturnPct.toFixed(2)),
    buyHoldReturnPct: Number(buyHoldReturnPct.toFixed(2)),
    annualizedReturnPct: Number(annualizedReturnPct.toFixed(2)),
    winRatePct: Number(winRatePct.toFixed(1)),
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    tradeCount: trades.length,
    trades: trades.reverse(),
    markers,
  };
}
