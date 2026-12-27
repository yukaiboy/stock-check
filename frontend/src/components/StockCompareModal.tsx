import { useEffect, useMemo, useState } from 'react';
import { Loader2, Scale, Star, Trash2, X } from 'lucide-react';
import type { KlinePoint, StockDetailData, StockSnapshot } from '../types';
import { getSemanticColors } from '../utils/colorScheme';
import {
  buildNormalizedReturnSeries,
  computeCorrelationMatrix,
} from '../utils/marketAnalytics';

const LINE_COLORS = ['#f59e0b', '#38bdf8', '#f43f5e', '#10b981'];

interface StockCompareModalProps {
  stocks: StockSnapshot[];
  watchlist: string[];
  colorConvention: 'tw' | 'us';
  getDisplayScore: (s: StockSnapshot) => number;
  formatPctClass: (pct: number | null | undefined) => string;
  onRemoveStock: (key: string) => void;
  onOpenStock: (s: StockSnapshot) => void;
  onToggleWatch: (s: StockSnapshot) => void;
  onClose: () => void;
}

/**
 * 多股並排 PK 比較視窗（2～4 檔橫向對照，自動高亮每一項指標的最優標的）
 */
export function StockCompareModal({
  stocks,
  watchlist,
  colorConvention,
  getDisplayScore,
  formatPctClass,
  onRemoveStock,
  onOpenStock,
  onToggleWatch,
  onClose,
}: StockCompareModalProps) {
  const sem = getSemanticColors(colorConvention);
  const [chartDays, setChartDays] = useState<20 | 60 | 120>(60);
  const [klineByKey, setKlineByKey] = useState<Record<string, KlinePoint[]>>({});
  const [loadingChart, setLoadingChart] = useState(false);

  const stockKeysStr = stocks.map((s) => `${s.market}_${s.symbol}`).join(',');

  useEffect(() => {
    let active = true;
    const keysToFetch = stocks
      .map((s) => `${s.market}_${s.symbol}`)
      .filter((k) => !klineByKey[k]);
    if (keysToFetch.length === 0) return;
    setLoadingChart(true);
    Promise.all(
      keysToFetch.map((k) =>
        fetch(`./data/kline/${k}.json`)
          .then((r) => (r.ok ? (r.json() as Promise<StockDetailData>) : null))
          .then((d) => [k, d?.kline || []] as const)
          .catch(() => [k, [] as KlinePoint[]] as const)
      )
    )
      .then((entries) => {
        if (!active) return;
        setKlineByKey((prev) => {
          const next = { ...prev };
          for (const [k, bars] of entries) {
            if (bars.length > 0) next[k] = bars;
          }
          return next;
        });
      })
      .finally(() => {
        if (active) setLoadingChart(false);
      });
    return () => {
      active = false;
    };
  }, [stockKeysStr]);

  const normalizedSeries = useMemo(
    () =>
      buildNormalizedReturnSeries(
        klineByKey,
        stocks.map((s) => `${s.market}_${s.symbol}`),
        chartDays
      ),
    [klineByKey, stocks, chartDays]
  );

  const corrMatrix = useMemo(
    () =>
      computeCorrelationMatrix(
        klineByKey,
        stocks.map((s) => `${s.market}_${s.symbol}`),
        chartDays
      ),
    [klineByKey, stocks, chartDays]
  );

  const chartBounds = useMemo(() => {
    let minPct = 0;
    let maxPct = 0;
    for (const s of normalizedSeries) {
      for (const pt of s.points) {
        if (pt.pct < minPct) minPct = pt.pct;
        if (pt.pct > maxPct) maxPct = pt.pct;
      }
    }
    const pad = Math.max(2, (maxPct - minPct) * 0.12);
    return { min: minPct - pad, max: maxPct + pad };
  }, [normalizedSeries]);

  const pickBestIndex = (
    values: Array<number | null | undefined>,
    mode: 'max' | 'min'
  ): number => {
    let bestIdx = -1;
    let bestVal: number | null = null;
    values.forEach((v, idx) => {
      if (v == null || !Number.isFinite(v)) return;
      if (bestVal === null || (mode === 'max' ? v > bestVal : v < bestVal)) {
        bestVal = v;
        bestIdx = idx;
      }
    });
    return bestIdx;
  };

  const scores = stocks.map((s) => getDisplayScore(s));
  const bestScoreIdx = pickBestIndex(scores, 'max');
  const bestPct1dIdx = pickBestIndex(stocks.map((s) => s.pct_1d), 'max');
  const bestPct20dIdx = pickBestIndex(stocks.map((s) => s.pct_20d), 'max');
  const bestConcIdx = pickBestIndex(stocks.map((s) => s.chip_conc_90), 'min');
  const bestWinnerIdx = pickBestIndex(stocks.map((s) => s.winner_ratio), 'max');
  const bestInstIdx = pickBestIndex(stocks.map((s) => s.inst_total), 'max');
  const bestYieldIdx = pickBestIndex(stocks.map((s) => s.dividend_yield), 'max');
  const bestPeIdx = pickBestIndex(
    stocks.map((s) => (s.pe_ratio != null && s.pe_ratio > 0 ? s.pe_ratio : null)),
    'min'
  );

  const rows: Array<{
    label: string;
    bestIdx?: number;
    render: (s: StockSnapshot, idx: number) => React.ReactNode;
  }> = [
    {
      label: '最新收盤',
      render: (s) => (
        <span className={`font-mono text-sm font-bold ${formatPctClass(s.pct_1d)}`}>
          {s.close}
        </span>
      ),
    },
    {
      label: '單日漲跌',
      bestIdx: bestPct1dIdx,
      render: (s) => {
        const p = s.pct_1d ?? 0;
        return (
          <span className={`font-mono font-semibold ${formatPctClass(s.pct_1d)}`}>
            {p >= 0 ? `+${p.toFixed(2)}%` : `${p.toFixed(2)}%`}
          </span>
        );
      },
    },
    {
      label: '近 20 日漲跌',
      bestIdx: bestPct20dIdx,
      render: (s) =>
        s.pct_20d != null ? (
          <span className={`font-mono ${formatPctClass(s.pct_20d)}`}>
            {s.pct_20d >= 0 ? `+${s.pct_20d.toFixed(1)}%` : `${s.pct_20d.toFixed(1)}%`}
          </span>
        ) : (
          '-'
        ),
    },
    {
      label: '綜合評分',
      bestIdx: bestScoreIdx,
      render: (_s, idx) => (
        <span className="th-accent-soft inline-block rounded-md border px-2 py-0.5 font-mono font-bold">
          {scores[idx]}
        </span>
      ),
    },
    {
      label: '均線排列',
      render: (s) => (
        <span
          className={`font-medium ${
            s.ma_alignment === 'bullish'
              ? sem.posText
              : s.ma_alignment === 'bearish'
                ? sem.negText
                : 'th-text-sub'
          }`}
        >
          {s.ma_alignment === 'bullish'
            ? '多頭排列'
            : s.ma_alignment === 'bearish'
              ? '空頭排列'
              : '盤整觀察'}
        </span>
      ),
    },
    {
      label: '多週期三屏共振',
      render: (s) =>
        s.mtf_resonance === 'bull_resonance' ? (
          <span className={`rounded border px-1.5 py-0.5 text-[0.6875rem] font-semibold ${sem.posBadge}`}>
            三屏共振
          </span>
        ) : s.mtf_score != null ? (
          <span className="font-mono">{s.mtf_score} 分</span>
        ) : (
          '-'
        ),
    },
    {
      label: '90% 籌碼集中度',
      bestIdx: bestConcIdx,
      render: (s) =>
        s.chip_conc_90 != null ? (
          <span className={`font-mono ${s.chip_conc_90 < 10 ? sem.posText : 'th-text'}`}>
            {s.chip_conc_90.toFixed(1)}%
          </span>
        ) : (
          '-'
        ),
    },
    {
      label: '獲利盤比例',
      bestIdx: bestWinnerIdx,
      render: (s) =>
        s.winner_ratio != null ? <span className="font-mono">{s.winner_ratio.toFixed(1)}%</span> : '-',
    },
    {
      label: '三大法人買賣超',
      bestIdx: bestInstIdx,
      render: (s) =>
        s.inst_total != null ? (
          <span
            className={`font-mono font-medium ${
              s.inst_total > 0 ? sem.posText : s.inst_total < 0 ? sem.negText : 'th-text-muted'
            }`}
          >
            {s.inst_total > 0 ? `+${s.inst_total}` : s.inst_total}張
          </span>
        ) : (
          '-'
        ),
    },
    {
      label: 'RSI(14) / 量比',
      render: (s) => (
        <span className="font-mono">
          {s.rsi14?.toFixed(1) ?? '-'} / {s.vol_ratio ? `${s.vol_ratio.toFixed(2)}x` : '-'}
        </span>
      ),
    },
    {
      label: '現金殖利率',
      bestIdx: bestYieldIdx,
      render: (s) =>
        s.dividend_yield != null ? (
          <span className="font-mono text-amber-400">{s.dividend_yield.toFixed(2)}%</span>
        ) : (
          '-'
        ),
    },
    {
      label: '本益比 (PE)',
      bestIdx: bestPeIdx,
      render: (s) => (s.pe_ratio != null ? <span className="font-mono">{s.pe_ratio.toFixed(1)}</span> : '-'),
    },
    {
      label: '支撐防守價',
      render: (s) => (
        <span className="font-mono text-[var(--accent)]">
          {s.ai_analysis?.support_price ?? s.ma20 ?? '-'}
        </span>
      ),
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="th-app th-border flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl border shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="th-surface th-border flex items-center justify-between border-b px-4 py-3">
          <div className="th-text flex items-center gap-2 text-sm font-bold sm:text-base">
            <Scale className="h-4 w-4 text-[var(--accent)]" />
            <span>多股並排 PK 比較（{stocks.length} 檔）</span>
            <span className="th-text-muted hidden text-xs font-normal sm:inline">
              金框高亮為該指標最優標的
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="th-subtle th-text-sub rounded-lg border p-1.5 hover:opacity-80"
            aria-label="關閉比較視窗"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-auto p-3 sm:p-4">
          {/* 歸一化累計報酬率 % 疊圖（起點 0%） */}
          <div className="th-surface rounded-2xl border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="th-text font-bold">累計報酬率疊圖（起點 0%）</span>
                <div className="flex flex-wrap items-center gap-2">
                  {stocks.map((s, idx) => {
                    const key = `${s.market}_${s.symbol}`;
                    const item = normalizedSeries.find((x) => x.key === key);
                    const color = LINE_COLORS[idx % LINE_COLORS.length];
                    return (
                      <span
                        key={key}
                        className="inline-flex items-center gap-1 font-mono text-[0.75rem]"
                      >
                        <span
                          className="inline-block h-2 w-2 rounded-full"
                          style={{ backgroundColor: color }}
                        />
                        <span className="th-text-sub">{s.symbol}</span>
                        {item && (
                          <span style={{ color }} className="font-semibold">
                            {item.totalReturnPct >= 0
                              ? `+${item.totalReturnPct}%`
                              : `${item.totalReturnPct}%`}
                          </span>
                        )}
                      </span>
                    );
                  })}
                </div>
              </div>
              <div className="th-subtle inline-flex rounded-lg border p-0.5 text-[0.75rem]">
                {([20, 60, 120] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setChartDays(d)}
                    className={`rounded-md px-2 py-0.5 font-mono font-semibold transition ${
                      chartDays === d ? 'th-accent-btn' : 'th-text-sub'
                    }`}
                  >
                    {d}日
                  </button>
                ))}
              </div>
            </div>

            {loadingChart && normalizedSeries.length === 0 ? (
              <div className="th-text-muted flex h-36 items-center justify-center text-xs">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" />
                載入多股 K 線走勢中...
              </div>
            ) : normalizedSeries.length > 0 ? (
              <div className="mt-2.5 w-full overflow-hidden">
                {(() => {
                  const W = 680;
                  const H = 160;
                  const padL = 44;
                  const padR = 12;
                  const padT = 10;
                  const padB = 18;
                  const spanY = Math.max(1, chartBounds.max - chartBounds.min);
                  const toY = (pct: number) =>
                    padT + ((chartBounds.max - pct) / spanY) * (H - padT - padB);
                  const zeroY = toY(0);
                  return (
                    <svg viewBox={`0 0 ${W} ${H}`} className="h-36 w-full sm:h-40">
                      {/* 0% 基準虛線 */}
                      <line
                        x1={padL}
                        y1={zeroY}
                        x2={W - padR}
                        y2={zeroY}
                        stroke="currentColor"
                        strokeOpacity="0.25"
                        strokeDasharray="4 4"
                      />
                      <text
                        x={padL - 6}
                        y={zeroY + 3}
                        textAnchor="end"
                        fill="currentColor"
                        opacity="0.55"
                        fontSize="10"
                      >
                        0%
                      </text>
                      <text
                        x={padL - 6}
                        y={padT + 8}
                        textAnchor="end"
                        fill="currentColor"
                        opacity="0.55"
                        fontSize="10"
                      >
                        {chartBounds.max >= 0
                          ? `+${chartBounds.max.toFixed(0)}%`
                          : `${chartBounds.max.toFixed(0)}%`}
                      </text>
                      <text
                        x={padL - 6}
                        y={H - padB}
                        textAnchor="end"
                        fill="currentColor"
                        opacity="0.55"
                        fontSize="10"
                      >
                        {chartBounds.min >= 0
                          ? `+${chartBounds.min.toFixed(0)}%`
                          : `${chartBounds.min.toFixed(0)}%`}
                      </text>

                      {normalizedSeries.map((series) => {
                        const stockIdx = stocks.findIndex(
                          (s) => `${s.market}_${s.symbol}` === series.key
                        );
                        const color = LINE_COLORS[(stockIdx >= 0 ? stockIdx : 0) % LINE_COLORS.length];
                        const pts = series.points
                          .map((pt, i) => {
                            const x =
                              padL +
                              (i / Math.max(1, series.points.length - 1)) * (W - padL - padR);
                            const y = toY(pt.pct);
                            return `${x.toFixed(1)},${y.toFixed(1)}`;
                          })
                          .join(' ');
                        return (
                          <polyline
                            key={series.key}
                            fill="none"
                            stroke={color}
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            points={pts}
                          />
                        );
                      })}
                    </svg>
                  );
                })()}
              </div>
            ) : (
              <div className="th-text-muted py-6 text-center text-xs">
                暫無足夠 K 線資料可供疊圖比較。
              </div>
            )}

            {/* 走勢相關係數迷你矩陣（檢視同向連動風險與分散效果） */}
            {normalizedSeries.length >= 2 && (
              <div className="th-border mt-3 border-t pt-2.5">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[0.6875rem]">
                  <span className="th-text font-semibold">
                    近 {chartDays} 日走勢相關係數矩陣（Correlation）
                  </span>
                  <span className="th-text-muted">
                    <span className="text-amber-400">≥0.75 高度連動</span> ·{' '}
                    <span className="text-emerald-400">≤0.20 良好分散</span>
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[300px] border-collapse text-center font-mono text-[0.6875rem]">
                    <thead>
                      <tr>
                        <th className="th-text-muted px-2 py-1 text-left">標的</th>
                        {stocks.map((s) => (
                          <th key={s.symbol} className="th-text-sub px-2 py-1">
                            {s.symbol}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {stocks.map((rowStock, i) => (
                        <tr key={rowStock.symbol} className="th-border border-t">
                          <td className="th-text px-2 py-1 text-left font-semibold">
                            {rowStock.symbol}
                          </td>
                          {stocks.map((colStock, j) => {
                            const val = corrMatrix[i]?.[j] ?? null;
                            const isDiag = i === j;
                            const cls = isDiag
                              ? 'th-text-muted opacity-40'
                              : val == null
                                ? 'th-text-muted'
                                : val >= 0.75
                                  ? 'bg-amber-500/15 font-bold text-amber-400'
                                  : val <= 0.2
                                    ? 'bg-emerald-500/15 font-bold text-emerald-400'
                                    : 'th-text-sub';
                            return (
                              <td
                                key={colStock.symbol}
                                className={`px-2 py-1 ${cls}`}
                                title={
                                  isDiag
                                    ? '自身相關'
                                    : val == null
                                      ? '重疊交易日不足'
                                      : val >= 0.75
                                        ? `${rowStock.symbol} 與 ${colStock.symbol} 高度同向連動（${val}），分散風險效果較低`
                                        : val <= 0.2
                                          ? `${rowStock.symbol} 與 ${colStock.symbol} 低相關／互補（${val}），具分散避險效果`
                                          : `${rowStock.symbol} 與 ${colStock.symbol} 中度相關（${val}）`
                                }
                              >
                                {isDiag ? '1.00' : val != null ? val.toFixed(2) : '-'}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-xs">
            <thead>
              <tr className="th-border border-b">
                <th className="th-text-muted w-32 px-2.5 py-2 text-left font-semibold">比較項目</th>
                {stocks.map((s) => {
                  const key = `${s.market}_${s.symbol}`;
                  const watched = watchlist.includes(key);
                  return (
                    <th key={key} className="px-2.5 py-2 text-center align-top">
                      <div className="flex flex-col items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenStock(s);
                          }}
                          className="th-text font-mono text-sm font-bold hover:text-[var(--accent)]"
                        >
                          {s.symbol} {s.name}
                        </button>
                        <div className="flex items-center gap-1.5">
                          <span className="th-text-muted text-[0.6875rem] font-normal">
                            {s.sector || s.market}
                          </span>
                          <button
                            type="button"
                            onClick={() => onToggleWatch(s)}
                            className="th-text-muted p-0.5 hover:text-amber-500"
                            title={watched ? '移出自選股' : '加入自選股'}
                          >
                            <Star
                              className="h-3.5 w-3.5"
                              fill={watched ? '#f59e0b' : 'none'}
                              color={watched ? '#f59e0b' : 'currentColor'}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveStock(key)}
                            className="th-text-muted p-0.5 hover:text-rose-400"
                            title="移出比較清單"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.label} className="th-border border-b last:border-none">
                  <td className="th-text-muted px-2.5 py-2.5 font-medium">{row.label}</td>
                  {stocks.map((s, idx) => {
                    const isBest = row.bestIdx === idx && stocks.length >= 2;
                    return (
                      <td
                        key={`${s.market}_${s.symbol}`}
                        className={`px-2.5 py-2.5 text-center ${
                          isBest ? 'bg-amber-500/10 ring-1 ring-inset ring-amber-500/35' : ''
                        }`}
                      >
                        {row.render(s, idx)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      </div>
    </div>
  );
}
