import { useState } from 'react';
import { AlertTriangle, ArrowUpDown, Check, Copy, Download } from 'lucide-react';
import type { StockSnapshot, WatchlistGroup } from '../types';
import type { SemanticPalette } from '../utils/colorScheme';
import type { PortfolioSummary } from '../utils/marketAnalytics';

export type WatchlistSortBy =
  | 'custom'
  | 'ai_score'
  | 'pct_1d'
  | 'pct_20d'
  | 'rsi14'
  | 'vol_ratio'
  | 'symbol';

export type WatchlistHealthFilter = 'ALL' | 'BULL' | 'FLAT' | 'BEAR' | 'WARN' | 'ALERT' | 'HOLDING';

interface WatchlistPageProps {
  watchedStocks: StockSnapshot[];
  displayedWatchedStocks: StockSnapshot[];
  watchlistGroups: WatchlistGroup[];
  activeGroupId: string;
  watchlistSortBy: WatchlistSortBy;
  watchlistSortDir: 'desc' | 'asc';
  watchlistHealth: {
    bull: number;
    flat: number;
    bear: number;
    warn: number;
    alert: number;
    holding: number;
  };
  watchlistHealthFilter: WatchlistHealthFilter;
  portfolioSummary: PortfolioSummary | null;
  batchMode: boolean;
  batchSelectedKeys: string[];
  reportCopied: boolean;
  viewMode: 'cards' | 'table';
  sem: SemanticPalette;
  onChangeSortBy: (next: WatchlistSortBy) => void;
  onToggleSortDir: () => void;
  onToggleBatchMode: () => void;
  onSelectAllBatch: () => void;
  onClearBatch: () => void;
  onBatchAddToGroup: (groupId: string) => void;
  onBatchRemove: () => void;
  onSelectGroup: (groupId: string) => void;
  onCreateGroup: (name: string) => void;
  onDeleteGroup: (groupId: string) => void;
  onSelectHealthFilter: (next: WatchlistHealthFilter) => void;
  onExportCsv: () => void;
  onCopyReport: () => void;
  onGoScreener: () => void;
  renderViewToggle: () => React.ReactNode;
  renderStockTable: (list: StockSnapshot[], options?: { sortable?: boolean }) => React.ReactNode;
  renderStockCard: (
    s: StockSnapshot,
    options?: {
      sortable?: boolean;
      index?: number;
      total?: number;
      contextList?: StockSnapshot[];
    }
  ) => React.ReactNode;
}

/**
 * 自選股戰情室分頁（批次管理、標籤分類群組、持股損益與產業集中度、6 格體檢過濾、CSV 與純文字戰報）
 */
