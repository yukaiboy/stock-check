import { describe, expect, it } from 'vitest';
import type { KlinePoint, StockDetailData, StockSnapshot } from '../../types';
import {
  BEAR_THRESHOLD,
  BULL_THRESHOLD,
  DEFAULT_SKILLS_FALLBACK,
  applyWeightsToAnalysis,
  evaluateWatchlistAnalysts,
  getEffectiveWeights,
} from '../analystEval';
import { getSemanticColors } from '../colorScheme';
import { runBacktest } from '../kline';
import {
  computeLocalSkillAnalysis,
  computeMultiTimeframeFromBars,
  computeWeightedNextDayForecast,
} from '../localAnalysis';
import { calcRiskRewardStats, deriveSmartPlanLevels, isInverseEtfSymbol } from '../tradePlan';

function makeBars(count: number, startPrice: number, drift: number): KlinePoint[] {
  const out: KlinePoint[] = [];
  let price = startPrice;
  const startMs = Date.UTC(2025, 0, 2);
  let dayOffset = 0;
  while (out.length < count) {
    const d = new Date(startMs + dayOffset * 86_400_000);
    dayOffset += 1;
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const wave = Math.sin(out.length / 5) * 0.004;
    price = Math.max(5, price * (1 + drift + wave));
    const close = Number(price.toFixed(2));
    const open = Number((close * (1 - drift * 0.4)).toFixed(2));
    out.push({
      date: d.toISOString().slice(0, 10),
      open,
      high: Number((Math.max(open, close) * 1.012).toFixed(2)),
      low: Number((Math.min(open, close) * 0.988).toFixed(2)),
      close,
      volume: 1_500_000,
    });
  }
  return out;
}

function makeSnapshot(overrides: Partial<StockSnapshot> = {}): StockSnapshot {
  return {
    symbol: '2330',
    name: '台積電',
    market: 'TW',
    sector: '半導體',
    date: '2026-12-24',
    close: 1000,
    open: 990,
    high: 1010,
    low: 985,
    volume: 20_000_000,
    pct_1d: 1.5,
    pct_5d: 3.2,
    pct_20d: 8.0,
    ma5: 990,
    ma10: 980,
    ma20: 960,
    ma60: 920,
    ma120: 880,
    ma_alignment: 'bullish',
    bias20: 4.17,
    vol_ratio: 1.4,
    rsi14: 60,
    k9: 55,
    d9: 50,
    macd_dif: 5,
    macd_dea: 3,
    macd_hist: 2,
    bb_upper: 1050,
    bb_lower: 910,
    high20: 1020,
    low20: 930,
    high60: 1080,
    low60: 890,
    macd_golden_cross: false,
    kd_golden_cross: false,
    breakout_20d: false,
    foreign_net: 1200,
    trust_net: 400,
    dealer_net: 100,
    inst_total: 1700,
    foreign_streak: 4,
    trust_streak: 3,
    pe_ratio: 18.5,
    pb_ratio: 4.2,
    dividend_yield: 2.1,
    chip_conc_90: 8.5,
    winner_ratio: 82.0,
    turnover_rate: 0.8,
    avg_turnover_60d: 0.9,
    decay_k: 0.85,
    penetration_ratio: 3.2,
    pct_30d: 10.5,
    vwma5: 992,
    vwma13: 985,
    vwma34: 965,
    vwma_breakout: true,
    chip_stage: 'breakout',
    matched_strategies: ['多頭突破攻擊'],
    quant_score: 82,
    ...overrides,
  };
}

describe('語義紅綠配色模組 (colorScheme)', () => {
  it('台股模式為紅正綠負，美股模式完全反轉為綠正紅負', () => {
    const tw = getSemanticColors('tw');
    const us = getSemanticColors('us');
    expect(tw.posText).toContain('rose');
    expect(tw.negText).toContain('emerald');
    expect(tw.posWord).toBe('紅');
    expect(tw.negWord).toBe('綠');

    expect(us.posText).toContain('emerald');
    expect(us.negText).toContain('rose');
    expect(us.posWord).toBe('綠');
    expect(us.negWord).toBe('紅');
  });
});

describe('多週期三屏共振與 7 專科本地會診 (localAnalysis)', () => {
  it('預設 7 位專科權重總和嚴格為 1.0', () => {
    const sum = DEFAULT_SKILLS_FALLBACK.reduce((acc, s) => acc + s.weight, 0);
    expect(sum).toBeCloseTo(1.0, 5);
    expect(DEFAULT_SKILLS_FALLBACK).toHaveLength(7);
  });

  it('三屏多週期能正確區分多頭大潮與空頭逆潮', () => {
    const bull = computeMultiTimeframeFromBars(makeBars(300, 100, 0.0025));
    const bear = computeMultiTimeframeFromBars(makeBars(300, 200, -0.0028));
    expect(bull.monthTrend).toBe('bull');
    expect(bull.score).toBeGreaterThanOrEqual(55);
    expect(bear.monthTrend).toBe('bear');
    expect(bear.weekState).toBe('weak');
    expect(bear.score).toBeLessThanOrEqual(42);
  });

  it('風控師維持 55 中性起點，大盤逆風精準扣 18 分並標註警戒', () => {
    const snap = makeSnapshot({ bias20: 8.0, ma_alignment: 'neutral' });
    const normal = computeLocalSkillAnalysis(snap, [], [], {
      twBelowMa20: false,
      vixClose: 16,
    });
    const headwind = computeLocalSkillAnalysis(snap, [], [], {
      twBelowMa20: true,
      vixClose: 28,
    });
    const rNormal = normal.skill_reports.find((r) => r.skill_id === 'risk-manager')!;
    const rHeadwind = headwind.skill_reports.find((r) => r.skill_id === 'risk-manager')!;
    expect(rNormal.score).toBe(55);
    expect(rHeadwind.score).toBe(37);
    expect(headwind.tags).toContain('大盤逆風警戒');
  });

  it('明日多空加權預測正確區分已啟用與未啟用（0% 灰階）分析師', () => {
    const snap = makeSnapshot();
    const bars = makeBars(260, 800, 0.0015);
    const analysis = computeLocalSkillAnalysis(snap, [], [], undefined, bars);
    const weights = getEffectiveWeights([], {
      enabledSkills: ['trend-momentum', 'dynamic-chip', 'multi-timeframe'],
      weightMode: 'default',
      customWeights: {},
      dynamicWeights: {},
    });
    const forecast = computeWeightedNextDayForecast(analysis, snap, weights, [], undefined, bars);
    expect(forecast.upWeightPct + forecast.flatWeightPct + forecast.downWeightPct).toBe(100);
    const enabledCount = forecast.items.filter((i) => i.enabled).length;
    const disabledCount = forecast.items.filter((i) => !i.enabled && i.weightPct === 0).length;
    expect(enabledCount).toBe(3);
    expect(disabledCount).toBe(4);
  });
});

