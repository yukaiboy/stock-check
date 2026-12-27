import type {
  AiAnalysis,
  BenchmarkPoint,
  EvalHorizon,
  KlinePoint,
  LocalUserData,
  SignalType,
  SkillManifestItem,
  StockDetailData,
} from '../types';
import { calcKdSeries, calcMacdSeries, calcSmaSeries, calcVwmaSeries } from './kline';
import { computeMultiTimeframeFromBars } from './localAnalysis';

/** 統一多空判定門檻：≥65 明確看多、≤42 明確看空、43～64 中性觀望 */
export const BULL_THRESHOLD = 65;
export const BEAR_THRESHOLD = 42;

export interface AnalystMetricSummary {
  skillId: string;
  displayName: string;
  defaultWeight: number;
  signalCount: number;
  hits: number;
  hitRatePct: number | null; // null 代表無方向訊號樣本
  bullCount: number;
  bullHits: number;
  bullHitRatePct: number | null;
  bearCount: number;
  bearHits: number;
  bearHitRatePct: number | null;
  bullAvgReturnPct: number | null;
  suggestedWeight: number; // 0~1，已套用 5%～45% 上下限防過擬合
}

export interface DailyEvalRecord {
  date: string;
  symbol: string;
  name: string;
  market: 'TW' | 'US';
  close: number;
  futureClose: number;
  futureReturnPct: number;
  overallScore: number;
  isHit: boolean | null; // null 代表中性（43~64 分）不判定對錯
  skillScores: Record<string, number>;
}

export interface WatchlistEvalResult {
  horizon: EvalHorizon;
  stockCount: number;
  totalSamples: number;
  overallHitRatePct: number | null;
  overallBullAvgReturnPct: number | null;
  analysts: AnalystMetricSummary[];
  suggestedWeights: Record<string, number>;
  recentRecords: DailyEvalRecord[];
}

export const DEFAULT_SKILLS_FALLBACK: Array<{
  id: string;
  display_name: string;
  weight: number;
}> = [
  { id: 'trend-momentum', display_name: '趨勢與動能分析師', weight: 0.2 },
  { id: 'dynamic-chip', display_name: '動態籌碼與吸籌分析師', weight: 0.18 },
  { id: 'multi-timeframe', display_name: '多週期共振分析師', weight: 0.15 },
  { id: 'chip-flow', display_name: '籌碼與資金流分析師', weight: 0.15 },
  { id: 'fundamental-value', display_name: '基本面估值分析師', weight: 0.12 },
  { id: 'risk-manager', display_name: '風險控管與綜合總評師', weight: 0.12 },
  { id: 'news-sentiment', display_name: '新聞與題材分析師', weight: 0.08 },
];

function scoreToSignal(score: number): SignalType {
  if (score >= BULL_THRESHOLD) return 'bullish';
  if (score <= BEAR_THRESHOLD) return 'bearish';
  return 'neutral';
}

/** 計算目前啟用分析師的歸一化有效權重（總和 = 1.0） */
export function getEffectiveWeights(
  skills: SkillManifestItem[],
  userData: Pick<LocalUserData, 'enabledSkills' | 'weightMode' | 'customWeights' | 'dynamicWeights'>
): Record<string, number> {
  const catalog = skills.length > 0 ? skills : DEFAULT_SKILLS_FALLBACK;
  const enabledSet =
    userData.enabledSkills.length > 0
      ? new Set(userData.enabledSkills)
      : new Set(catalog.map((s) => s.id));

  const raw: Record<string, number> = {};
  let sum = 0;

  for (const sk of catalog) {
    if (!enabledSet.has(sk.id)) continue;
    let w = sk.weight;
    if (userData.weightMode === 'custom' && typeof userData.customWeights[sk.id] === 'number') {
      w = Math.max(0, userData.customWeights[sk.id]);
    } else if (
      userData.weightMode === 'dynamic' &&
      typeof userData.dynamicWeights[sk.id] === 'number'
    ) {
      w = Math.max(0, userData.dynamicWeights[sk.id]);
    }
    raw[sk.id] = w;
    sum += w;
  }

  // 若全部權重為 0，平均分配給啟用中的分析師
  const ids = Object.keys(raw);
  if (ids.length === 0) return {};
  if (sum <= 0) {
    const eq = 1 / ids.length;
    return Object.fromEntries(ids.map((id) => [id, eq]));
  }

  const normalized: Record<string, number> = {};
  for (const id of ids) {
    normalized[id] = raw[id] / sum;
  }
  return normalized;
}

