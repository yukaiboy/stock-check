import { useMemo, useState } from 'react';
import { BookOpenCheck, Download, Trash2 } from 'lucide-react';
import type {
  BenchmarkPoint,
  PositionRecord,
  StockDetailData,
  TradeJournalEntry,
} from '../types';
import type { SemanticPalette } from '../utils/colorScheme';
import {
  buildTradeJournalCsv,
  computePortfolioVsBenchmark,
  summarizeMonthlyJournal,
  summarizeTradeJournal,
} from '../utils/marketAnalytics';

interface TradeJournalTabProps {
  details: StockDetailData[];
  twBenchmark: BenchmarkPoint[];
  positions: Record<string, PositionRecord>;
  tradeJournal: TradeJournalEntry[];
  sem: SemanticPalette;
  onDeleteJournalEntry: (id: string) => void;
}

/**
 * 「績效 → 我的交易覆盤」分頁：
 * 1. 自選／持股組合近 1 年淨值曲線 vs. 台股大盤（Alpha 與最大回撤）
 * 2. 個人已實現總損益、勝率、賺賠比與近 6 個月損益摘要
 * 3. 逐筆覆盤明細表 ＋ Excel 友善 CSV 匯出
 */
export function TradeJournalTab({
  details,
  twBenchmark,
  positions,
  tradeJournal,
  sem,
  onDeleteJournalEntry,
}: TradeJournalTabProps) {
  const [portfolioMode, setPortfolioMode] = useState<'equal' | 'holdings'>('equal');

  const journalSummary = useMemo(() => summarizeTradeJournal(tradeJournal), [tradeJournal]);
  const monthlyJournal = useMemo(
    () => summarizeMonthlyJournal(tradeJournal).slice(0, 6),
    [tradeJournal]
  );
  const hasHoldings = useMemo(
    () => Object.values(positions).some((p) => Number(p.shares) > 0 && Number(p.avgCost) > 0),
    [positions]
  );

  const effectiveMode = portfolioMode === 'holdings' && hasHoldings ? 'holdings' : 'equal';
  const benchComp = useMemo(
    () => computePortfolioVsBenchmark(details, twBenchmark, effectiveMode, positions, 240),
    [details, twBenchmark, effectiveMode, positions]
  );

  const handleExportJournalCsv = () => {
    if (tradeJournal.length === 0) return;
    const csv = buildTradeJournalCsv(tradeJournal);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stock-check-journal-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* 自選／持股組合近 1 年淨值曲線 vs. 台股大盤對照 */}
      {benchComp &&
        (() => {
          let minPct = 0;
          let maxPct = 0;
          for (const pt of benchComp.points) {
            if (pt.portfolioPct < minPct) minPct = pt.portfolioPct;
            if (pt.benchmarkPct < minPct) minPct = pt.benchmarkPct;
            if (pt.portfolioPct > maxPct) maxPct = pt.portfolioPct;
            if (pt.benchmarkPct > maxPct) maxPct = pt.benchmarkPct;
          }
          const pad = Math.max(2, (maxPct - minPct) * 0.12);
          const lo = minPct - pad;
          const hi = maxPct + pad;
          const W = 680;
          const H = 156;
          const padL = 44;
          const padR = 12;
          const padT = 10;
          const padB = 18;
          const benchPoints = benchComp.points;
          const toY = (v: number) => padT + ((hi - v) / Math.max(1, hi - lo)) * (H - padT - padB);
          const toPts = (pick: (p: (typeof benchPoints)[number]) => number) =>
            benchPoints
              .map((p, i) => {
                const x = padL + (i / Math.max(1, benchPoints.length - 1)) * (W - padL - padR);
                return `${x.toFixed(1)},${toY(pick(p)).toFixed(1)}`;
              })
              .join(' ');
          const zeroY = toY(0);

          return (
            <div className="th-surface rounded-2xl border p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="th-text flex items-center gap-2 text-sm font-bold">
                  <span>自選組合近 1 年淨值 vs. 台股大盤</span>
                  <span className="th-text-muted font-mono text-[0.75rem] font-normal">
                    ({benchComp.stockCount} 檔・{benchComp.startDate} ~ {benchComp.endDate})
                  </span>
                </div>
                {hasHoldings && (
                  <div className="th-subtle inline-flex rounded-lg border p-0.5 text-[0.75rem]">
                    <button
                      type="button"
                      onClick={() => setPortfolioMode('equal')}
                      className={`rounded-md px-2.5 py-0.5 font-medium transition ${
                        effectiveMode === 'equal' ? 'th-accent-btn' : 'th-text-sub'
                      }`}
                    >
                      全部自選（等權）
                    </button>
                    <button
                      type="button"
                      onClick={() => setPortfolioMode('holdings')}
                      className={`rounded-md px-2.5 py-0.5 font-medium transition ${
                        effectiveMode === 'holdings' ? 'th-accent-btn' : 'th-text-sub'
                      }`}
                    >
                      現行持股（加權）
                    </button>
                  </div>
                )}
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="th-subtle rounded-xl border px-3 py-2 text-center">
                  <div className="th-text-muted text-[0.6875rem]">組合 1 年報酬</div>
                  <div
                    className={`mt-0.5 font-mono text-sm font-bold ${
                      benchComp.portfolioReturnPct >= 0 ? sem.posText : sem.negText
                    }`}
                  >
                    {benchComp.portfolioReturnPct >= 0 ? '+' : ''}
                    {benchComp.portfolioReturnPct}%
                  </div>
                </div>
                <div className="th-subtle rounded-xl border px-3 py-2 text-center">
                  <div className="th-text-muted text-[0.6875rem]">加權大盤報酬</div>
                  <div className="th-text mt-0.5 font-mono text-sm font-bold">
                    {benchComp.benchmarkReturnPct >= 0 ? '+' : ''}
                    {benchComp.benchmarkReturnPct}%
                  </div>
                </div>
                <div className="th-subtle rounded-xl border px-3 py-2 text-center">
                  <div className="th-text-muted text-[0.6875rem]">超額報酬 (Alpha)</div>
                  <div
                    className={`mt-0.5 font-mono text-sm font-bold ${
                      benchComp.alphaPct >= 0 ? sem.posText : sem.negText
                    }`}
                  >
                    {benchComp.alphaPct >= 0 ? '+' : ''}
                    {benchComp.alphaPct}%
                  </div>
                </div>
                <div className="th-subtle rounded-xl border px-3 py-2 text-center">
                  <div className="th-text-muted text-[0.6875rem]">組合最大回撤</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-amber-400">
                    -{benchComp.maxDrawdownPct}%
                  </div>
                </div>
              </div>

              <div className="mt-3 w-full overflow-hidden">
                <svg viewBox={`0 0 ${W} ${H}`} className="h-36 w-full sm:h-40">
                  <line
                    x1={padL}
                    y1={zeroY}
                    x2={W - padR}
                    y2={zeroY}
                    stroke="currentColor"
                    strokeOpacity="0.25"
                    strokeDasharray="4 4"
                  />
                  <text x={padL - 6} y={zeroY + 3} textAnchor="end" fill="currentColor" opacity="0.55" fontSize="10">
                    0%
                  </text>
                  <text x={padL - 6} y={padT + 8} textAnchor="end" fill="currentColor" opacity="0.55" fontSize="10">
                    {hi >= 0 ? `+${hi.toFixed(0)}%` : `${hi.toFixed(0)}%`}
                  </text>
                  <text x={padL - 6} y={H - padB} textAnchor="end" fill="currentColor" opacity="0.55" fontSize="10">
                    {lo >= 0 ? `+${lo.toFixed(0)}%` : `${lo.toFixed(0)}%`}
                  </text>
                  <polyline
                    fill="none"
                    stroke="#94a3b8"
                    strokeWidth="1.6"
                    strokeDasharray="4 3"
                    points={toPts((p) => p.benchmarkPct)}
                  />
                  <polyline
                    fill="none"
                    stroke="#f59e0b"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={toPts((p) => p.portfolioPct)}
                  />
                </svg>
                <div className="mt-1 flex items-center justify-end gap-4 text-[0.6875rem]">
                  <span className="inline-flex items-center gap-1.5 text-amber-400">
                    <span className="inline-block h-0.5 w-4 bg-amber-400" /> 我的組合
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-slate-400">
                    <span className="inline-block h-0.5 w-4 border-t border-dashed border-slate-400" /> 台股加權指數
                  </span>
                </div>
              </div>
            </div>
          );
        })()}

      {journalSummary && (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="th-surface rounded-2xl border p-3.5 text-center shadow-sm">
            <div className="th-text-muted text-xs">累計已實現損益</div>
            <div
              className={`mt-1 font-mono text-lg font-bold ${
                journalSummary.totalPnlAmount >= 0 ? sem.posText : sem.negText
              }`}
            >
              {journalSummary.totalPnlAmount >= 0 ? '+' : ''}
              {journalSummary.totalPnlAmount.toLocaleString()}
            </div>
          </div>
          <div className="th-surface rounded-2xl border p-3.5 text-center shadow-sm">
            <div className="th-text-muted text-xs">個人實戰勝率</div>
            <div className="mt-1 font-mono text-lg font-bold text-sky-400">
              {journalSummary.winRatePct}%
            </div>
            <div className="th-text-muted text-[0.6875rem]">
              {journalSummary.winCount} 勝 / {journalSummary.lossCount} 敗
            </div>
          </div>
          <div className="th-surface rounded-2xl border p-3.5 text-center shadow-sm">
            <div className="th-text-muted text-xs">平均賺賠比</div>
            <div className="th-text mt-1 font-mono text-lg font-bold">
              {journalSummary.profitLossRatio != null ? `${journalSummary.profitLossRatio} : 1` : '-'}
            </div>
            <div className="th-text-muted text-[0.6875rem]">
              均賺 {journalSummary.avgWinPct != null ? `+${journalSummary.avgWinPct}%` : '-'} / 均賠{' '}
              {journalSummary.avgLossPct != null ? `-${journalSummary.avgLossPct}%` : '-'}
            </div>
          </div>
          <div className="th-surface rounded-2xl border p-3.5 text-center shadow-sm">
            <div className="th-text-muted text-xs">總結算筆數</div>
            <div className="th-text mt-1 font-mono text-lg font-bold">
              {journalSummary.totalTrades} 筆
            </div>
          </div>
        </div>
      )}

      {monthlyJournal.length > 0 && (
        <div className="th-surface rounded-2xl border p-4 shadow-sm">
          <div className="th-text mb-2.5 text-xs font-bold">近 6 個月已實現損益摘要</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {monthlyJournal.map((m) => (
              <div
                key={m.month}
                className={`th-subtle rounded-xl border px-3 py-2 text-center ${
                  m.pnlAmount >= 0 ? sem.posBorder : sem.negBorder
                }`}
              >
                <div className="th-text-muted font-mono text-[0.6875rem]">{m.month}</div>
                <div
                  className={`mt-0.5 font-mono text-sm font-bold ${
                    m.pnlAmount >= 0 ? sem.posText : sem.negText
                  }`}
                >
                  {m.pnlAmount >= 0 ? '+' : ''}
                  {m.pnlAmount.toLocaleString()}
                </div>
                <div className="th-text-muted text-[0.6875rem]">
                  {m.wins}/{m.trades} 勝
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="th-surface rounded-2xl border p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="th-text flex items-center gap-2 text-sm font-bold">
            <BookOpenCheck className="h-4 w-4 text-[var(--accent)]" />
            已實現交易覆盤紀錄（{tradeJournal.length} 筆）
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {tradeJournal.length > 0 && (
              <button
                type="button"
                onClick={handleExportJournalCsv}
                className="th-subtle th-text inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition hover:opacity-85"
                title="匯出含 UTF-8 BOM 的 CSV 檔，Windows Excel 開啟不亂碼"
              >
                <Download className="h-3.5 w-3.5" /> 匯出 CSV (Excel)
              </button>
            )}
            <span className="th-text-muted text-xs">
              在個股詳情「回測與試算 → 我的持股紀錄」按「平倉結算」自動入帳
            </span>
          </div>
        </div>

        {tradeJournal.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead>
                <tr className="th-border th-text-muted border-b">
                  <th className="px-2.5 py-2">結算日</th>
                  <th className="px-2.5 py-2">標的</th>
                  <th className="px-2.5 py-2 text-center">方向</th>
                  <th className="px-2.5 py-2 text-right">股數</th>
                  <th className="px-2.5 py-2 text-right">進 / 出價</th>
                  <th className="px-2.5 py-2 text-right">已實現損益</th>
                  <th className="px-2.5 py-2">覆盤檢討</th>
                  <th className="px-2.5 py-2 text-center">操作</th>
                </tr>
              </thead>
              <tbody>
                {[...tradeJournal].reverse().map((tr) => (
                  <tr key={tr.id} className="th-border border-b last:border-none">
                    <td className="th-text-sub px-2.5 py-2 font-mono">{tr.closedAt}</td>
                    <td className="px-2.5 py-2">
                      <span className="th-text font-mono font-bold">{tr.symbol}</span>{' '}
                      <span className="th-text-sub">{tr.name}</span>
                    </td>
                    <td className="px-2.5 py-2 text-center">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[0.6875rem] font-semibold ${
                          tr.direction === 'short' ? sem.negBadge : sem.posBadge
                        }`}
                      >
                        {tr.direction === 'short' ? '做空' : '做多'}
                      </span>
                    </td>
                    <td className="th-text-sub px-2.5 py-2 text-right font-mono">
                      {tr.shares.toLocaleString()}
                    </td>
                    <td className="th-text-sub px-2.5 py-2 text-right font-mono">
                      {tr.entryPrice} → {tr.exitPrice}
                    </td>
                    <td
                      className={`px-2.5 py-2 text-right font-mono font-bold ${
                        tr.pnlAmount >= 0 ? sem.posText : sem.negText
                      }`}
                    >
                      {tr.pnlAmount >= 0 ? '+' : ''}
                      {tr.pnlAmount.toLocaleString()} ({tr.pnlPct >= 0 ? '+' : ''}
                      {tr.pnlPct}%)
                    </td>
                    <td className="th-text-sub max-w-[200px] truncate px-2.5 py-2" title={tr.note}>
                      {tr.note || '-'}
                    </td>
                    <td className="px-2.5 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => onDeleteJournalEntry(tr.id)}
                        className="th-text-muted p-1 hover:text-rose-400"
                        title="刪除此筆覆盤紀錄"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="th-text-muted py-8 text-center text-xs">
            尚無已實現交易紀錄。點開任一持股的「回測與試算」填寫成本後，平倉時按下「平倉結算」即可自動建立覆盤紀錄！
          </div>
        )}
      </div>
    </div>
  );
}
