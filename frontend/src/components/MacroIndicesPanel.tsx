import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Layers, Star, TrendingUp } from 'lucide-react';
import type { MarketIndexSummary, StockSnapshot } from '../types';
import { getSemanticColors } from '../utils/colorScheme';
import { computeMarketBreadth, computeSectorRotation } from '../utils/marketAnalytics';

/** 20 日迷你走勢折線（Sparkline，支援淡色面積陰影） */
export function MiniSparkline({
  values,
  isUp,
  colorConvention,
  width = 44,
  height = 18,
  filled = false,
}: {
  values: number[];
  isUp: boolean;
  colorConvention: 'tw' | 'us';
  width?: number;
  height?: number;
  filled?: boolean;
}) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const padY = 2.5;
  const coords = values.map((v, i) => {
    const x = (i / (values.length - 1)) * width;
    const y = height - ((v - min) / span) * (height - padY * 2) - padY;
    return [Number(x.toFixed(1)), Number(y.toFixed(1))] as const;
  });
  const points = coords.map(([x, y]) => `${x},${y}`).join(' ');
  const areaPoints = `0,${height} ${points} ${width},${height}`;
  const stroke =
    colorConvention === 'tw'
      ? isUp
        ? 'var(--up-tw)'
        : 'var(--down-tw)'
      : isUp
        ? 'var(--down-tw)'
        : 'var(--up-tw)';

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0 overflow-visible"
    >
      {filled && <polygon points={areaPoints} fill={stroke} fillOpacity="0.14" />}
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

export type MacroPanelTab = 'indices' | 'us_leaders' | 'sectors';

interface MacroIndicesPanelProps {
  indices: MarketIndexSummary[];
  usLeaders: StockSnapshot[];
  allStocks: StockSnapshot[];
  marketBias: 'long' | 'short';
  macroPanelTab: MacroPanelTab;
  indicesExpanded: boolean;
  colorConvention: 'tw' | 'us';
  watchlist: string[];
  onChangePanelTab: (next: MacroPanelTab) => void;
  onToggleExpanded: () => void;
  onSelectIndex: (idx: MarketIndexSummary) => void;
  onSelectStock: (s: StockSnapshot) => void;
  onSelectSector: (sector: string) => void;
  onToggleWatch: (s: StockSnapshot) => void;
  formatPctClass: (pct: number | null | undefined) => string;
}