/** 依據使用者目前的分析師開關與權重，即時重算 AiAnalysis 的總分與報告列表 */
export function applyWeightsToAnalysis(
  analysis: AiAnalysis,
  effectiveWeights: Record<string, number>
): AiAnalysis {
  const enabledIds = Object.keys(effectiveWeights);
  if (enabledIds.length === 0) return analysis;

  const filtered = analysis.skill_reports.filter((r) => r.skill_id in effectiveWeights);
  if (filtered.length === 0) return analysis;

  let wSum = 0;
  let scoreSum = 0;
  for (const rep of filtered) {
    const w = effectiveWeights[rep.skill_id] ?? 0;
    scoreSum += rep.score * w;
    wSum += w;
  }

  const nextOverall = wSum > 0 ? Math.round(scoreSum / wSum) : analysis.overall_score;
  return {
    ...analysis,
    overall_score: nextOverall,
    signal: scoreToSignal(nextOverall),
    skill_reports: filtered,
  };
}

/** 將權重歸一化並限制每個啟用分析師在 [minW, maxW]（預設 5%～45%）防過擬合 */
function clampAndNormalizeWeights(
  rawScores: Record<string, number>,
  minW = 0.05,
  maxW = 0.45
): Record<string, number> {
  const ids = Object.keys(rawScores);
  if (ids.length === 0) return {};
  if (ids.length === 1) return { [ids[0]]: 1 };

  const effMin = Math.min(minW, 1 / ids.length);
  const effMax = Math.max(maxW, 1 / ids.length);

  let weights: Record<string, number> = {};
  let total = Object.values(rawScores).reduce((a, b) => a + Math.max(0.01, b), 0);
  for (const id of ids) {
    weights[id] = Math.max(0.01, rawScores[id]) / total;
  }

  for (let iter = 0; iter < 6; iter++) {
    const clamped: Record<string, number> = {};
    let s = 0;
    for (const id of ids) {
      const v = Math.max(effMin, Math.min(effMax, weights[id]));
      clamped[id] = v;
      s += v;
    }
    weights = {};
    for (const id of ids) {
      weights[id] = clamped[id] / s;
    }
  }

  // 四捨五入至小數 3 位並維持總和為 1
  const out: Record<string, number> = {};
  let acc = 0;
  ids.forEach((id, idx) => {
    if (idx === ids.length - 1) {
      out[id] = Number(Math.max(0.01, 1 - acc).toFixed(3));
    } else {
      const v = Number(weights[id].toFixed(3));
      out[id] = v;
      acc += v;
    }
  });
  return out;
}

/**
 * 對使用者的自選股近 60 個交易日進行歷史回放驗證，
 * 比較 6 位專科分析師每日評分與 T+horizon 實際漲跌的符合度，並產出建議動態權重。
 * 同時套用歷史真實加權指數 MA20 與 VIX 恐慌指數作為風控師的大盤環境濾網。
 */
