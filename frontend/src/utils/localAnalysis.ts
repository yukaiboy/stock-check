import type {
  AiAnalysis,
  KlinePoint,
  NextDayOutlook,
  NewsItem,
  OutlookDirection,
  SignalType,
  SkillManifestItem,
  SkillReport,
  StockSnapshot,
} from '../types';
import { BEAR_THRESHOLD, BULL_THRESHOLD } from './analystEval';

export interface MultiTimeframeResult {
  monthTrend: 'bull' | 'neutral' | 'bear';
  weekState: 'pullback_ready' | 'overextended' | 'weak' | 'neutral';
  dayTrigger: 'trigger_bull' | 'breakdown' | 'waiting' | 'neutral';
  resonance: 'bull_resonance' | 'bear_resonance' | 'pullback_wait' | 'conflict';
  score: number;
  stopPrice: number | null;
  monthLabel: string;
  weekLabel: string;
  dayLabel: string;
  resonanceLabel: string;
  comment: string;
}

function getIsoWeekKey(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr.slice(0, 7);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/**
 * 依歷史日 K 線重取樣計算「波段三屏多週期嵌套（月 K 戰略 → 週 K 戰役 → 日 K 戰術）」：
 * 與後端 Python 演算法 100% 同步，並可套用於任一歷史日期做無前視偏誤回放。
 */
export function computeMultiTimeframeFromBars(bars: KlinePoint[]): MultiTimeframeResult {
  if (bars.length < 30) {
    return {
      monthTrend: 'neutral',
      weekState: 'neutral',
      dayTrigger: 'neutral',
      resonance: 'conflict',
      score: 55,
      stopPrice: null,
      monthLabel: '箱體整理',
      weekLabel: '週線震盪整理',
      dayLabel: '日線中性整理',
      resonanceLabel: '週期整理觀望',
      comment: '歷史 K 線筆數不足 30 筆，維持中性觀望。',
    };
  }

  // 1. 重取樣月 K（戰略層）
  const monthCloses: number[] = [];
  let curMonth = '';
  for (const b of bars) {
    const mk = b.date.slice(0, 7);
    if (mk !== curMonth) {
      curMonth = mk;
      monthCloses.push(b.close);
    } else {
      monthCloses[monthCloses.length - 1] = b.close;
    }
  }
  let monthTrend: 'bull' | 'neutral' | 'bear' = 'neutral';
  if (monthCloses.length >= 6) {
    const mClose = monthCloses[monthCloses.length - 1];
    const m5Arr = monthCloses.slice(-5);
    const m10Arr = monthCloses.slice(-Math.min(10, monthCloses.length));
    const mMa5 = m5Arr.reduce((a, c) => a + c, 0) / m5Arr.length;
    const mMa10 = m10Arr.reduce((a, c) => a + c, 0) / m10Arr.length;
    if (mClose > mMa5 && mMa5 >= mMa10 * 0.99) monthTrend = 'bull';
    else if (mClose < mMa5 && mMa5 < mMa10) monthTrend = 'bear';
  }

  // 2. 重取樣週 K（戰役層）
  const weekBars: Array<{ close: number; volume: number }> = [];
  let curWeek = '';
  for (const b of bars) {
    const wk = getIsoWeekKey(b.date);
    if (wk !== curWeek) {
      curWeek = wk;
      weekBars.push({ close: b.close, volume: b.volume });
    } else {
      const last = weekBars[weekBars.length - 1];
      last.close = b.close;
      last.volume += b.volume;
    }
  }
  let weekState: 'pullback_ready' | 'overextended' | 'weak' | 'neutral' = 'neutral';
  if (weekBars.length >= 12) {
    const wLast = weekBars[weekBars.length - 1];
    const w5 = weekBars.slice(-5);
    const w10 = weekBars.slice(-10);
    const w20 = weekBars.slice(-Math.min(20, weekBars.length));
    const wMa5 = w5.reduce((a, c) => a + c.close, 0) / w5.length;
    const wMa10 = w10.reduce((a, c) => a + c.close, 0) / w10.length;
    const wMa20 = w20.reduce((a, c) => a + c.close, 0) / w20.length;
    const wVma5 = w5.reduce((a, c) => a + c.volume, 0) / w5.length;
    const wBias5 = wMa5 > 0 ? ((wLast.close - wMa5) / wMa5) * 100 : 0;
    const wBias10 = wMa10 > 0 ? ((wLast.close - wMa10) / wMa10) * 100 : 0;

    if (wLast.close < wMa20 && wMa5 < wMa20) {
      weekState = 'weak';
    } else if (wBias5 > 8 || wBias10 > 14) {
      weekState = 'overextended';
    } else if (
      (wLast.close >= wMa20 * 0.98 || wMa5 >= wMa20) &&
      wBias5 >= -3.5 &&
      wBias5 <= 4.5 &&
      (wVma5 <= 0 || wLast.volume <= wVma5 * 1.45)
    ) {
      weekState = 'pullback_ready';
    }
  }

  // 3. 日 K 戰術層（動能衰竭 → 異動 → 二次確認）
  const last = bars[bars.length - 1];
  const prev = bars[bars.length - 2];
  const recent5 = bars.slice(-5);
  const prev4 = bars.slice(-5, -1);
  const dLow5 = Math.min(...recent5.map((b) => b.low));
  const dPrev4Low = prev4.length > 0 ? Math.min(...prev4.map((b) => b.low)) : dLow5;
  const dMa5 = recent5.reduce((a, c) => a + c.close, 0) / recent5.length;
  const recent20 = bars.slice(-20);
  const dVma20 = recent20.reduce((a, c) => a + c.volume, 0) / recent20.length;

  let dayTrigger: 'trigger_bull' | 'breakdown' | 'waiting' | 'neutral' = 'neutral';
  const notNewLow = last.low >= dPrev4Low * 0.995;
  const isBullCandle = last.close > last.open && last.close > prev.close;
  if (isBullCandle && notNewLow && last.close >= dMa5 * 0.995) {
    dayTrigger = 'trigger_bull';
  } else if (last.close < dPrev4Low && last.close < dMa5) {
    dayTrigger = 'breakdown';
  } else if (monthTrend === 'bull' && last.close < dMa5 && (dVma20 <= 0 || last.volume < dVma20 * 1.2)) {
    dayTrigger = 'waiting';
  }

  // 4. 綜合三屏共振評分
  let score = 55;
  if (monthTrend === 'bull') score += 15;
  else if (monthTrend === 'bear') score -= 18;

  if (weekState === 'pullback_ready') score += 14;
  else if (weekState === 'overextended') score -= 8;
  else if (weekState === 'weak') score -= 14;

  if (dayTrigger === 'trigger_bull') score += 12;
  else if (dayTrigger === 'breakdown') score -= 12;

  let resonance: 'bull_resonance' | 'bear_resonance' | 'pullback_wait' | 'conflict' = 'conflict';
  if (monthTrend === 'bull' && weekState === 'pullback_ready' && dayTrigger === 'trigger_bull') {
    score += 6;
    resonance = 'bull_resonance';
  } else if (monthTrend === 'bear' && weekState === 'weak' && dayTrigger === 'breakdown') {
    score -= 6;
    resonance = 'bear_resonance';
  } else if (monthTrend === 'bull' && (weekState === 'pullback_ready' || dayTrigger === 'waiting')) {
    resonance = 'pullback_wait';
  }

  score = Math.max(15, Math.min(95, Math.round(score)));
  const stopPrice = dLow5 > 0 ? Number((dLow5 * 0.995).toFixed(2)) : null;

  const monthLabel =
    monthTrend === 'bull' ? '多頭大潮' : monthTrend === 'bear' ? '空頭逆潮' : '箱體整理';
  const weekLabel =
    weekState === 'pullback_ready'
      ? '縮量良性回踩就位'
      : weekState === 'overextended'
        ? '遠離均線追高警戒'
        : weekState === 'weak'
          ? '週線破位偏空'
          : '週線震盪整理';
  const dayLabel =
    dayTrigger === 'trigger_bull'
      ? '止跌二次確認觸發'
      : dayTrigger === 'breakdown'
        ? '日線破位走空'
        : dayTrigger === 'waiting'
          ? '回調釋放中（鷹式等待）'
          : '日線中性整理';
  const resonanceLabel =
    resonance === 'bull_resonance'
      ? '三屏多頭共振'
      : resonance === 'bear_resonance'
        ? '三屏空頭共振'
        : resonance === 'pullback_wait'
          ? '大週期多・等日線觸發'
          : '週期打架・鷹式觀望';

  const comment =
    `月 K 戰略【${monthLabel}】、週 K 戰役【${weekLabel}】、日 K 戰術【${dayLabel}】` +
    (stopPrice != null ? `；戰術結構防守參考 ${stopPrice}（嚴禁虧損中升級週期）。` : '。');

  return {
    monthTrend,
    weekState,
    dayTrigger,
    resonance,
    score,
    stopPrice,
    monthLabel,
    weekLabel,
    dayLabel,
    resonanceLabel,
    comment,
  };
}

export interface MarketRegime {
  twBelowMa20?: boolean;
  vixClose?: number | null;
}

function scoreToSignal(score: number): SignalType {
  if (score >= 65) return 'bullish';
  if (score <= 42) return 'bearish';
  return 'neutral';
}

/**
 * 前端即時 6 專科規則會診引擎：
 * 當個股（特別是使用者手動加入最愛的自選股）未進入每日排程前 15 名時，
 * 立即在手機/瀏覽器端依 6 位專科 Skill 標準算出綜合評分、支撐/壓力位與各專科評語。
 */
export function computeLocalSkillAnalysis(
  snapshot: StockSnapshot,
  newsItems: NewsItem[] = [],
  skills: SkillManifestItem[] = [],
  marketRegime?: MarketRegime,
  klineBars?: KlinePoint[]
): AiAnalysis {
  const close = snapshot.close;
  const ma20 = snapshot.ma20 ?? close;
  const ma60 = snapshot.ma60 ?? close;
  const rsi = snapshot.rsi14 ?? 50;
  const volRatio = snapshot.vol_ratio ?? 1;
  const bias20 = snapshot.bias20 ?? 0;
  const low20 = snapshot.low20 ?? Number((close * 0.94).toFixed(2));
  const high60 = snapshot.high60 ?? Number((close * 1.08).toFixed(2));

  // 1. 趨勢與動能
  let trendScore = 55;
  if (snapshot.ma_alignment === 'bullish') trendScore += 22;
  else if (snapshot.ma_alignment === 'bearish') trendScore -= 22;
  if (snapshot.breakout_20d) trendScore += 10;
  if (snapshot.macd_golden_cross) trendScore += 8;
  if (snapshot.kd_golden_cross && (snapshot.k9 ?? 50) < 45) trendScore += 8;
  trendScore = Math.max(15, Math.min(95, trendScore));
  const maText =
    snapshot.ma_alignment === 'bullish'
      ? '多頭排列'
      : snapshot.ma_alignment === 'bearish'
        ? '空頭排列'
        : '盤整整理';

  // 2. 籌碼與資金流
  let chipScore = 55;
  let chipComment = '';
  if (snapshot.market === 'TW' && snapshot.inst_total != null) {
    const inst = snapshot.inst_total;
    if (inst > 500) chipScore += 20;
    else if (inst > 0) chipScore += 10;
    else if (inst < -500) chipScore -= 20;
    if ((snapshot.trust_streak ?? 0) >= 2) chipScore += 12;
    if ((snapshot.foreign_streak ?? 0) >= 3) chipScore += 10;
    chipScore = Math.max(15, Math.min(95, chipScore));
    chipComment =
      `三大法人最新合計 ${inst > 0 ? `+${inst}` : inst} 張（外資連買/賣 ${snapshot.foreign_streak} 天、` +
      `投信連買/賣 ${snapshot.trust_streak} 天），籌碼動能${
        chipScore >= 68 ? '偏向多方吸籌' : chipScore >= 45 ? '偏向中性觀望' : '偏向保守撤出'
      }。`;
  } else {
    if (volRatio >= 1.3 && (snapshot.pct_1d ?? 0) > 0) chipScore += 18;
    else if (volRatio >= 1.5 && (snapshot.pct_1d ?? 0) < 0) chipScore -= 15;
    chipScore = Math.max(15, Math.min(95, chipScore));
    chipComment =
      `量能比為 ${volRatio.toFixed(2)} 倍（單日漲跌 ${(snapshot.pct_1d ?? 0) >= 0 ? '+' : ''}${(
        snapshot.pct_1d ?? 0
      ).toFixed(2)}%），以量價資金流判讀目前呈現${
        chipScore >= 68 ? '積極承接' : chipScore >= 45 ? '量能平穩' : '放量承壓'
      }。`;
  }

  // 3. 動態籌碼與吸籌
  let dcScore = 50;
  let dcComment = '動態籌碼數據暫缺，維持中性評估。';
  if (snapshot.chip_conc_90 != null && snapshot.winner_ratio != null) {
    const c90 = snapshot.chip_conc_90;
    const wr = snapshot.winner_ratio;
    const pen = snapshot.penetration_ratio;
    const dk = snapshot.decay_k ?? 1.0;
    const stage = snapshot.chip_stage ?? 'neutral';

    dcScore = 55;
    if (c90 < 10) dcScore += 18;
    else if (c90 <= 14) dcScore += 8;
    else if (c90 > 22) dcScore -= 10;
    if (wr >= 70 && wr <= 92 && (snapshot.pct_30d ?? 0) <= 20) dcScore += 12;
    if (pen != null && pen >= 3 && (snapshot.pct_1d ?? 0) > 0) dcScore += 12;
    if (snapshot.vwma_breakout) dcScore += 10;
    if (stage === 'distribution') dcScore -= 30;
    dcScore = Math.max(15, Math.min(95, dcScore));

    const stageLabel =
      stage === 'accumulation'
        ? '低位吸籌蓄勢'
        : stage === 'breakout'
          ? '真控盤突破觀察'
          : stage === 'distribution'
            ? '高位放量派發警戒'
            : '籌碼中性整理';
    dcComment =
      `階段判讀：${stageLabel}。衰減係數 k=${dk} 下 90% 集中度 ${c90.toFixed(1)}%、` +
      `獲利盤 ${wr.toFixed(1)}%、穿透率 ${pen != null ? pen.toFixed(2) : 'N/A'}` +
      `${snapshot.vwma_breakout ? '，並出現 VWMA(5/13/34) 粘合突破訊號。' : '。'}`;
  }

  // 4. 基本面估值
  let fundScore = 50;
  let fundComment = '目前無公開估值數據（可能為 ETF 或資料暫缺），維持中性評估。';
  if (snapshot.pe_ratio != null || snapshot.pb_ratio != null || snapshot.dividend_yield != null) {
    fundScore = 58;
    const parts: string[] = [];
    if (snapshot.pe_ratio != null) {
      parts.push(`本益比 ${snapshot.pe_ratio.toFixed(1)} 倍`);
      if (snapshot.pe_ratio > 0 && snapshot.pe_ratio <= 15) fundScore += 18;
      else if (snapshot.pe_ratio > 15 && snapshot.pe_ratio <= 25) fundScore += 8;
      else if (snapshot.pe_ratio > 40) fundScore -= 16;
    }
    if (snapshot.dividend_yield != null) {
      parts.push(`殖利率 ${snapshot.dividend_yield.toFixed(2)}%`);
      if (snapshot.dividend_yield >= 4.5) fundScore += 15;
      else if (snapshot.dividend_yield >= 2.5) fundScore += 6;
    }
    if (snapshot.pb_ratio != null) {
      parts.push(`PB ${snapshot.pb_ratio.toFixed(2)} 倍`);
      if (snapshot.pb_ratio > 0 && snapshot.pb_ratio <= 1.2) fundScore += 8;
    }
    fundScore = Math.max(15, Math.min(95, fundScore));
    fundComment = `目前${parts.join('、')}，整體估值處於${
      fundScore >= 72 ? '具安全邊際的合理偏低區' : fundScore >= 52 ? '合理區間' : '偏貴需靠動能支撐區'
    }。`;
  }

  // 5. 新聞與題材
  const newsScore = 52;
  const newsComment =
    newsItems.length > 0
      ? `收錄 ${newsItems.length} 則近期相關新聞，可點擊「籌碼・基本面」分頁確認細節，或按右上角「即時 AI 會診」由 Gemini 深度解讀。`
      : '此標的為即時本地運算，尚未抓取外部新聞；填入免費 Gemini API Key 後可隨時進行深度會診。';

  // 6. 風險控管（中性 55 起點 ＋ 支撐加分 ＋ 大盤環境濾網）
  let riskScore = 55;
  let riskNote = '';
  if (bias20 > 12) {
    riskScore -= 20;
    riskNote = `目前月線乖離達 +${bias20.toFixed(1)}%，短線偏熱勿過度追高。`;
  } else if (bias20 < -10) {
    riskScore -= 12;
    riskNote = `目前低於月線 ${bias20.toFixed(1)}%，須留意止跌確認與接刀風險。`;
  } else if (bias20 >= 0 && bias20 <= 6 && snapshot.ma_alignment !== 'bearish') {
    if (close >= ma20 && close >= ma60) {
      riskScore += 10;
      riskNote = `月線乖離 +${bias20.toFixed(1)}% 健康且站穩月季線支撐，盈虧比佳（防守參考 ${Math.min(ma20, low20).toFixed(2)}）。`;
    } else {
      riskScore += 7;
      riskNote = `月線乖離 +${bias20.toFixed(1)}% 健康且回測月線有守，防守參考 ${Math.min(ma20, low20).toFixed(2)}。`;
    }
  } else {
    riskNote = `月線乖離 ${bias20 >= 0 ? '+' : ''}${bias20.toFixed(1)}% 處於中性區間，防守參考 ${Math.min(ma20, low20).toFixed(2)}。`;
  }
  if (snapshot.ma_alignment === 'bearish') riskScore -= 15;

  const regimeWarnings: string[] = [];
  if (marketRegime?.twBelowMa20) {
    riskScore -= 10;
    regimeWarnings.push('加權跌破月線');
  }
  if (typeof marketRegime?.vixClose === 'number' && marketRegime.vixClose > 25) {
    riskScore -= 8;
    regimeWarnings.push(`VIX=${marketRegime.vixClose.toFixed(1)}>25`);
  }
  if (regimeWarnings.length > 0) {
    riskNote = `【大盤逆風警戒：${regimeWarnings.join('、')}】${riskNote}`;
  }
  riskScore = Math.max(15, Math.min(92, riskScore));

  // 7. 多週期共振（波段三屏：月 K 戰略 → 週 K 戰役 → 日 K 戰術）
  let mtfScore = snapshot.mtf_score ?? 55;
  let mtfComment = '';
  if (klineBars && klineBars.length >= 30) {
    const mtfRes = computeMultiTimeframeFromBars(klineBars);
    mtfScore = mtfRes.score;
    mtfComment = mtfRes.comment;
  } else if (snapshot.mtf_score != null) {
    const mLabel =
      snapshot.mtf_month_trend === 'bull'
        ? '多頭大潮'
        : snapshot.mtf_month_trend === 'bear'
          ? '空頭逆潮'
          : '箱體整理';
    const wLabel =
      snapshot.mtf_week_state === 'pullback_ready'
        ? '縮量良性回踩就位'
        : snapshot.mtf_week_state === 'overextended'
          ? '遠離均線追高警戒'
          : snapshot.mtf_week_state === 'weak'
            ? '週線破位偏空'
            : '週線震盪整理';
    const dLabel =
      snapshot.mtf_day_trigger === 'trigger_bull'
        ? '止跌二次確認觸發'
        : snapshot.mtf_day_trigger === 'breakdown'
          ? '日線破位走空'
          : snapshot.mtf_day_trigger === 'waiting'
            ? '回調釋放中（鷹式等待）'
            : '日線中性整理';
    mtfComment =
      `月 K 戰略【${mLabel}】、週 K 戰役【${wLabel}】、日 K 戰術【${dLabel}】` +
      (snapshot.mtf_stop_price != null
        ? `；戰術結構防守參考 ${snapshot.mtf_stop_price}（嚴禁虧損中升級週期）。`
        : '。');
  } else {
    // 舊資料尚未重跑爬蟲且未載入 K 線時，以 MA120/MA60/MA20/MA5 快速推估三屏結構
    const ma120 = snapshot.ma120 ?? ma60;
    let est = 55;
    if (close > ma60 && ma60 >= ma120 * 0.99) est += 14;
    else if (close < ma60 && ma60 < ma120) est -= 16;
    if (bias20 >= -3 && bias20 <= 5 && close >= ma60) est += 12;
    else if (bias20 > 10) est -= 8;
    else if (close < ma20 && ma20 < ma60) est -= 12;
    if ((snapshot.pct_1d ?? 0) > 0 && close >= (snapshot.ma5 ?? close) * 0.995) est += 8;
    else if ((snapshot.pct_1d ?? 0) < -1.5 && close < (snapshot.ma5 ?? close)) est -= 8;
    mtfScore = Math.max(15, Math.min(95, Math.round(est)));
    mtfComment =
      `依多均線層級（MA5/MA20/MA60/MA120）推估波段三屏結構，評分 ${mtfScore} 分；點進個股詳情可即時展開完整月／週／日三屏共振檢視。`;
  }

  const fallbackMeta: Array<{ id: string; display_name: string; weight: number }> = [
    { id: 'trend-momentum', display_name: '趨勢與動能分析師', weight: 0.2 },
    { id: 'dynamic-chip', display_name: '動態籌碼與吸籌分析師', weight: 0.18 },
    { id: 'multi-timeframe', display_name: '多週期共振分析師', weight: 0.15 },
    { id: 'chip-flow', display_name: '籌碼與資金流分析師', weight: 0.15 },
    { id: 'fundamental-value', display_name: '基本面估值分析師', weight: 0.12 },
    { id: 'risk-manager', display_name: '風險控管與綜合總評師', weight: 0.12 },
    { id: 'news-sentiment', display_name: '新聞與題材分析師', weight: 0.08 },
  ];

  const activeSkills =
    skills.length > 0
      ? skills.filter((sk) => sk.markets.includes(snapshot.market))
      : fallbackMeta;

  const byId: Record<string, [number, string]> = {
    'trend-momentum': [
      trendScore,
      `收盤 ${close}，均線呈現${maText}，RSI(14)=${rsi.toFixed(1)}、量比 ${volRatio.toFixed(2)} 倍。`,
    ],
    'dynamic-chip': [dcScore, dcComment],
    'multi-timeframe': [mtfScore, mtfComment],
    'chip-flow': [chipScore, chipComment],
    'fundamental-value': [fundScore, fundComment],
    'news-sentiment': [newsScore, newsComment],
    'risk-manager': [riskScore, riskNote],
  };

  let weightedSum = 0;
  let totalW = 0;
  const reports: SkillReport[] = activeSkills.map((sk) => {
    const [sc, cmt] = byId[sk.id] ?? [55, '依最新數據維持中性評估。'];
    const w = sk.weight || 0.15;
    weightedSum += sc * w;
    totalW += w;
    return {
      skill_id: sk.id,
      display_name: sk.display_name,
      score: sc,
      signal: scoreToSignal(sc),
      comment: cmt,
    };
  });

  const overall = totalW > 0 ? Math.round(weightedSum / totalW) : 55;
  const tags = [...(snapshot.matched_strategies || []).slice(0, 3)];
  if (snapshot.ma_alignment === 'bullish' && !tags.includes('均線多頭')) tags.push('均線多頭');
  if (snapshot.ma_alignment === 'bearish' && !tags.includes('空頭警戒')) tags.push('空頭警戒');
  if (bias20 > 12 && !tags.includes('乖離偏高')) tags.push('乖離偏高');
  if (regimeWarnings.length > 0 && !tags.includes('大盤逆風警戒')) tags.push('大盤逆風警戒');
  if (tags.length === 0) tags.push('盤整觀察');

  const supportPrice = Number((ma20 <= close ? Math.min(ma20, close) : low20).toFixed(2));
  const resistancePrice = Number(Math.max(high60, close * 1.03).toFixed(2));

  return {
    mode: 'rule_fallback',
    model: 'local-6-skills',
    overall_score: overall,
    signal: scoreToSignal(overall),
    tags: tags.slice(0, 5),
    support_price: supportPrice,
    resistance_price: resistancePrice,
    summary:
      `${snapshot.name}(${snapshot.symbol}) 本地 6 專科綜合評分 ${overall} 分。` +
      `收盤 ${close}（MA20=${ma20.toFixed(2)}、MA60=${ma60.toFixed(2)}、RSI=${rsi.toFixed(1)}），${riskNote}`,
    skill_reports: reports,
  };
}

export interface AnalystNextDayItem {
  skillId: string;
  displayName: string;
  enabled: boolean;
  weightPct: number; // 0~100
  score: number;
  direction: OutlookDirection;
  confidence: number;
  reason: string;
  isAiSource: boolean;
}

export interface WeightedNextDayForecast {
  direction: OutlookDirection;
  confidence: number;
  weightedScore: number;
  reason: string;
  upWeightPct: number;
  flatWeightPct: number;
  downWeightPct: number;
  isAiSource: boolean;
  items: AnalystNextDayItem[];
}

function scoreToDirection(score: number): OutlookDirection {
  if (score >= BULL_THRESHOLD) return 'up';
  if (score <= BEAR_THRESHOLD) return 'down';
  return 'flat';
}

function scoreToConfidence(score: number, dir: OutlookDirection): number {
  if (dir === 'up') {
    return Math.min(92, Math.max(56, Math.round(58 + (score - BULL_THRESHOLD) * 1.15)));
  }
  if (dir === 'down') {
    return Math.min(92, Math.max(56, Math.round(58 + (BEAR_THRESHOLD - score) * 1.15)));
  }
  return Math.min(72, Math.max(50, Math.round(64 - Math.abs(score - 54) * 1.1)));
}

function buildLocalReason(
  skillId: string,
  dir: OutlookDirection,
  snapshot: StockSnapshot,
  marketRegime?: MarketRegime
): string {
  const dirWord = dir === 'up' ? '偏強上攻' : dir === 'down' ? '承壓回測' : '區間震盪';
  switch (skillId) {
    case 'trend-momentum': {
      const ma =
        snapshot.ma_alignment === 'bullish'
          ? '均線多頭排列'
          : snapshot.ma_alignment === 'bearish'
            ? '均線空頭壓抑'
            : '均線糾結整理';
      const rsi = snapshot.rsi14 != null ? `RSI ${snapshot.rsi14.toFixed(0)}` : '動能中性';
      return `${ma}且 ${rsi}，明日技術動能偏向${dirWord}。`;
    }
    case 'dynamic-chip': {
      const c90 = snapshot.chip_conc_90;
      const pen = snapshot.penetration_ratio;
      if (c90 != null) {
        return `90% 集中度 ${c90.toFixed(1)}%${
          pen != null ? `、穿透率 ${pen.toFixed(1)}` : ''
        }，籌碼結構指向明日${dirWord}。`;
      }
      return `動態籌碼樣本不足，明日預期${dirWord}。`;
    }
    case 'chip-flow': {
      if (snapshot.market === 'TW' && snapshot.inst_total != null) {
        const inst = snapshot.inst_total;
        return `三大法人最新 ${inst >= 0 ? `+${inst}` : inst} 張，資金流向指向明日${dirWord}。`;
      }
      const vr = snapshot.vol_ratio ?? 1;
      return `量能比 ${vr.toFixed(2)} 倍，量價資金判讀明日${dirWord}。`;
    }
    case 'fundamental-value': {
      if (snapshot.pe_ratio != null || snapshot.dividend_yield != null) {
        const peStr = snapshot.pe_ratio != null ? `PE ${snapshot.pe_ratio.toFixed(1)}` : '';
        const dyStr =
          snapshot.dividend_yield != null ? `殖利率 ${snapshot.dividend_yield.toFixed(1)}%` : '';
        return `${[peStr, dyStr].filter(Boolean).join('、')}，估值面支撐明日${dirWord}。`;
      }
      return '無公開估值數據（ETF 或資料暫缺），明日維持中性觀望。';
    }
    case 'risk-manager': {
      const warnings: string[] = [];
      if (marketRegime?.twBelowMa20) warnings.push('加權低於月線');
      if (typeof marketRegime?.vixClose === 'number' && marketRegime.vixClose > 25) {
        warnings.push(`VIX ${marketRegime.vixClose.toFixed(1)}`);
      }
      if (warnings.length > 0) {
        return `大盤逆風警戒（${warnings.join('、')}），明日風控傾向保守${dir === 'down' ? '看跌' : '觀望'}。`;
      }
      const b20 = snapshot.bias20 ?? 0;
      return `月線乖離 ${b20 >= 0 ? '+' : ''}${b20.toFixed(1)}%，依支撐壓力結構明日預期${dirWord}。`;
    }
    case 'news-sentiment':
      return '依近期消息與題材熱度判讀，明日情緒面偏向中性震盪。';
    case 'multi-timeframe':
      return `依月／週／日三屏多週期嵌套共振判讀，明日偏向${dirWord}（嚴守小週期結構防守）。`;
    default:
      return `依最新量化指標評估，明日走勢偏向${dirWord}。`;
  }
}

/**
 * 依據目前分析師報告、使用者啟用狀態與權重設定，即時產出：
 * 1. 每位分析師獨立的明日多空預測（含未啟用分析師之 0% 權重參考）
 * 2. 套用目前權重設定後的加權綜合明日預測與多空力道占比
 */
export function computeWeightedNextDayForecast(
  rawAnalysis: AiAnalysis,
  snapshot: StockSnapshot,
  effectiveWeights: Record<string, number>,
  allSkills: SkillManifestItem[],
  marketRegime?: MarketRegime,
  klineBars?: KlinePoint[]
): WeightedNextDayForecast {
  const localBaseline = computeLocalSkillAnalysis(snapshot, [], allSkills, marketRegime, klineBars);
  const reportById = new Map<string, SkillReport>();
  for (const r of localBaseline.skill_reports) {
    reportById.set(r.skill_id, r);
  }
  for (const r of rawAnalysis.skill_reports) {
    reportById.set(r.skill_id, r);
  }

  const catalog =
    allSkills.length > 0
      ? allSkills.filter((sk) => sk.markets.includes(snapshot.market))
      : localBaseline.skill_reports.map((r) => ({
          id: r.skill_id,
          display_name: r.display_name,
        }));

  const isGeminiMode =
    rawAnalysis.mode === 'live_gemini' ||
    rawAnalysis.mode === 'live_openai' ||
    rawAnalysis.mode === 'gemini_agent';

  const items: AnalystNextDayItem[] = catalog.map((sk) => {
    const rep = reportById.get(sk.id);
    const score = rep?.score ?? 52;
    const weight = effectiveWeights[sk.id] ?? 0;
    const enabled = sk.id in effectiveWeights && weight > 0;
    const aiOutlook: NextDayOutlook | undefined = rep?.next_day_outlook;

    if (aiOutlook) {
      return {
        skillId: sk.id,
        displayName: sk.display_name,
        enabled,
        weightPct: enabled ? Math.round(weight * 100) : 0,
        score,
        direction: aiOutlook.direction,
        confidence: Math.min(95, Math.max(50, Math.round(aiOutlook.confidence))),
        reason: aiOutlook.reason,
        isAiSource: true,
      };
    }

    const direction = scoreToDirection(score);
    const confidence = scoreToConfidence(score, direction);
    return {
      skillId: sk.id,
      displayName: sk.display_name,
      enabled,
      weightPct: enabled ? Math.round(weight * 100) : 0,
      score,
      direction,
      confidence,
      reason: buildLocalReason(sk.id, direction, snapshot, marketRegime),
      isAiSource: false,
    };
  });

  // 已啟用排前面（依權重由高到低），未啟用排後面供灰階參考
  items.sort((a, b) => {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    return b.weightPct - a.weightPct;
  });

  const activeItems = items.filter((it) => it.enabled);
  let wSum = 0;
  let scoreSum = 0;
  let upW = 0;
  let flatW = 0;
  let downW = 0;

  for (const it of activeItems) {
    const w = effectiveWeights[it.skillId] ?? 0;
    wSum += w;
    scoreSum += it.score * w;
    if (it.direction === 'up') upW += w;
    else if (it.direction === 'down') downW += w;
    else flatW += w;
  }

  const weightedScore = wSum > 0 ? Math.round(scoreSum / wSum) : rawAnalysis.overall_score;
  const upWeightPct = wSum > 0 ? Math.round((upW / wSum) * 100) : 0;
  const downWeightPct = wSum > 0 ? Math.round((downW / wSum) * 100) : 0;
  const flatWeightPct = Math.max(0, 100 - upWeightPct - downWeightPct);

  const direction = scoreToDirection(weightedScore);

  // 信心度結合：加權分數偏離度 ＋ 分析師方向共識度
  const dominantShare =
    direction === 'up' ? upWeightPct : direction === 'down' ? downWeightPct : flatWeightPct;
  const baseConf = scoreToConfidence(weightedScore, direction);
  const consensusAdjust = Math.round((dominantShare - 50) * 0.18);
  const confidence = Math.min(95, Math.max(50, baseConf + consensusAdjust));

  const aiOverall = isGeminiMode ? rawAnalysis.next_day_outlook : undefined;
  const upCount = activeItems.filter((x) => x.direction === 'up').length;
  const flatCount = activeItems.filter((x) => x.direction === 'flat').length;
  const downCount = activeItems.filter((x) => x.direction === 'down').length;

  const fallbackReason =
    aiOverall?.reason ||
    (direction === 'up'
      ? `加權評分 ${weightedScore} 分（看漲權重 ${upWeightPct}%；${upCount} 漲 / ${flatCount} 震盪 / ${downCount} 跌），偏多力道佔優，明日看漲。`
      : direction === 'down'
        ? `加權評分 ${weightedScore} 分（看跌權重 ${downWeightPct}%；${upCount} 漲 / ${flatCount} 震盪 / ${downCount} 跌），空方與風控壓力偏重，明日看跌。`
        : `加權評分 ${weightedScore} 分（${upCount} 漲 / ${flatCount} 震盪 / ${downCount} 跌），多空力道尚未拉開，明日傾向區間震盪整理。`);

  return {
    direction,
    confidence: aiOverall ? Math.min(95, Math.max(50, Math.round((aiOverall.confidence + confidence) / 2))) : confidence,
    weightedScore,
    reason: fallbackReason,
    upWeightPct,
    flatWeightPct,
    downWeightPct,
    isAiSource: Boolean(aiOverall) || activeItems.some((x) => x.isAiSource),
    items,
  };
}
