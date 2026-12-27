import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Star } from 'lucide-react';
import type { PositionRecord, StockSnapshot, TradePlan } from '../types';
import type { SemanticPalette } from '../utils/colorScheme';
import { calcPositionPnl, evaluatePriceAlert } from '../utils/marketAnalytics';

type TableSortCol = 'default' | 'close' | 'pct_1d' | 'pct_20d' | 'rsi14' | 'vol_ratio' | 'inst' | 'score';

interface StockTableProps {
  list: StockSnapshot[];
  sortable?: boolean;
  watchlist: string[];
  compareKeys: string[];
  tradePlans: Record<string, TradePlan>;
  positions: Record<string, PositionRecord>;
  marketBias: 'long' | 'short';
  sem: SemanticPalette;
  draggedKey: string | null;
  dragOverKey: string | null;
  getDisplayScore: (s: StockSnapshot) => number;
  getShortDefensePrice: (s: StockSnapshot) => number | null;
  formatPctClass: (pct: number | null | undefined) => string;
  onOpenStock: (s: StockSnapshot, contextList: StockSnapshot[]) => void;
  onToggleWatch: (s: StockSnapshot) => void;
  onToggleCompare: (s: StockSnapshot) => void;
  onMoveItem?: (key: string, dir: -1 | 1) => void;
  onReorder?: (sourceKey: string, targetKey: string) => void;
  onSetDraggedKey?: (key: string | null) => void;
  onSetDragOverKey?: (key: string | null) => void;
}

/**
 * 高密度專業看盤表格（支援點擊表頭即時升降冪排序、觸價紀律警示、持股盈虧 % 與 PK 比較）
 */