export function evaluateWatchlistAnalysts(
  details: StockDetailData[],
  horizon: EvalHorizon,
  skills: SkillManifestItem[],
  effectiveWeights: Record<string, number>,
  twBenchmark: BenchmarkPoint[] = [],
  vixBars: KlinePoint[] = []
): WatchlistEvalResult {
  const catalog = skills.length > 0 ? skills : DEFAULT_SKILLS_FALLBACK;
  const statsMap: Record<
    string,
    {
      hits: number;
      signalCount: number;
      bullCount: number;
      bullHits: number;
      bearCount: number;
      bearHits: number;
      bullRetSum: number;
    }
  > = {};
  for (const sk of catalog) {
    statsMap[sk.id] = {
      hits: 0,
      signalCount: 0,
      bullCount: 0,
      bullHits: 0,
      bearCount: 0,
      bearHits: 0,
      bullRetSum: 0,
    };
  }

  // 預先建立「加權指數歷史每日是否跌破 MA20」對照表
  const twBelowMa20Map = new Map<string, boolean>();
  if (twBenchmark.length >= 20) {
    let winSum = 0;
    for (let k = 0; k < twBenchmark.length; k++) {
      winSum += twBenchmark[k].close;
      if (k >= 20) winSum -= twBenchmark[k - 20].close;
      if (k >= 19) {
        const ma20 = winSum / 20;
        twBelowMa20Map.set(twBenchmark[k].date, twBenchmark[k].close < ma20);
      }
    }
  }

  // 預先整理 VIX 依日期遞增陣列（因台美休市日不同，查詢 <= 該交易日之最近一筆 VIX）
  const sortedVix = [...vixBars].sort((a, b) => a.date.localeCompare(b.date));
  const getVixAtDate = (date: string): number | null => {
    if (sortedVix.length === 0) return null;
    let lo = 0;
    let hi = sortedVix.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (sortedVix[mid].date <= date) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans >= 0 ? sortedVix[ans].close : null;
  };

  let overallHits = 0;
  let overallSignals = 0;
  let overallBullCount = 0;
  let overallBullRetSum = 0;
  const recentRecords: DailyEvalRecord[] = [];

  for (const detail of details) {
    const bars = detail.kline;
    const snap = detail.snapshot;
    if (bars.length < Math.max(65, horizon + 35)) continue;

    // 預計算指標序列（O(N)）
    const ma5Map = new Map(calcSmaSeries(bars, 5).map((p) => [p.time, p.value]));
    const ma20Map = new Map(calcSmaSeries(bars, 20).map((p) => [p.time, p.value]));
    const ma60Map = new Map(calcSmaSeries(bars, 60).map((p) => [p.time, p.value]));
    const vwma5Map = new Map(calcVwmaSeries(bars, 5).map((p) => [p.time, p.value]));
    const vwma13Map = new Map(calcVwmaSeries(bars, 13).map((p) => [p.time, p.value]));
    const vwma34Map = new Map(calcVwmaSeries(bars, 34).map((p) => [p.time, p.value]));
    const macd = calcMacdSeries(bars);
    const kd = calcKdSeries(bars, 9);
    const kdMap = new Map<string, { k: number; d: number }>();
    for (let j = 0; j < kd.kSeries.length; j++) {
      kdMap.set(kd.kSeries[j].time, { k: kd.kSeries[j].value, d: kd.dSeries[j].value });
    }
    const chipMap = new Map(detail.chips.map((c) => [c.date, c]));

    const endIdx = bars.length - 1 - horizon;
    const startIdx = Math.max(60, endIdx - 59); // 回放近 60 個可驗證交易日

    for (let i = startIdx; i <= endIdx; i++) {
      const bar = bars[i];
      const prevBar = bars[i - 1];
      const futureBar = bars[i + horizon];
      if (!bar || !prevBar || !futureBar || bar.close <= 0) continue;

      const time = bar.date;
      const prevTime = prevBar.date;
      const close = bar.close;
      const pct1d = prevBar.close > 0 ? ((close - prevBar.close) / prevBar.close) * 100 : 0;
      const futurePct = ((futureBar.close - close) / close) * 100;

      // 20 日均量、高低點
      let volSum = 0;
      let prevHigh20 = -Infinity;
      let min20 = Infinity;
      let max20 = -Infinity;
      for (let j = i - 20; j < i; j++) {
        volSum += bars[j].volume;
        if (bars[j].high > prevHigh20) prevHigh20 = bars[j].high;
        if (bars[j].low < min20) min20 = bars[j].low;
        if (bars[j].high > max20) max20 = bars[j].high;
      }
      const volMa20 = volSum / 20;
      const volRatio = volMa20 > 0 ? bar.volume / volMa20 : 1;

      const ma5 = ma5Map.get(time) ?? close;
      const ma20 = ma20Map.get(time) ?? close;
      const ma60 = ma60Map.get(time) ?? close;
      const bias20 = ma20 > 0 ? ((close - ma20) / ma20) * 100 : 0;

      // 1. 趨勢與動能分數
      let trendScore = 55;
      const isBullMa = close > ma5 && ma5 > ma20 && ma20 > ma60;
      const isBearMa = close < ma5 && ma5 < ma20 && ma20 < ma60;
      if (isBullMa) trendScore += 22;
      else if (isBearMa) trendScore -= 22;
      if (close >= prevHigh20) trendScore += 10;
      if (macd.hist[i - 1].value <= 0 && macd.hist[i].value > 0) trendScore += 8;
      const currKd = kdMap.get(time);
      const prevKd = kdMap.get(prevTime);
      if (currKd && prevKd && prevKd.k <= prevKd.d && currKd.k > currKd.d && currKd.k < 45) {
        trendScore += 8;
      }
      trendScore = Math.max(15, Math.min(95, trendScore));

      // 2. 動態籌碼分數（以區間收斂度、VWMA 粘合突破與量價穿透近似當日狀態）
      let dcScore = 55;
      const approxConc = max20 + min20 > 0 ? ((max20 - min20) / (max20 + min20)) * 100 : 15;
      if (approxConc < 10) dcScore += 16;
      else if (approxConc > 22) dcScore -= 10;

      const v5 = vwma5Map.get(time);
      const v13 = vwma13Map.get(time);
      const v34 = vwma34Map.get(time);
      if (v5 && v13 && v34) {
        const vmax = Math.max(v5, v13, v34);
        const vmin = Math.min(v5, v13, v34);
        if (vmin > 0 && ((vmax - vmin) / vmin) * 100 <= 4.5 && close >= vmax && pct1d > 0) {
          dcScore += 14;
        }
      }
      if (pct1d > 1.5 && volRatio < 1.2) dcScore += 10; // 輕量上攻穿透
      if (bias20 > 15 && volRatio > 2.5 && pct1d < 0) dcScore -= 24; // 高位爆量派發
      dcScore = Math.max(15, Math.min(95, dcScore));

      // 3. 籌碼與資金流分數（台股優先讀真實當日三大法人）
      let chipScore = 55;
      const cDay = chipMap.get(time);
      if (snap.market === 'TW' && cDay) {
        if (cDay.total > 500) chipScore += 20;
        else if (cDay.total > 0) chipScore += 10;
        else if (cDay.total < -500) chipScore -= 20;
        if (cDay.trust > 0) chipScore += 10;
        if (cDay.foreign > 300) chipScore += 8;
      } else {
        if (volRatio >= 1.3 && pct1d > 0) chipScore += 16;
        else if (volRatio >= 1.5 && pct1d < 0) chipScore -= 16;
      }
      chipScore = Math.max(15, Math.min(95, chipScore));

      // 4. 基本面估值（將最新 PE/殖利率依當時股價比例還原）
      let fundScore = 50;
      if (snap.close > 0 && (snap.pe_ratio != null || snap.dividend_yield != null)) {
        const priceScale = close / snap.close;
        fundScore = 58;
        if (snap.pe_ratio != null && snap.pe_ratio > 0) {
          const histPe = snap.pe_ratio * priceScale;
          if (histPe <= 15) fundScore += 18;
          else if (histPe <= 25) fundScore += 8;
          else if (histPe > 40) fundScore -= 16;
        }
        if (snap.dividend_yield != null && snap.dividend_yield > 0) {
          const histDy = snap.dividend_yield / priceScale;
          if (histDy >= 4.5) fundScore += 15;
          else if (histDy >= 2.5) fundScore += 6;
        }
      }
      fundScore = Math.max(15, Math.min(95, fundScore));

      // 5. 風險控管（中性 55 起點 ＋ 支撐加分 ＋ 當日真實大盤濾網）
      let riskScore = 55;
      if (bias20 > 12) {
        riskScore -= 20;
      } else if (bias20 < -10) {
        riskScore -= 12;
      } else if (bias20 >= 0 && bias20 <= 6 && !isBearMa) {
        if (close >= ma20 && close >= ma60) riskScore += 10;
        else riskScore += 7;
      }
      if (isBearMa) riskScore -= 15;
      if (twBelowMa20Map.get(time) === true) riskScore -= 10;
      const histVix = getVixAtDate(time);
      if (histVix != null && histVix > 25) riskScore -= 8;
      riskScore = Math.max(15, Math.min(92, riskScore));

      // 6. 多週期共振（僅取截至當日 i 的歷史日 K，零前視偏誤重取樣月／週／日三屏）
      const mtfSliceStart = Math.max(0, i - 250);
      const mtfScore = computeMultiTimeframeFromBars(bars.slice(mtfSliceStart, i + 1)).score;

      // 7. 新聞（歷史無新聞資料，中性 52 不計入方向樣本）
      const newsScore = 52;

      const skillScores: Record<string, number> = {
        'trend-momentum': trendScore,
        'dynamic-chip': dcScore,
        'multi-timeframe': mtfScore,
        'chip-flow': chipScore,
        'fundamental-value': fundScore,
        'risk-manager': riskScore,
        'news-sentiment': newsScore,
      };

      // 累計各分析師命中率（含看多/看空雙拆解）與偏多平均報酬（≥65 看多、≤42 看空）
      for (const sk of catalog) {
        const sc = skillScores[sk.id] ?? 50;
        const st = statsMap[sk.id];
        if (sc >= BULL_THRESHOLD) {
          st.signalCount += 1;
          st.bullCount += 1;
          st.bullRetSum += futurePct;
          if (futurePct > 0) {
            st.hits += 1;
            st.bullHits += 1;
          }
        } else if (sc <= BEAR_THRESHOLD) {
          st.signalCount += 1;
          st.bearCount += 1;
          if (futurePct < 0) {
            st.hits += 1;
            st.bearHits += 1;
          }
        }
      }

      // 計算當下有效權重下的綜合評分
      let wSum = 0;
      let scSum = 0;
      for (const [id, w] of Object.entries(effectiveWeights)) {
        if (id in skillScores) {
          scSum += skillScores[id] * w;
          wSum += w;
        }
      }
      const overallScore = wSum > 0 ? Math.round(scSum / wSum) : 55;
      let isHit: boolean | null = null;
      if (overallScore >= BULL_THRESHOLD) {
        overallSignals += 1;
        overallBullCount += 1;
        overallBullRetSum += futurePct;
        isHit = futurePct > 0;
        if (isHit) overallHits += 1;
      } else if (overallScore <= BEAR_THRESHOLD) {
        overallSignals += 1;
        isHit = futurePct < 0;
        if (isHit) overallHits += 1;
      }

      // 每檔保留最近 8 筆驗證明細供表格查閱
      if (i > endIdx - 8) {
        recentRecords.push({
          date: time,
          symbol: snap.symbol,
          name: snap.name,
          market: snap.market,
          close,
          futureClose: futureBar.close,
          futureReturnPct: Number(futurePct.toFixed(2)),
          overallScore,
          isHit,
          skillScores,
        });
      }
    }
  }

  // 計算建議動態權重（限制 5%～45% 防過擬合）
  const rawPerf: Record<string, number> = {};
  for (const sk of catalog) {
    const st = statsMap[sk.id];
    if (st.signalCount >= 3) {
      const hitRatio = st.hits / st.signalCount;
      const bullBonus =
        st.bullCount > 0
          ? Math.max(-0.2, Math.min(0.25, st.bullRetSum / st.bullCount / 25))
          : 0;
      rawPerf[sk.id] = Math.max(0.15, hitRatio + bullBonus);
    } else {
      // 樣本不足（例如新聞分析師無歷史資料）保留基準預設表現分
      rawPerf[sk.id] = 0.5;
    }
  }
  const suggestedWeights = clampAndNormalizeWeights(rawPerf, 0.05, 0.45);

  const analysts: AnalystMetricSummary[] = catalog
    .map((sk) => {
      const st = statsMap[sk.id];
      return {
        skillId: sk.id,
        displayName: sk.display_name,
        defaultWeight: sk.weight,
        signalCount: st.signalCount,
        hits: st.hits,
        hitRatePct:
          st.signalCount > 0 ? Number(((st.hits / st.signalCount) * 100).toFixed(1)) : null,
        bullCount: st.bullCount,
        bullHits: st.bullHits,
        bullHitRatePct:
          st.bullCount > 0 ? Number(((st.bullHits / st.bullCount) * 100).toFixed(1)) : null,
        bearCount: st.bearCount,
        bearHits: st.bearHits,
        bearHitRatePct:
          st.bearCount > 0 ? Number(((st.bearHits / st.bearCount) * 100).toFixed(1)) : null,
        bullAvgReturnPct:
          st.bullCount > 0 ? Number((st.bullRetSum / st.bullCount).toFixed(2)) : null,
        suggestedWeight: suggestedWeights[sk.id] ?? sk.weight,
      };
    })
    .sort((a, b) => (b.hitRatePct ?? -1) - (a.hitRatePct ?? -1));

  recentRecords.sort((a, b) => b.date.localeCompare(a.date));

  return {
    horizon,
    stockCount: details.length,
    totalSamples: overallSignals,
    overallHitRatePct:
      overallSignals > 0 ? Number(((overallHits / overallSignals) * 100).toFixed(1)) : null,
    overallBullAvgReturnPct:
      overallBullCount > 0 ? Number((overallBullRetSum / overallBullCount).toFixed(2)) : null,
    analysts,
    suggestedWeights,
    recentRecords,
  };
}
