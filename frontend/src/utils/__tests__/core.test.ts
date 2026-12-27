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
import {
  buildAnalystPerformanceCsv,
  buildNormalizedReturnSeries,
  buildTradeJournalCsv,
  buildWatchlistCsv,
  calcPositionPnl,
  computeCorrelationMatrix,
  computeMarketBreadth,
  computePortfolioVsBenchmark,
  computePricePositionMetrics,
  computeSectorRotation,
  evaluatePriceAlert,
  formatAiConsultSummary,
  formatWatchlistTextReport,
  summarizeMonthlyJournal,
  summarizePortfolio,
  summarizeTradeJournal,
} from '../marketAnalytics';
import { DEFAULT_USER_DATA, decodeSyncCode, encodeSyncCode } from '../storage';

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

describe('族群輪動、觸價紀律警示與跨裝置同步碼 (marketAnalytics & storage)', () => {
  it('族群輪動能依做多／做空方向正確聚合並排序台股產業', () => {
    const pool: StockSnapshot[] = [
      makeSnapshot({ symbol: '2330', name: '台積電', sector: '半導體', pct_1d: 3.0, pct_20d: 12, inst_total: 1000 }),
      makeSnapshot({ symbol: '2454', name: '聯發科', sector: '半導體', pct_1d: 2.0, pct_20d: 8, inst_total: 500 }),
      makeSnapshot({ symbol: '3034', name: '聯詠', sector: '半導體', pct_1d: 1.0, pct_20d: 4, inst_total: 200 }),
      makeSnapshot({ symbol: '2603', name: '長榮', sector: '航運', pct_1d: -2.0, pct_20d: -6, inst_total: -800 }),
      makeSnapshot({ symbol: '2609', name: '陽明', sector: '航運', pct_1d: -3.0, pct_20d: -9, inst_total: -400 }),
      makeSnapshot({ symbol: '2615', name: '萬海', sector: '航運', pct_1d: -1.0, pct_20d: -3, inst_total: -200 }),
    ];
    const longRank = computeSectorRotation(pool, '1d', 'long', 6);
    expect(longRank[0].sector).toBe('半導體');
    expect(longRank[0].avgPct1d).toBe(2);
    expect(longRank[0].upRatioPct).toBe(100);
    expect(longRank[0].instTotal).toBe(1700);

    const shortRank = computeSectorRotation(pool, '1d', 'short', 6);
    expect(shortRank[0].sector).toBe('航運');
    expect(shortRank[0].avgPct1d).toBe(-2);
    expect(shortRank[0].upRatioPct).toBe(0);
  });

  it('觸價紀律警示能正確判定做多／做空交易計畫與無計畫防守回退', () => {
    const longPlan = {
      entryPrice: '100',
      stopLossPrice: '93',
      targetPrice: '115',
      budget: '100000',
      showOnChart: false,
    };
    expect(evaluatePriceAlert(makeSnapshot({ close: 92 }), longPlan, 'long')?.kind).toBe('hit_stop');
    expect(evaluatePriceAlert(makeSnapshot({ close: 116 }), longPlan, 'long')?.kind).toBe('hit_target');
    expect(evaluatePriceAlert(makeSnapshot({ close: 94.5 }), longPlan, 'long')?.kind).toBe('near_stop');

    const shortPlan = {
      entryPrice: '100',
      stopLossPrice: '107',
      targetPrice: '88',
      budget: '100000',
      showOnChart: false,
    };
    expect(evaluatePriceAlert(makeSnapshot({ close: 108 }), shortPlan, 'short')?.kind).toBe('hit_stop');
    expect(evaluatePriceAlert(makeSnapshot({ close: 87 }), shortPlan, 'short')?.kind).toBe('hit_target');

    // 無計畫時自動回退比對系統防守價
    const fallbackAlert = evaluatePriceAlert(
      makeSnapshot({ close: 94, ma20: 96 }),
      undefined,
      'long'
    );
    expect(fallbackAlert?.kind).toBe('breach_defense');
    expect(fallbackAlert?.fromPlan).toBe(false);
  });

  it('跨裝置同步碼能完整還原自選股與偏好，且絕不包含或覆蓋敏感 API Key', () => {
    const source = {
      ...DEFAULT_USER_DATA,
      watchlist: ['TW_2330', 'TW_2317', 'TW_2454'],
      marketBias: 'short' as const,
      geminiApiKey: 'SUPER_SECRET_KEY_123',
      openaiApiKey: 'SK_SECRET_456',
      stockNotes: { TW_2330: '長線核心持股' },
    };
    const code = encodeSyncCode(source);
    expect(code.startsWith('SC1:')).toBe(true);
    expect(code).not.toContain('SUPER_SECRET_KEY_123');

    const target = {
      ...DEFAULT_USER_DATA,
      geminiApiKey: 'LOCAL_DEVICE_KEY',
    };
    const restored = decodeSyncCode(code, target);
    expect(restored.watchlist).toEqual(['TW_2330', 'TW_2317', 'TW_2454']);
    expect(restored.marketBias).toBe('short');
    expect(restored.stockNotes.TW_2330).toBe('長線核心持股');
    expect(restored.geminiApiKey).toBe('LOCAL_DEVICE_KEY');
  });

  it('市場廣度統計能精準計算台股漲跌家數比與三大法人合計', () => {
    const pool: StockSnapshot[] = [
      makeSnapshot({ market: 'TW', symbol: '2330', pct_1d: 2.0, inst_total: 1500 }),
      makeSnapshot({ market: 'TW', symbol: '2454', pct_1d: 0.0, inst_total: 100 }),
      makeSnapshot({ market: 'TW', symbol: '2603', pct_1d: -1.5, inst_total: -600 }),
      makeSnapshot({ market: 'US', symbol: 'NVDA', pct_1d: 5.0, inst_total: 9999 }), // 美股應被排除
    ];
    const b = computeMarketBreadth(pool);
    expect(b).not.toBeNull();
    expect(b!.total).toBe(3);
    expect(b!.upCount).toBe(1);
    expect(b!.flatCount).toBe(1);
    expect(b!.downCount).toBe(1);
    expect(b!.instNetTotal).toBe(1000);
  });

  it('持股未實現損益支援做多與融券空單，並正確彙總組合總損益與同步碼保留', () => {
    const longPnl = calcPositionPnl(110, { shares: '1000', avgCost: '100', direction: 'long' });
    expect(longPnl).not.toBeNull();
    expect(longPnl!.pnlAmount).toBe(10000);
    expect(longPnl!.pnlPct).toBe(10);

    const shortPnl = calcPositionPnl(90, { shares: '1000', avgCost: '100', direction: 'short' });
    expect(shortPnl).not.toBeNull();
    expect(shortPnl!.pnlAmount).toBe(10000);
    expect(shortPnl!.pnlPct).toBe(10);

    const stocks = [
      makeSnapshot({ market: 'TW', symbol: '2330', close: 110 }),
      makeSnapshot({ market: 'TW', symbol: '2603', close: 90 }),
    ];
    const positions = {
      TW_2330: { shares: '1000', avgCost: '100', direction: 'long' as const },
      TW_2603: { shares: '1000', avgCost: '100', direction: 'short' as const },
    };
    const summary = summarizePortfolio(stocks, positions);
    expect(summary).not.toBeNull();
    expect(summary!.holdingCount).toBe(2);
    expect(summary!.totalCost).toBe(200000);
    expect(summary!.totalPnl).toBe(20000);
    expect(summary!.totalPnlPct).toBe(10);

    // 確認同步碼能完整保留 positions
    const code = encodeSyncCode({ ...DEFAULT_USER_DATA, positions });
    const restored = decodeSyncCode(code, DEFAULT_USER_DATA);
    expect(restored.positions.TW_2330.shares).toBe('1000');
    expect(restored.positions.TW_2603.direction).toBe('short');
  });

  it('持股產業集中度提醒、交易覆盤統計與純文字戰報生成正確運作', () => {
    const stocks = [
      makeSnapshot({ market: 'TW', symbol: '2330', name: '台積電', sector: '半導體', close: 1000 }),
      makeSnapshot({ market: 'TW', symbol: '2454', name: '聯發科', sector: '半導體', close: 1200 }),
      makeSnapshot({ market: 'TW', symbol: '2603', name: '長榮', sector: '航運', close: 200 }),
    ];
    const positions = {
      TW_2330: { shares: '1000', avgCost: '900', direction: 'long' as const },
      TW_2454: { shares: '500', avgCost: '1100', direction: 'long' as const },
      TW_2603: { shares: '1000', avgCost: '210', direction: 'long' as const },
    };
    const summary = summarizePortfolio(stocks, positions);
    expect(summary?.concentratedSector?.sector).toBe('半導體');
    expect(summary!.concentratedSector!.pct).toBeGreaterThanOrEqual(60);

    const journal = [
      {
        id: '1',
        closedAt: '2026-12-20',
        stockKey: 'TW_2330',
        symbol: '2330',
        name: '台積電',
        direction: 'long' as const,
        shares: 1000,
        entryPrice: 900,
        exitPrice: 1080,
        pnlAmount: 180000,
        pnlPct: 20,
        note: '達停利出場',
      },
      {
        id: '2',
        closedAt: '2026-12-22',
        stockKey: 'TW_2603',
        symbol: '2603',
        name: '長榮',
        direction: 'long' as const,
        shares: 1000,
        entryPrice: 200,
        exitPrice: 180,
        pnlAmount: -20000,
        pnlPct: -10,
        note: '破月線停損',
      },
    ];
    const jSum = summarizeTradeJournal(journal);
    expect(jSum).not.toBeNull();
    expect(jSum!.winRatePct).toBe(50);
    expect(jSum!.totalPnlAmount).toBe(160000);
    expect(jSum!.profitLossRatio).toBe(2);

    const code = encodeSyncCode({ ...DEFAULT_USER_DATA, tradeJournal: journal });
    const restored = decodeSyncCode(code, DEFAULT_USER_DATA);
    expect(restored.tradeJournal).toHaveLength(2);

    const report = formatWatchlistTextReport({
      updatedAt: '2026-12-26 15:30:00',
      isMarketBearish: true,
      marketBias: 'long',
      watchedStocks: stocks,
      tradePlans: {},
      positions,
      portfolioSummary: summary,
    });
    expect(report).toContain('Stock-Check 自選股盤後戰報');
    expect(report).toContain('偏空警戒');
    expect(report).toContain('產業集中提醒：半導體');
  });

  it('多股歸一化疊圖、月度覆盤統計、CSV BOM 匯出與自選群組同步碼皆正確運作', () => {
    const klineMap = {
      TW_2330: [
        { date: '2026-12-01', open: 100, high: 102, low: 99, close: 100, volume: 1000 },
        { date: '2026-12-02', open: 100, high: 112, low: 100, close: 110, volume: 1200 },
        { date: '2026-12-03', open: 110, high: 125, low: 108, close: 120, volume: 1500 },
      ],
      TW_2454: [
        { date: '2026-12-01', open: 200, high: 202, low: 198, close: 200, volume: 1000 },
        { date: '2026-12-02', open: 200, high: 200, low: 188, close: 190, volume: 1100 },
      ],
    };
    const series = buildNormalizedReturnSeries(klineMap, ['TW_2330', 'TW_2454'], 60);
    expect(series).toHaveLength(2);
    expect(series[0].points[0].pct).toBe(0);
    expect(series[0].totalReturnPct).toBe(20);
    expect(series[1].totalReturnPct).toBe(-5);

    const journal = [
      {
        id: 'a',
        closedAt: '2026-11-15',
        stockKey: 'TW_2330',
        symbol: '2330',
        name: '台積電',
        direction: 'long' as const,
        shares: 1000,
        entryPrice: 900,
        exitPrice: 950,
        pnlAmount: 50000,
        pnlPct: 5.56,
        note: '突破, 獲利了結',
      },
      {
        id: 'b',
        closedAt: '2026-12-10',
        stockKey: 'TW_2603',
        symbol: '2603',
        name: '長榮',
        direction: 'short' as const,
        shares: 1000,
        entryPrice: 200,
        exitPrice: 210,
        pnlAmount: -10000,
        pnlPct: -5,
        note: '空單停損',
      },
    ];
    const monthly = summarizeMonthlyJournal(journal);
    expect(monthly[0].month).toBe('2026-12');
    expect(monthly[0].pnlAmount).toBe(-10000);
    expect(monthly[1].month).toBe('2026-11');
    expect(monthly[1].wins).toBe(1);

    const csv = buildTradeJournalCsv(journal);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"突破, 獲利了結"');
    expect(csv).toContain('做空');

    const groups = [{ id: 'core', name: '核心持股', keys: ['TW_2330', 'TW_2454'] }];
    const savedPresets = [
      {
        id: 'p1',
        name: '高息法人',
        filters: {
          market: 'TW' as const,
          search: '',
          maAlignment: 'bullish' as const,
          strategy: 'ALL',
          minRsi: '',
          maxRsi: '',
          minVolRatio: '',
          maxPe: '18',
          minYield: '4.5',
          maxConc90: '',
          onlyBreakout20d: false,
          onlyMacdCross: false,
          onlyKdCross: false,
          onlyInstBuy: true,
          onlyInstSell: false,
          onlyVwmaBreakout: false,
          onlyDistribution: false,
          onlyMtfResonance: false,
          sortBy: 'ai_score' as const,
        },
      },
    ];
    const code = encodeSyncCode({
      ...DEFAULT_USER_DATA,
      watchlistGroups: groups,
      savedScreenerPresets: savedPresets,
    });
    const restored = decodeSyncCode(code, DEFAULT_USER_DATA);
    expect(restored.watchlistGroups).toEqual(groups);
    expect(restored.savedScreenerPresets).toHaveLength(1);
    expect(restored.savedScreenerPresets[0].name).toBe('高息法人');

    const snap = makeSnapshot();
    const ai = computeLocalSkillAnalysis(snap);
    const aiText = formatAiConsultSummary({
      snap,
      analysis: ai,
      forecast: { direction: 'up', confidence: 72, weightedScore: 74, reason: '多數專科看多' },
    });
    expect(aiText).toContain('Stock-Check 個股會診');
    expect(aiText).toContain('明日看漲');
    expect(aiText).toContain('專科分析師明細');

    const pos = computePricePositionMetrics(
      makeSnapshot({ close: 100, high20: 105, high60: 120, ma20: 95, ma60: 80, bias20: 5.26 })
    );
    expect(pos.distHigh20Pct).toBeCloseTo(-4.76, 2);
    expect(pos.distHigh60Pct).toBeCloseTo(-16.67, 2);
    expect(pos.biasMa20Pct).toBeCloseTo(5.26, 2);
    expect(pos.biasMa60Pct).toBe(25);

    const barsA = makeBars(30, 100, 0.005);
    const bench = barsA.map((b, i) => ({ date: b.date, close: 10000 + i * 20 }));
    const detailA: StockDetailData = {
      snapshot: makeSnapshot({ market: 'TW', symbol: '2330', close: barsA[barsA.length - 1].close }),
      kline: barsA,
      chips: [],
      news: [],
      ai_analysis: null,
    };
    const comp = computePortfolioVsBenchmark([detailA], bench, 'equal', {}, 30);
    expect(comp).not.toBeNull();
    expect(comp!.points).toHaveLength(30);
    expect(comp!.alphaPct).toBeCloseTo(comp!.portfolioReturnPct - comp!.benchmarkReturnPct, 2);
    expect(comp!.maxDrawdownPct).toBeGreaterThanOrEqual(0);

    // 同向走勢應接近 +1.0，反向走勢應接近 -1.0
    const barsInv = barsA.map((b, idx) => ({
      ...b,
      close: idx === 0 ? 100 : Number((200 - b.close).toFixed(2)),
    }));
    const corr = computeCorrelationMatrix(
      { TW_2330: barsA, TW_2454: barsA, TW_00632R: barsInv },
      ['TW_2330', 'TW_2454', 'TW_00632R'],
      30
    );
    expect(corr[0][0]).toBe(1);
    expect(corr[0][1]).toBeGreaterThan(0.95);
    expect(corr[0][2]).toBeLessThan(-0.9);

    const wlCsv = buildWatchlistCsv({
      stocks: [makeSnapshot({ market: 'TW', symbol: '2330', name: '台積電', close: 1000 })],
      positions: { TW_2330: { shares: '1000', avgCost: '900', direction: 'long' } },
      tradePlans: {},
      notes: { TW_2330: '核心, 長抱' },
      marketBias: 'long',
    });
    expect(wlCsv.startsWith('\uFEFF')).toBe(true);
    expect(wlCsv).toContain('2330');
    expect(wlCsv).toContain('100000');
    expect(wlCsv).toContain('"核心, 長抱"');

    const perfCsv = buildAnalystPerformanceCsv(
      [
        {
          displayName: '趨勢與動能分析師',
          signalCount: 20,
          hitRatePct: 65,
          bullCount: 12,
          bullHitRatePct: 75,
          bearCount: 8,
          bearHitRatePct: 50,
          avgBullReturnPct: 3.4,
          currentWeight: 0.2,
          suggestedWeight: 0.25,
        },
      ],
      5
    );
    expect(perfCsv.startsWith('\uFEFF')).toBe(true);
    expect(perfCsv).toContain('趨勢與動能分析師,T+5,20,65,12,75,8,50,3.4,20,25');
  });
});
