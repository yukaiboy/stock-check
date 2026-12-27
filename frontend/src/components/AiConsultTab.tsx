import { useState } from 'react';
import {
  Activity,
  Bot,
  Check,
  Compass,
  Copy,
  Loader2,
  Minus,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  AiAnalysis,
  OutlookDirection,
  SkillManifestItem,
  StockSnapshot,
} from '../types';
import type { SemanticPalette } from '../utils/colorScheme';
import type {
  MultiTimeframeResult,
  WeightedNextDayForecast,
} from '../utils/localAnalysis';
import { formatAiConsultSummary } from '../utils/marketAnalytics';
import { InfoTooltip } from './InfoTooltip';

function signalBadge(signal: string, sem: SemanticPalette) {
  if (signal === 'bullish') {
    return { label: '偏多關注', cls: sem.posBadge };
  }
  if (signal === 'bearish') {
    return { label: '偏空警戒', cls: sem.negBadge };
  }
  return { label: '中性觀望', cls: sem.warnBadge };
}

function outlookStyle(dir: OutlookDirection, sem: SemanticPalette) {
  if (dir === 'up') {
    return {
      label: '看漲',
      fullLabel: '明日看漲',
      badgeCls: sem.posBadge,
      barCls: sem.posBg,
      textCls: sem.posText,
      Icon: TrendingUp,
    };
  }
  if (dir === 'down') {
    return {
      label: '看跌',
      fullLabel: '明日看跌',
      badgeCls: sem.negBadge,
      barCls: sem.negBg,
      textCls: sem.negText,
      Icon: TrendingDown,
    };
  }
  return {
    label: '震盪',
    fullLabel: '明日震盪',
    badgeCls: sem.warnBadge,
    barCls: sem.warnBg,
    textCls: sem.warnText,
    Icon: Minus,
  };
}

interface AiConsultTabProps {
  snap: StockSnapshot;
  skills: SkillManifestItem[];
  selectedSkillIds: string[];
  onToggleSkill: (id: string) => void;
  activeAnalysis: AiAnalysis | null;
  mtfResult: MultiTimeframeResult | null;
  nextDayForecast: WeightedNextDayForecast | null;
  weightModeLabel: string;
  isShortMode: boolean;
  runningAi: boolean;
  aiError: string | null;
  onRunLiveAi: () => void;
  sem: SemanticPalette;
}

/**
 * 個股詳情「多專科 Agent Skill 會診」分頁：
 * 整合多週期三屏共振、分析師明日多空預測看板、7 位專科報告、即時 AI 會診與一鍵複製會診摘要。
 */