export function StockTable({
  list,
  sortable = false,
  watchlist,
  compareKeys,
  tradePlans,
  positions,
  marketBias,
  sem,
  draggedKey,
  dragOverKey,
  getDisplayScore,
  getShortDefensePrice,
  formatPctClass,
  onOpenStock,
  onToggleWatch,
  onToggleCompare,
  onMoveItem,
  onReorder,
  onSetDraggedKey,
  onSetDragOverKey,
}: StockTableProps) {
  const [sortCol, setSortCol] = useState<TableSortCol>('default');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');

  const handleSortClick = (col: TableSortCol) => {
    if (sortCol === col) {
      if (sortDir === 'desc') setSortDir('asc');
      else setSortCol('default');
    } else {
      setSortCol(col);
      setSortDir('desc');
    }
  };

  const displayedList = useMemo(() => {
    if (sortCol === 'default') return list;
    const factor = sortDir === 'asc' ? 1 : -1;
    const getVal = (s: StockSnapshot): number => {
      switch (sortCol) {
        case 'close':
          return s.close ?? -Infinity;
        case 'pct_1d':
          return s.pct_1d ?? -Infinity;
        case 'pct_20d':
          return s.pct_20d ?? -Infinity;
        case 'rsi14':
          return s.rsi14 ?? -Infinity;
        case 'vol_ratio':
          return s.vol_ratio ?? -Infinity;
        case 'inst':
          return s.inst_total ?? -Infinity;
        case 'score':
          return getDisplayScore(s);
        default:
          return 0;
      }
    };
    return [...list].sort((a, b) => (getVal(a) - getVal(b)) * factor);
  }, [list, sortCol, sortDir, getDisplayScore]);

  const sortIndicator = (col: TableSortCol) => {
    if (sortCol !== col) return '';
    return sortDir === 'desc' ? ' ↓' : ' ↑';
  };

  return (
    <div className="th-surface overflow-hidden rounded-2xl border shadow-sm">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[740px] text-left text-xs">
          <thead>
            <tr className="th-subtle th-border th-text-muted border-b text-[0.75rem]">
              {sortable && <th className="w-16 px-2 py-2.5 text-center font-semibold">順序</th>}
              <th className="px-3.5 py-2.5 font-semibold">標的 / 警示</th>
              <th
                onClick={() => handleSortClick('close')}
                className="cursor-pointer px-3 py-2.5 text-right font-semibold select-none hover:text-[var(--accent)]"
              >
                收盤{sortIndicator('close')}
              </th>
              <th
                onClick={() => handleSortClick('pct_1d')}
                className="cursor-pointer px-3 py-2.5 text-right font-semibold select-none hover:text-[var(--accent)]"
              >
                漲跌{sortIndicator('pct_1d')}
              </th>
              <th
                onClick={() => handleSortClick('pct_20d')}
                className="cursor-pointer px-3 py-2.5 text-right font-semibold select-none hover:text-[var(--accent)]"
              >
                20日{sortIndicator('pct_20d')}
              </th>
              <th
                onClick={() => handleSortClick('rsi14')}
                className="cursor-pointer px-3 py-2.5 text-right font-semibold select-none hover:text-[var(--accent)]"
              >
                RSI{sortIndicator('rsi14')}
              </th>
              <th
                onClick={() => handleSortClick('vol_ratio')}
                className="cursor-pointer px-3 py-2.5 text-right font-semibold select-none hover:text-[var(--accent)]"
              >
                量比{sortIndicator('vol_ratio')}
              </th>
              <th
                onClick={() => handleSortClick('inst')}
                className="cursor-pointer px-3 py-2.5 text-right font-semibold select-none hover:text-[var(--accent)]"
              >
                法人 / PE{sortIndicator('inst')}
              </th>
              <th
                onClick={() => handleSortClick('score')}
                className="cursor-pointer px-3 py-2.5 text-center font-semibold select-none hover:text-[var(--accent)]"
              >
                評分{sortIndicator('score')}
              </th>
              <th className="px-3 py-2.5 text-center font-semibold">操作</th>
            </tr>
          </thead>
          <tbody>
            {displayedList.map((s, idx) => {
              const key = `${s.market}_${s.symbol}`;
              const watched = watchlist.includes(key);
              const compared = compareKeys.includes(key);
              const score = getDisplayScore(s);
              const pct = s.pct_1d ?? 0;
              const isDragging = sortable && draggedKey === key;
              const isDragOver = sortable && dragOverKey === key && draggedKey !== key;
              const alert = watched
                ? evaluatePriceAlert(s, tradePlans[key], marketBias, getShortDefensePrice(s))
                : null;
              const posPnl = watched ? calcPositionPnl(s.close, positions[key]) : null;

              return (
                <tr
                  key={key}
                  draggable={sortable && sortCol === 'default'}
                  onDragStart={(e) => {
                    if (!sortable || sortCol !== 'default') return;
                    onSetDraggedKey?.(key);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', key);
                  }}
                  onDragOver={(e) => {
                    if (!sortable || sortCol !== 'default') return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverKey !== key) onSetDragOverKey?.(key);
                  }}
                  onDragLeave={() => {
                    if (sortable && dragOverKey === key) onSetDragOverKey?.(null);
                  }}
                  onDrop={(e) => {
                    if (!sortable || sortCol !== 'default') return;
                    e.preventDefault();
                    const source = e.dataTransfer.getData('text/plain') || draggedKey;
                    if (source) onReorder?.(source, key);
                    onSetDraggedKey?.(null);
                    onSetDragOverKey?.(null);
                  }}
                  onDragEnd={() => {
                    onSetDraggedKey?.(null);
                    onSetDragOverKey?.(null);
                  }}
                  onClick={() => onOpenStock(s, displayedList)}
                  className={`th-border th-surface-hover cursor-pointer border-b transition last:border-none ${
                    isDragging ? 'opacity-45' : ''
                  } ${isDragOver ? 'bg-[var(--accent)]/10' : ''}`}
                >
                  {sortable && (
                    <td className="px-2 py-2.5" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-center gap-0.5">
                        <span
                          className="th-text-muted cursor-grab p-0.5 active:cursor-grabbing"
                          title="拖拉排序"
                        >
                          <GripVertical className="h-3.5 w-3.5" />
                        </span>
                        <button
                          type="button"
                          disabled={idx === 0 || sortCol !== 'default'}
                          onClick={() => onMoveItem?.(key, -1)}
                          className="th-text-sub rounded p-0.5 hover:opacity-80 disabled:opacity-25"
                          title="上移"
                          aria-label="上移"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx >= displayedList.length - 1 || sortCol !== 'default'}
                          onClick={() => onMoveItem?.(key, 1)}
                          className="th-text-sub rounded p-0.5 hover:opacity-80 disabled:opacity-25"
                          title="下移"
                          aria-label="下移"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </div>
                    </td>
                  )}
                  <td className="px-3.5 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="th-accent-soft rounded border px-1 py-0.5 text-[0.625rem] font-bold">
                        {s.market}
                      </span>
                      <span className="th-text font-mono font-bold">{s.symbol}</span>
                      <span className="th-text-sub max-w-[110px] truncate">{s.name}</span>
                      {alert && (
                        <span
                          title={alert.detail}
                          className={`rounded border px-1 py-0.5 font-mono text-[0.625rem] font-semibold ${
                            alert.tone === 'pos'
                              ? sem.posBadge
                              : alert.tone === 'neg'
                                ? sem.negBadge
                                : sem.warnBadge
                          }`}
                        >
                          {alert.label}
                        </span>
                      )}
                      {posPnl && (
                        <span
                          title={`${posPnl.direction === 'short' ? '空單' : '持股'} ${posPnl.shares.toLocaleString()} 股`}
                          className={`rounded px-1 py-0.5 font-mono text-[0.625rem] font-semibold ${
                            posPnl.pnlAmount >= 0 ? sem.posPill : sem.negPill
                          }`}
                        >
                          {posPnl.direction === 'short' ? '空' : '持'}{' '}
                          {posPnl.pnlPct >= 0 ? `+${posPnl.pnlPct}%` : `${posPnl.pnlPct}%`}
                        </span>
                      )}
                    </div>
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right font-mono font-bold ${formatPctClass(s.pct_1d)}`}
                  >
                    {s.close}
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right font-mono font-medium ${formatPctClass(s.pct_1d)}`}
                  >
                    {pct >= 0 ? `+${pct.toFixed(2)}%` : `${pct.toFixed(2)}%`}
                  </td>
                  <td className={`px-3 py-2.5 text-right font-mono ${formatPctClass(s.pct_20d)}`}>
                    {s.pct_20d != null
                      ? `${s.pct_20d > 0 ? '+' : ''}${s.pct_20d.toFixed(1)}%`
                      : '-'}
                  </td>
                  <td className="th-text-sub px-3 py-2.5 text-right font-mono">
                    {s.rsi14?.toFixed(1) ?? '-'}
                  </td>
                  <td className="th-text-sub px-3 py-2.5 text-right font-mono">
                    {s.vol_ratio ? `${s.vol_ratio.toFixed(2)}x` : '-'}
                  </td>
                  <td className="th-text-sub px-3 py-2.5 text-right font-mono">
                    {s.market === 'TW' && s.inst_total != null
                      ? `${s.inst_total > 0 ? '+' : ''}${s.inst_total}張`
                      : s.pe_ratio != null
                        ? `PE ${s.pe_ratio.toFixed(1)}`
                        : '-'}
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <span className="th-accent-soft inline-block min-w-[36px] rounded-md border px-1.5 py-0.5 font-mono font-bold">
                      {score}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onToggleCompare(s)}
                        className={`rounded border px-1.5 py-0.5 font-mono text-[0.625rem] font-bold transition ${
                          compared
                            ? 'th-accent-btn border-transparent'
                            : 'th-subtle th-text-muted hover:opacity-85'
                        }`}
                        title={compared ? '移出多股 PK' : '加入多股 PK'}
                      >
                        PK
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleWatch(s)}
                        className="th-text-muted p-1 hover:text-amber-500"
                        title={watched ? '移出自選股' : '加入自選股'}
                      >
                        <Star
                          className="h-3.5 w-3.5"
                          fill={watched ? '#f59e0b' : 'none'}
                          color={watched ? '#f59e0b' : 'currentColor'}
                        />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