describe('分析師績效 60 日回放與動態權重 (analystEval)', () => {
  it('方向門檻維持 ≥65 看多與 ≤42 看空，且建議權重限制於 5%～45%', () => {
    expect(BULL_THRESHOLD).toBe(65);
    expect(BEAR_THRESHOLD).toBe(42);

    const bars = makeBars(220, 100, 0.0018);
    const snap = makeSnapshot({ close: bars[bars.length - 1].close });
    const detail: StockDetailData = {
      snapshot: snap,
      kline: bars,
      chips: [],
      news: [],
      ai_analysis: null,
    };
    const weights = getEffectiveWeights([], {
      enabledSkills: [],
      weightMode: 'default',
      customWeights: {},
      dynamicWeights: {},
    });
    const res = evaluateWatchlistAnalysts(
      [detail],
      5,
      [],
      weights,
      bars.map((b) => ({ date: b.date, close: b.close })),
      bars.map((b) => ({ ...b, close: 18 }))
    );
    expect(res.analysts).toHaveLength(7);
    for (const a of res.analysts) {
      expect(a.bullCount + a.bearCount).toBe(a.signalCount);
      if (a.bullCount > 0) {
        expect(a.bullHitRatePct).toBeGreaterThanOrEqual(0);
        expect(a.bullHitRatePct).toBeLessThanOrEqual(100);
      } else {
        expect(a.bullHitRatePct).toBeNull();
      }
      if (a.bearCount > 0) {
        expect(a.bearHitRatePct).toBeGreaterThanOrEqual(0);
        expect(a.bearHitRatePct).toBeLessThanOrEqual(100);
      } else {
        expect(a.bearHitRatePct).toBeNull();
      }
    }
    const wValues = Object.values(res.suggestedWeights);
    const wSum = wValues.reduce((a, b) => a + b, 0);
    expect(wSum).toBeCloseTo(1.0, 2);
    for (const w of wValues) {
      expect(w).toBeGreaterThanOrEqual(0.05);
      expect(w).toBeLessThanOrEqual(0.45);
    }

    const baseAi = computeLocalSkillAnalysis(snap);
    const weighted = applyWeightsToAnalysis(baseAi, weights);
    expect(weighted.overall_score).toBeGreaterThanOrEqual(0);
    expect(weighted.overall_score).toBeLessThanOrEqual(100);
  });
});

describe('做多／做空盈虧比計算與 3 年策略回測 (tradePlan & kline)', () => {
  it('做多與作空模式正確帶入支撐壓力並計算盈虧比', () => {
    const snap = makeSnapshot({ close: 100, ma20: 95, high20: 108, low20: 92 });
    const longLevels = deriveSmartPlanLevels(snap, null, 'long');
    expect(Number(longLevels.targetPrice)).toBeGreaterThan(100);
    expect(Number(longLevels.stopLossPrice)).toBeLessThan(100);

    const longStats = calcRiskRewardStats({ ...longLevels, budget: '100000' }, false);
    expect(longStats).not.toBeNull();
    expect(longStats!.shares).toBe(1000);

    const shortSnap = makeSnapshot({ close: 50, ma20: 54, high20: 58, low20: 45 });
    const shortLevels = deriveSmartPlanLevels(shortSnap, null, 'short');
    expect(Number(shortLevels.stopLossPrice)).toBe(54); // 近端上方壓力 MA20
    expect(Number(shortLevels.targetPrice)).toBe(45);   // 下方支撐目標
    const shortStats = calcRiskRewardStats({ ...shortLevels, budget: '100000' }, true);
    expect(shortStats).not.toBeNull();
    expect(Number(shortStats!.rrRatio)).toBeCloseTo(1.25, 2);

    expect(isInverseEtfSymbol({ symbol: '00632R', name: '元大台灣50反1' })).toBe(true);
    expect(isInverseEtfSymbol({ symbol: '2330', name: '台積電' })).toBe(false);
  });

  it('3 年簡易策略回測能正確回傳報酬與交易紀錄', () => {
    const bars = makeBars(260, 100, 0.002);
    const bt = runBacktest(bars, 'ma_cross', 8, 0);
    expect(bt.buyHoldReturnPct).toBeGreaterThan(0);
    expect(bt.maxDrawdownPct).toBeGreaterThanOrEqual(0);
  });
});