export function AiConsultTab({
  snap,
  skills,
  selectedSkillIds,
  onToggleSkill,
  activeAnalysis,
  mtfResult,
  nextDayForecast,
  weightModeLabel,
  isShortMode,
  runningAi,
  aiError,
  onRunLiveAi,
  sem,
}: AiConsultTabProps) {
  const [copiedSummary, setCopiedSummary] = useState(false);

  const handleCopySummary = async () => {
    if (!activeAnalysis) return;
    const text = formatAiConsultSummary({
      snap,
      analysis: activeAnalysis,
      forecast: nextDayForecast,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // 忽略剪貼簿權限錯誤
    }
  };

  return (
    <div className="space-y-4">
      <div className="th-surface rounded-2xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bot className="h-5 w-5 text-[var(--accent)]" />
            <h3 className="th-text text-sm font-bold">多專科 Agent Skill 會診面板</h3>
            {activeAnalysis && (
              <span className="th-subtle th-text-sub rounded border px-2 py-0.5 text-[0.6875rem]">
                {activeAnalysis.mode === 'live_gemini' || activeAnalysis.mode === 'live_openai'
                  ? `即時 AI (${activeAnalysis.model})`
                  : activeAnalysis.mode === 'gemini_agent'
                    ? `每日排程 AI (${activeAnalysis.model})`
                    : activeAnalysis.model === 'local-6-skills'
                      ? '自選即時 7 專科會診'
                      : '規則引擎評估'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {activeAnalysis && (
              <button
                type="button"
                onClick={handleCopySummary}
                className="th-subtle th-text-sub inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:opacity-85"
                title="一鍵複製完整會診摘要與明日預測"
              >
                {copiedSummary ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    <span className="text-emerald-400">已複製</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>複製摘要</span>
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onRunLiveAi}
              disabled={runningAi}
              className="th-accent-btn inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-50"
            >
              {runningAi ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {runningAi ? '會診中...' : '即時 AI 會診'}
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {skills.map((sk) => {
            const checked = selectedSkillIds.includes(sk.id);
            return (
              <button
                key={sk.id}
                type="button"
                onClick={() => onToggleSkill(sk.id)}
                className={`rounded-full border px-2.5 py-1 text-[0.75rem] font-medium transition ${
                  checked ? 'th-accent-soft' : 'th-subtle th-text-muted'
                }`}
              >
                {checked ? '✓ ' : '+ '}
                {sk.display_name}
              </button>
            );
          })}
        </div>

        {aiError && (
          <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {aiError}
          </div>
        )}

        {activeAnalysis ? (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-950/70 p-3">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-sky-500/15 font-mono text-xl font-bold text-sky-300">
                  {isShortMode
                    ? Math.max(0, Math.min(100, 100 - activeAnalysis.overall_score))
                    : activeAnalysis.overall_score}
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    {isShortMode && (
                      <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[0.75rem] font-semibold text-emerald-300">
                        空方契合度（原分 {activeAnalysis.overall_score}）
                      </span>
                    )}
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[0.75rem] font-medium ${
                        signalBadge(activeAnalysis.signal, sem).cls
                      }`}
                    >
                      {signalBadge(activeAnalysis.signal, sem).label}
                    </span>
                    <span className="text-xs text-slate-400">
                      支撐{' '}
                      <strong className="font-mono text-emerald-300">
                        {activeAnalysis.support_price}
                      </strong>
                      {' / '}壓力{' '}
                      <strong className="font-mono text-amber-300">
                        {activeAnalysis.resistance_price}
                      </strong>
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {activeAnalysis.tags.map((t) => (
                      <span
                        key={t}
                        className="rounded bg-slate-800 px-1.5 py-0.5 text-[0.6875rem] text-slate-300"
                      >
                        #{t}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* 波段三屏多週期嵌套（月 K 戰略 → 週 K 戰役 → 日 K 戰術）三燈號儀表板 */}
            {mtfResult && (
              <div className="th-subtle rounded-2xl border p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="th-text flex items-center gap-1.5 text-xs font-bold">
                    <Activity className="h-4 w-4 text-[var(--accent)]" />
                    <span>多週期三屏共振（月 K → 週 K → 日 K）</span>
                    <InfoTooltip
                      title="多週期三屏嵌套系統"
                      meaning="大週期借空間、小週期控風險：月 K 定大趨勢、週 K 等縮量良性回踩、日 K 見證止跌二次確認。"
                      guide="怎麼看：三燈全綠為最高盈虧比共振點；月週偏多但日線未企穩屬「鷹式等待」；嚴禁在虧損中升級週期硬扛。"
                      align="left"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[0.6875rem]">
                    <span
                      className={`rounded-full border px-2 py-0.5 font-semibold ${
                        mtfResult.resonance === 'bull_resonance'
                          ? sem.posBadge
                          : mtfResult.resonance === 'bear_resonance'
                            ? sem.negBadge
                            : sem.warnBadge
                      }`}
                    >
                      {mtfResult.resonanceLabel} ({mtfResult.score} 分)
                    </span>
                    {mtfResult.stopPrice != null && (
                      <span className="th-text-muted font-mono">
                        戰術防守 {mtfResult.stopPrice}
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {[
                    {
                      layer: '戰略層・月 K',
                      val: mtfResult.monthLabel,
                      tone:
                        mtfResult.monthTrend === 'bull'
                          ? 'good'
                          : mtfResult.monthTrend === 'bear'
                            ? 'bad'
                            : 'warn',
                    },
                    {
                      layer: '戰役層・週 K',
                      val: mtfResult.weekLabel,
                      tone:
                        mtfResult.weekState === 'pullback_ready'
                          ? 'good'
                          : mtfResult.weekState === 'weak'
                            ? 'bad'
                            : 'warn',
                    },
                    {
                      layer: '戰術層・日 K',
                      val: mtfResult.dayLabel,
                      tone:
                        mtfResult.dayTrigger === 'trigger_bull'
                          ? 'good'
                          : mtfResult.dayTrigger === 'breakdown'
                            ? 'bad'
                            : 'warn',
                    },
                  ].map((cell) => {
                    const dot =
                      cell.tone === 'good'
                        ? sem.posBg
                        : cell.tone === 'bad'
                          ? sem.negBg
                          : sem.warnBg;
                    const valCls =
                      cell.tone === 'good'
                        ? sem.posText
                        : cell.tone === 'bad'
                          ? sem.negText
                          : sem.warnText;
                    return (
                      <div
                        key={cell.layer}
                        className="th-surface flex items-center justify-between rounded-xl border px-3 py-2"
                      >
                        <span className="th-text-muted text-[0.75rem]">{cell.layer}</span>
                        <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${valCls}`}>
                          <span className={`h-2 w-2 rounded-full ${dot}`} />
                          {cell.val}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 分析師明日多空預測看板（權重加權總結論 ＋ 所有分析師獨立預測） */}
            {nextDayForecast && (() => {
              const mainStyle = outlookStyle(nextDayForecast.direction, sem);
              const MainIcon = mainStyle.Icon;
              const upBarCls = outlookStyle('up', sem).barCls;
              const downBarCls = outlookStyle('down', sem).barCls;
              const upTextCls = outlookStyle('up', sem).textCls;
              const downTextCls = outlookStyle('down', sem).textCls;

              return (
                <div className="th-subtle rounded-2xl border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="th-text flex items-center gap-1.5 text-sm font-bold">
                      <Compass className="h-4 w-4 text-[var(--accent)]" />
                      <span>分析師明日多空預測</span>
                      <InfoTooltip
                        title="分析師明日多空預測"
                        meaning="依 7 位專科分析師各自評分（≥65 看漲、≤42 看跌、43～64 震盪）或 Gemini 即時 AI 判讀，推演下一個交易日多空傾向。"
                        guide="怎麼看：上方「權重加權預測」會即時連動你的權重模式與啟用清單；下方並列每位分析師獨立觀點，未啟用者以灰階 0% 權重供參考。"
                        align="left"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem]">
                      <span className="th-accent-soft rounded-md border px-2 py-0.5 font-medium">
                        {weightModeLabel}
                      </span>
                      <span className="th-surface th-text-muted rounded-md border px-2 py-0.5">
                        {nextDayForecast.isAiSource ? 'Gemini AI 預判' : '本地即時運算'}
                      </span>
                    </div>
                  </div>

                  <div className="th-surface mt-3 rounded-xl border p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm font-bold ${mainStyle.badgeCls}`}
                        >
                          <MainIcon className="h-4 w-4" />
                          {mainStyle.fullLabel}
                        </span>
                        <span className="th-text font-mono text-xs font-semibold">
                          信心度{' '}
                          <strong className={`text-sm ${mainStyle.textCls}`}>
                            {nextDayForecast.confidence}%
                          </strong>
                        </span>
                        <span className="th-text-muted font-mono text-[0.75rem]">
                          加權總分 {nextDayForecast.weightedScore}
                        </span>
                      </div>
                    </div>

                    <p className="th-text-sub mt-2 text-xs leading-relaxed">
                      {nextDayForecast.reason}
                    </p>

                    <div className="mt-3">
                      <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-500/15">
                        {nextDayForecast.upWeightPct > 0 && (
                          <div
                            className={`${upBarCls} transition-all`}
                            style={{ width: `${nextDayForecast.upWeightPct}%` }}
                            title={`看漲權重 ${nextDayForecast.upWeightPct}%`}
                          />
                        )}
                        {nextDayForecast.flatWeightPct > 0 && (
                          <div
                            className="bg-amber-500/80 transition-all"
                            style={{ width: `${nextDayForecast.flatWeightPct}%` }}
                            title={`震盪權重 ${nextDayForecast.flatWeightPct}%`}
                          />
                        )}
                        {nextDayForecast.downWeightPct > 0 && (
                          <div
                            className={`${downBarCls} transition-all`}
                            style={{ width: `${nextDayForecast.downWeightPct}%` }}
                            title={`看跌權重 ${nextDayForecast.downWeightPct}%`}
                          />
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[0.6875rem]">
                        <span className={upTextCls}>
                          看漲權重 {nextDayForecast.upWeightPct}%
                        </span>
                        <span className="text-amber-400">
                          震盪權重 {nextDayForecast.flatWeightPct}%
                        </span>
                        <span className={downTextCls}>
                          看跌權重 {nextDayForecast.downWeightPct}%
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {nextDayForecast.items.map((item) => {
                      const st = outlookStyle(item.direction, sem);
                      const DirIcon = st.Icon;
                      return (
                        <div
                          key={item.skillId}
                          className={`th-surface rounded-xl border p-2.5 transition ${
                            item.enabled ? '' : 'opacity-55 grayscale-[35%]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="min-w-0">
                              <div className="th-text truncate text-xs font-semibold">
                                {item.displayName}
                              </div>
                              <div className="th-text-muted mt-0.5 font-mono text-[0.6875rem]">
                                {item.enabled
                                  ? `權重 ${item.weightPct}% ・ ${item.score} 分`
                                  : `權重 0%（未計入）・ ${item.score} 分`}
                              </div>
                            </div>
                            <div className="flex shrink-0 flex-col items-end gap-0.5">
                              <span
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[0.75rem] font-bold ${st.badgeCls}`}
                              >
                                <DirIcon className="h-3 w-3" />
                                {st.label}
                              </span>
                              <span className="th-text-muted font-mono text-[0.6875rem]">
                                信心 {item.confidence}%
                              </span>
                            </div>
                          </div>
                          <p className="th-text-sub mt-1.5 text-[0.75rem] leading-relaxed">
                            {item.reason}
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  <div className="th-text-muted mt-2.5 text-[0.6875rem]">
                    ※ 明日預測僅為量化指標與 AI 模型之推演參考，不構成任何投資建議。
                  </div>
                </div>
              );
            })()}

            <p className="th-text text-sm leading-relaxed">{activeAnalysis.summary}</p>

            <div className="grid gap-2.5 sm:grid-cols-2">
              {activeAnalysis.skill_reports.map((rep) => {
                const badge = signalBadge(rep.signal, sem);
                return (
                  <div key={rep.skill_id} className="th-subtle rounded-xl border p-3">
                    <div className="flex items-center justify-between">
                      <span className="th-text text-xs font-semibold">{rep.display_name}</span>
                      <span className={`rounded border px-1.5 py-0.5 text-[0.6875rem] ${badge.cls}`}>
                        {rep.score} 分
                      </span>
                    </div>
                    <p className="th-text-sub mt-2 text-xs leading-relaxed">{rep.comment}</p>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="mt-4 rounded-xl border border-dashed border-slate-700 p-5 text-center text-xs text-slate-400">
            此標的今日未進入排程精選前 15 名。只要至「設定 & Skills」填寫 Gemini 或 OpenAI 相容 API Key，即可點擊右上角「即時 AI 會診」！
          </div>
        )}
      </div>
    </div>
  );
}