export function WatchlistPage({
  watchedStocks,
  displayedWatchedStocks,
  watchlistGroups,
  activeGroupId,
  watchlistSortBy,
  watchlistSortDir,
  watchlistHealth,
  watchlistHealthFilter,
  portfolioSummary,
  batchMode,
  batchSelectedKeys,
  reportCopied,
  viewMode,
  sem,
  onChangeSortBy,
  onToggleSortDir,
  onToggleBatchMode,
  onSelectAllBatch,
  onClearBatch,
  onBatchAddToGroup,
  onBatchRemove,
  onSelectGroup,
  onCreateGroup,
  onDeleteGroup,
  onSelectHealthFilter,
  onExportCsv,
  onCopyReport,
  onGoScreener,
  renderViewToggle,
  renderStockTable,
  renderStockCard,
}: WatchlistPageProps) {
  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [batchTargetGroupId, setBatchTargetGroupId] = useState('');

  const handleCreate = () => {
    const name = newGroupName.trim();
    if (!name) return;
    onCreateGroup(name);
    setNewGroupName('');
    setAddingGroup(false);
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <h2 className="th-text text-sm font-bold">我的自選股 ({watchedStocks.length})</h2>
          {watchedStocks.length > 1 && (
            <span className="th-text-muted hidden text-[0.75rem] sm:inline">
              可拖拉或點箭頭調整順序
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={watchlistSortBy}
            onChange={(e) => onChangeSortBy(e.target.value as WatchlistSortBy)}
            className="th-input rounded-xl border px-2.5 py-1.5 text-xs"
          >
            <option value="custom">排序：自訂拖拉順序</option>
            <option value="ai_score">排序：AI / 綜合評分</option>
            <option value="pct_1d">排序：單日漲跌幅</option>
            <option value="pct_20d">排序：近 20 日漲幅</option>
            <option value="rsi14">排序：RSI(14)</option>
            <option value="vol_ratio">排序：量比</option>
            <option value="symbol">排序：股票代號</option>
          </select>
          {watchlistSortBy !== 'custom' && (
            <button
              type="button"
              onClick={onToggleSortDir}
              className="th-surface th-text-sub inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition hover:opacity-85"
              title="切換遞增/遞減"
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
              {watchlistSortDir === 'desc' ? '高→低' : '低→高'}
            </button>
          )}
          {watchedStocks.length > 0 && (
            <>
              <button
                type="button"
                onClick={onToggleBatchMode}
                className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                  batchMode ? 'th-accent-btn border-transparent' : 'th-surface th-text-sub hover:opacity-85'
                }`}
                title="批次勾選多檔自選股，一鍵歸類群組或批次移除"
              >
                {batchMode ? '完成批次' : '批次管理'}
              </button>
              <button
                type="button"
                onClick={onExportCsv}
                className="th-surface th-text-sub inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition hover:opacity-85"
                title="匯出目前自選股與持股損益為 Excel 友善 CSV（含 UTF-8 BOM）"
              >
                <Download className="h-3.5 w-3.5" />
                <span>匯出 CSV</span>
              </button>
              <button
                type="button"
                onClick={onCopyReport}
                className="th-surface th-text-sub inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition hover:opacity-85"
                title="一鍵複製今日自選盤後戰報（可貼至 LINE 記事本或 Notion）"
              >
                {reportCopied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    <span className="text-emerald-400">已複製</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>複製戰報</span>
                  </>
                )}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onGoScreener}
            className="px-1 text-xs font-medium text-[var(--accent)] hover:underline"
          >
            + 從全市場加入
          </button>
          {renderViewToggle()}
        </div>
      </div>

      {/* 批次管理操作條 */}
      {batchMode && watchedStocks.length > 0 && (
        <div className="th-surface flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--accent)]/50 px-3.5 py-2.5 text-xs shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="th-text font-semibold">
              已選 <strong className="font-mono text-[var(--accent)]">{batchSelectedKeys.length}</strong> 檔
            </span>
            <button
              type="button"
              onClick={onSelectAllBatch}
              className="th-subtle th-text-sub rounded-lg border px-2 py-1 text-[0.75rem]"
            >
              全選目前 ({displayedWatchedStocks.length})
            </button>
            <button
              type="button"
              onClick={onClearBatch}
              className="th-subtle th-text-muted rounded-lg border px-2 py-1 text-[0.75rem]"
            >
              清空
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {watchlistGroups.length > 0 && (
              <>
                <select
                  value={batchTargetGroupId || watchlistGroups[0]?.id || ''}
                  onChange={(e) => setBatchTargetGroupId(e.target.value)}
                  className="th-input rounded-lg border px-2 py-1 text-xs"
                >
                  {watchlistGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      群組：{g.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={batchSelectedKeys.length === 0}
                  onClick={() =>
                    onBatchAddToGroup(batchTargetGroupId || watchlistGroups[0]?.id || '')
                  }
                  className="th-accent-btn rounded-lg px-2.5 py-1 text-xs font-semibold disabled:opacity-40"
                >
                  加入群組
                </button>
              </>
            )}
            <button
              type="button"
              disabled={batchSelectedKeys.length === 0}
              onClick={onBatchRemove}
              className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-400 disabled:opacity-40"
            >
              批次移出
            </button>
          </div>
        </div>
      )}

      {/* 標籤式分類群組膠囊列 */}
      {watchedStocks.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => onSelectGroup('ALL')}
            className={`rounded-full border px-2.5 py-1 font-medium transition ${
              activeGroupId === 'ALL'
                ? 'th-accent-btn border-transparent'
                : 'th-surface th-text-sub hover:opacity-85'
            }`}
          >
            全部 ({watchedStocks.length})
          </button>
          {watchlistGroups.map((g) => {
            const count = watchedStocks.filter((s) => g.keys.includes(`${s.market}_${s.symbol}`)).length;
            const active = activeGroupId === g.id;
            return (
              <div
                key={g.id}
                className={`inline-flex items-center rounded-full border transition ${
                  active ? 'th-accent-btn border-transparent' : 'th-surface th-text-sub hover:opacity-85'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectGroup(g.id)}
                  className="px-2.5 py-1 font-medium"
                >
                  {g.name} ({count})
                </button>
                {watchlistGroups.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onDeleteGroup(g.id)}
                    className="pr-2 text-[0.75rem] opacity-65 hover:opacity-100"
                    title={`刪除「${g.name}」群組`}
                    aria-label={`刪除 ${g.name}`}
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
          {addingGroup ? (
            <div className="inline-flex items-center gap-1">
              <input
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreate();
                  if (e.key === 'Escape') setAddingGroup(false);
                }}
                placeholder="群組名稱..."
                autoFocus
                className="th-input th-text w-28 rounded-full border px-2.5 py-1 text-xs focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCreate}
                className="th-accent-btn rounded-full px-2.5 py-1 text-xs font-semibold"
              >
                建立
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddingGroup(false);
                  setNewGroupName('');
                }}
                className="th-subtle th-text-muted rounded-full border px-2 py-1 text-xs"
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAddingGroup(true)}
              className="th-subtle th-text-muted rounded-full border border-dashed px-2.5 py-1 font-medium hover:opacity-90"
            >
              + 新增群組
            </button>
          )}
        </div>
      )}

      {/* 我的持股總損益與產業集中度彙總條 */}
      {portfolioSummary && (
        <div className="th-surface space-y-2 rounded-2xl border px-4 py-3 text-xs shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="th-text font-bold">
                我的持股總覽（{portfolioSummary.holdingCount} 檔）
              </span>
              <span className="th-text-sub font-mono">
                成本 {portfolioSummary.totalCost.toLocaleString()}
              </span>
              <span className="th-text-sub font-mono">
                市值 {portfolioSummary.totalValue.toLocaleString()}
              </span>
            </div>
            <div
              className={`font-mono text-sm font-bold ${
                portfolioSummary.totalPnl >= 0 ? sem.posText : sem.negText
              }`}
            >
              未實現 {portfolioSummary.totalPnl >= 0 ? '+' : ''}
              {portfolioSummary.totalPnl.toLocaleString()} (
              {portfolioSummary.totalPnlPct >= 0 ? '+' : ''}
              {portfolioSummary.totalPnlPct}%)
            </div>
          </div>
          {portfolioSummary.sectorAllocation.length > 0 && (
            <div className="th-border flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-[0.75rem]">
              <div className="th-text-muted flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono">
                <span className="font-sans">產業分布：</span>
                {portfolioSummary.sectorAllocation.slice(0, 4).map((sec) => (
                  <span key={sec.sector}>
                    {sec.sector} {sec.pct}%
                  </span>
                ))}
              </div>
              {portfolioSummary.concentratedSector && (
                <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 text-[0.6875rem] font-medium text-amber-400">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  {portfolioSummary.concentratedSector.sector} 占{' '}
                  {portfolioSummary.concentratedSector.pct}%，留意族群集中風險
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* 自選股 6 格總體體檢摘要條 */}
      {watchedStocks.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6 sm:gap-2.5">
          {[
            {
              id: 'BULL' as const,
              label: '明日偏多',
              count: watchlistHealth.bull,
              valCls: sem.posText,
              activeBorder: sem.posBorder,
            },
            {
              id: 'FLAT' as const,
              label: '區間震盪',
              count: watchlistHealth.flat,
              valCls: sem.warnText,
              activeBorder: sem.warnBorder,
            },
            {
              id: 'BEAR' as const,
              label: '偏空警戒',
              count: watchlistHealth.bear,
              valCls: sem.negText,
              activeBorder: sem.negBorder,
            },
            {
              id: 'WARN' as const,
              label: '結構警示',
              count: watchlistHealth.warn,
              valCls: watchlistHealth.warn > 0 ? sem.negText : 'th-text-muted',
              activeBorder: sem.negBorder,
            },
            {
              id: 'ALERT' as const,
              label: '觸價提醒',
              count: watchlistHealth.alert,
              valCls: watchlistHealth.alert > 0 ? sem.warnText : 'th-text-muted',
              activeBorder: sem.warnBorder,
            },
            {
              id: 'HOLDING' as const,
              label: '我的持股',
              count: watchlistHealth.holding,
              valCls: watchlistHealth.holding > 0 ? 'text-[var(--accent)]' : 'th-text-muted',
              activeBorder: 'border-[var(--accent)]',
            },
          ].map((box) => {
            const active = watchlistHealthFilter === box.id;
            return (
              <button
                key={box.id}
                type="button"
                onClick={() => onSelectHealthFilter(active ? 'ALL' : box.id)}
                className={`th-surface flex items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
                  active ? `ring-2 ring-[var(--accent)] ${box.activeBorder}` : 'hover:opacity-90'
                }`}
              >
                <span className="th-text-muted truncate text-[0.75rem] font-medium">
                  {box.label}
                </span>
                <span className={`ml-2 shrink-0 font-mono text-base font-bold ${box.valCls}`}>
                  {box.count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {displayedWatchedStocks.length > 0 ? (
        viewMode === 'table' ? (
          renderStockTable(displayedWatchedStocks, { sortable: true })
        ) : (
          <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
            {displayedWatchedStocks.map((s, idx) =>
              renderStockCard(s, {
                sortable: true,
                index: idx,
                total: displayedWatchedStocks.length,
                contextList: displayedWatchedStocks,
              })
            )}
          </div>
        )
      ) : (
        <div className="th-surface th-text-muted rounded-2xl border p-8 text-center text-sm">
          {watchlistHealthFilter !== 'ALL' || activeGroupId !== 'ALL'
            ? '此分類條件目前無符合的自選股，切換上方標籤即可顯示全部。'
            : '目前還沒有自選股，點擊任一股票上的星星即可加入！'}
        </div>
      )}
    </section>
  );
}