export function MacroIndicesPanel({
  indices,
  usLeaders,
  allStocks,
  marketBias,
  macroPanelTab,
  indicesExpanded,
  colorConvention,
  watchlist,
  onChangePanelTab,
  onToggleExpanded,
  onSelectIndex,
  onSelectStock,
  onSelectSector,
  onToggleWatch,
  formatPctClass,
}: MacroIndicesPanelProps) {
  const [sectorPeriod, setSectorPeriod] = useState<'1d' | '20d'>('1d');
  const sem = getSemanticColors(colorConvention);

  const sectorStats = useMemo(
    () => computeSectorRotation(allStocks, sectorPeriod, marketBias, 6),
    [allStocks, sectorPeriod, marketBias]
  );
  const breadth = useMemo(() => computeMarketBreadth(allStocks), [allStocks]);

  if (indices.length === 0 && usLeaders.length === 0 && sectorStats.length === 0) return null;

  return (
    <div className="th-surface rounded-2xl border p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="th-subtle inline-flex max-w-full rounded-xl border p-1 text-xs">
            <button
              type="button"
              onClick={() => onChangePanelTab('indices')}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold whitespace-nowrap transition sm:gap-1.5 sm:px-3 ${
                macroPanelTab === 'indices' ? 'th-accent-btn' : 'th-text-sub'
              }`}
            >
              <TrendingUp className="hidden h-3.5 w-3.5 sm:inline" />
              關鍵指數 ({indices.length})
            </button>
            <button
              type="button"
              onClick={() => onChangePanelTab('us_leaders')}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold whitespace-nowrap transition sm:gap-1.5 sm:px-3 ${
                macroPanelTab === 'us_leaders' ? 'th-accent-btn' : 'th-text-sub'
              }`}
            >
              美股龍頭 ({usLeaders.length})
            </button>
            <button
              type="button"
              onClick={() => onChangePanelTab('sectors')}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold whitespace-nowrap transition sm:gap-1.5 sm:px-3 ${
                macroPanelTab === 'sectors' ? 'th-accent-btn' : 'th-text-sub'
              }`}
            >
              <Layers className="hidden h-3.5 w-3.5 sm:inline" />
              族群輪動
            </button>
          </div>
          <span className="th-text-muted hidden text-[0.75rem] sm:inline">
            {macroPanelTab === 'indices'
              ? '點擊卡片查看近 3 年 K 線'
              : macroPanelTab === 'us_leaders'
                ? 'AI / 半導體前 10 大連動指標股，點擊看完整看盤'
                : marketBias === 'short'
                  ? '空方視角：依弱勢族群優先排序，點擊直達該族群個股篩選'
                  : '多方視角：依強勢主流族群優先排序，點擊直達該族群個股篩選'}
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleExpanded}
          className="th-subtle th-text-sub inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[0.75rem] font-medium transition hover:opacity-85"
        >
          {indicesExpanded ? (
            <>
              收合 <ChevronUp className="h-3.5 w-3.5" />
            </>
          ) : (
            <>
              展開 <ChevronDown className="h-3.5 w-3.5" />
            </>
          )}
        </button>
      </div>

      {indicesExpanded && macroPanelTab === 'indices' && (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-2.5 lg:grid-cols-5">
          {indices.map((idx) => (
            <button
              key={idx.id}
              type="button"
              onClick={() => onSelectIndex(idx)}
              className="th-subtle th-surface-hover flex min-w-0 flex-col justify-between gap-1 rounded-xl border px-2.5 py-2 text-left transition sm:px-3 sm:py-2.5"
            >
              <div className="th-text-muted truncate text-[0.75rem] font-medium">{idx.name}</div>
              <div className="th-text truncate font-mono text-sm font-bold">
                {idx.close.toLocaleString()}
                {idx.unit}
              </div>
              <div className="flex items-center justify-between gap-1.5">
                <span
                  className={`font-mono text-[0.75rem] font-semibold whitespace-nowrap ${formatPctClass(idx.pct_1d)}`}
                >
                  {idx.pct_1d >= 0 ? `+${idx.pct_1d.toFixed(2)}%` : `${idx.pct_1d.toFixed(2)}%`}
                </span>
                <MiniSparkline
                  values={idx.sparkline}
                  isUp={idx.pct_1d >= 0}
                  colorConvention={colorConvention}
                  width={40}
                  height={16}
                />
              </div>
            </button>
          ))}
        </div>
      )}

      {indicesExpanded && macroPanelTab === 'us_leaders' && (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-2.5 lg:grid-cols-5">
          {usLeaders.map((us) => {
            const pct = us.pct_1d ?? 0;
            const key = `${us.market}_${us.symbol}`;
            const watched = watchlist.includes(key);
            return (
              <div
                key={key}
                onClick={() => onSelectStock(us)}
                className="th-subtle th-surface-hover flex min-w-0 cursor-pointer flex-col justify-between gap-1 rounded-xl border px-2.5 py-2 text-left transition sm:px-3 sm:py-2.5"
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex min-w-0 items-center gap-1">
                    <span className="th-text shrink-0 font-mono text-xs font-bold">
                      {us.symbol}
                    </span>
                    <span className="th-text-muted truncate text-[0.6875rem]">{us.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleWatch(us);
                    }}
                    className="th-text-muted shrink-0 p-0.5 hover:text-amber-500"
                    title={watched ? '移出自選股' : '加入自選股'}
                  >
                    <Star
                      className="h-3.5 w-3.5"
                      fill={watched ? '#f59e0b' : 'none'}
                      color={watched ? '#f59e0b' : 'currentColor'}
                    />
                  </button>
                </div>
                <div className="th-text truncate font-mono text-sm font-bold">{us.close}</div>
                <div className="flex items-center justify-between gap-1.5">
                  <span
                    className={`font-mono text-[0.75rem] font-semibold whitespace-nowrap ${formatPctClass(us.pct_1d)}`}
                  >
                    {pct >= 0 ? `+${pct.toFixed(2)}%` : `${pct.toFixed(2)}%`}
                  </span>
                  {us.sparkline && us.sparkline.length >= 2 && (
                    <MiniSparkline
                      values={us.sparkline}
                      isUp={(us.pct_20d ?? 0) >= 0}
                      colorConvention={colorConvention}
                      width={40}
                      height={16}
                      filled
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {indicesExpanded && macroPanelTab === 'sectors' && (
        <div className="mt-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="th-text-sub">
              {marketBias === 'short' ? '台股弱勢領跌族群 Top 6' : '台股強勢領漲族群 Top 6'}
            </span>
            <div className="th-subtle inline-flex rounded-lg border p-0.5 text-[0.75rem]">
              <button
                type="button"
                onClick={() => setSectorPeriod('1d')}
                className={`rounded-md px-2 py-0.5 font-medium transition ${
                  sectorPeriod === '1d' ? 'th-accent-btn' : 'th-text-sub'
                }`}
              >
                今日漲跌
              </button>
              <button
                type="button"
                onClick={() => setSectorPeriod('20d')}
                className={`rounded-md px-2 py-0.5 font-medium transition ${
                  sectorPeriod === '20d' ? 'th-accent-btn' : 'th-text-sub'
                }`}
              >
                近 20 日
              </button>
            </div>
          </div>

          {sectorStats.length === 0 ? (
            <div className="th-subtle th-text-muted rounded-xl border p-4 text-center text-xs">
              尚無足夠台股產業族群資料。
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-2.5">
              {sectorStats.map((sec) => {
                const mainPct = sectorPeriod === '20d' ? sec.avgPct20d : sec.avgPct1d;
                return (
                  <button
                    key={sec.sector}
                    type="button"
                    onClick={() => onSelectSector(sec.sector)}
                    className="th-subtle th-surface-hover flex min-w-0 flex-col justify-between gap-1.5 rounded-xl border px-3 py-2.5 text-left transition"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="th-text truncate text-xs font-bold">{sec.sector}</span>
                      <span className="th-text-muted shrink-0 font-mono text-[0.6875rem]">
                        {sec.count}檔
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between gap-1.5">
                      <span
                        className={`font-mono text-sm font-bold whitespace-nowrap ${formatPctClass(mainPct)}`}
                      >
                        {mainPct >= 0 ? `+${mainPct.toFixed(2)}%` : `${mainPct.toFixed(2)}%`}
                      </span>
                      <span className="th-text-muted font-mono text-[0.6875rem] whitespace-nowrap">
                        漲家 {sec.upRatioPct}%
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 text-[0.6875rem]">
                      <span
                        className={`truncate font-mono ${
                          sec.instTotal > 0
                            ? sem.posText
                            : sec.instTotal < 0
                              ? sem.negText
                              : 'th-text-muted'
                        }`}
                      >
                        法人 {sec.instTotal > 0 ? `+${sec.instTotal}` : sec.instTotal}張
                      </span>
                      {sec.topStock && (
                        <span className="th-text-sub truncate">
                          {sec.topStock.name}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 台股全市場廣度條（騰落家數比 ＋ 三大法人總買賣超，一眼判別普漲或拉積盤） */}
      {indicesExpanded && breadth && (
        <div className="th-border mt-3 border-t pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[0.75rem]">
            <div className="flex flex-wrap items-center gap-2 font-mono">
              <span className="th-text-muted font-sans font-medium">台股廣度</span>
              <span className={`font-semibold ${sem.posText}`}>
                漲 {breadth.upCount} ({breadth.upPct}%)
              </span>
              <span className="th-text-muted">平 {breadth.flatCount}</span>
              <span className={`font-semibold ${sem.negText}`}>
                跌 {breadth.downCount} ({breadth.downPct}%)
              </span>
            </div>
            <span
              className={`font-mono font-semibold ${
                breadth.instNetTotal > 0
                  ? sem.posText
                  : breadth.instNetTotal < 0
                    ? sem.negText
                    : 'th-text-muted'
              }`}
              title="全市場收錄台股之三大法人合計淨買賣超張數"
            >
              市場法人 {breadth.instNetTotal > 0 ? `+${breadth.instNetTotal.toLocaleString()}` : breadth.instNetTotal.toLocaleString()}張
            </span>
          </div>
          <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-500/20">
            <div
              className={`${sem.posBg} transition-all`}
              style={{ width: `${breadth.upPct}%` }}
              title={`上漲 ${breadth.upCount} 家`}
            />
            <div
              className="bg-slate-400/40 transition-all"
              style={{ width: `${Math.max(0, 100 - breadth.upPct - breadth.downPct)}%` }}
              title={`平盤 ${breadth.flatCount} 家`}
            />
            <div
              className={`${sem.negBg} transition-all`}
              style={{ width: `${breadth.downPct}%` }}
              title={`下跌 ${breadth.downCount} 家`}
            />
          </div>
        </div>
      )}
    </div>
  );
}
