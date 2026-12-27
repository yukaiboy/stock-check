import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import type { MetaInfo, SavedScreenerPreset, ScreenerFilters, StockSnapshot } from '../types';

interface ScreenerPageProps {
  filters: ScreenerFilters;
  initialFilters: ScreenerFilters;
  meta: MetaInfo | null;
  isShortMode: boolean;
  savedPresets: SavedScreenerPreset[];
  filteredScreener: StockSnapshot[];
  viewMode: 'cards' | 'table';
  onChangeFilters: (updater: ScreenerFilters | ((prev: ScreenerFilters) => ScreenerFilters)) => void;
  onSavePreset: (name: string) => void;
  onDeletePreset: (id: string) => void;
  renderViewToggle: () => React.ReactNode;
  renderStockTable: (list: StockSnapshot[]) => React.ReactNode;
  renderStockCard: (
    s: StockSnapshot,
    options?: { contextList?: StockSnapshot[] }
  ) => React.ReactNode;
}

/**
 * 動態篩選分頁（台股全市場毫秒級篩選、4 顆系統一鍵快選 ＋ 個人自訂策略儲存）
 */
export function ScreenerPage({
  filters,
  initialFilters,
  meta,
  isShortMode,
  savedPresets,
  filteredScreener,
  viewMode,
  onChangeFilters,
  onSavePreset,
  onDeletePreset,
  renderViewToggle,
  renderStockTable,
  renderStockCard,
}: ScreenerPageProps) {
  const [savingPreset, setSavingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [visibleCount, setVisibleCount] = useState(60);

  useEffect(() => {
    setVisibleCount(60);
  }, [filters, filteredScreener.length]);

  const handleSave = () => {
    const name = newPresetName.trim();
    if (!name) return;
    onSavePreset(name);
    setNewPresetName('');
    setSavingPreset(false);
  };

  const visibleList = filteredScreener.slice(0, visibleCount);
  const remaining = Math.max(0, filteredScreener.length - visibleList.length);

  return (
    <section className="space-y-4">
      <div className="th-surface space-y-3 rounded-2xl border p-4 shadow-sm">
        {/* 一鍵策略快選 ＋ 我的自訂策略膠囊 */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="th-text-muted text-[0.75rem] font-medium">一鍵快選：</span>
          {[
            {
              label: '三屏共振回踩',
              apply: () =>
                onChangeFilters({
                  ...initialFilters,
                  maAlignment: 'bullish',
                  onlyMtfResonance: true,
                }),
            },
            {
              label: '籌碼吸籌鎖定',
              apply: () =>
                onChangeFilters({
                  ...initialFilters,
                  maxConc90: '10',
                  onlyVwmaBreakout: true,
                }),
            },
            {
              label: '法人買超高息',
              apply: () =>
                onChangeFilters({
                  ...initialFilters,
                  onlyInstBuy: true,
                  minYield: '4',
                }),
            },
            {
              label: '空方破線賣超',
              apply: () =>
                onChangeFilters({
                  ...initialFilters,
                  maAlignment: 'bearish',
                  onlyInstSell: true,
                }),
            },
          ].map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={preset.apply}
              className="th-accent-soft rounded-full border px-2.5 py-1 text-[0.75rem] font-semibold transition hover:opacity-85"
            >
              {preset.label}
            </button>
          ))}
          {savedPresets.map((p) => (
            <div
              key={p.id}
              className="th-surface th-text-sub inline-flex items-center rounded-full border text-[0.75rem]"
            >
              <button
                type="button"
                onClick={() => onChangeFilters({ ...initialFilters, ...p.filters })}
                className="px-2.5 py-1 font-medium hover:text-[var(--accent)]"
                title={`套用自訂策略「${p.name}」`}
              >
                ★ {p.name}
              </button>
              <button
                type="button"
                onClick={() => onDeletePreset(p.id)}
                className="pr-2 opacity-60 hover:text-rose-400 hover:opacity-100"
                title={`刪除自訂策略「${p.name}」`}
                aria-label={`刪除 ${p.name}`}
              >
                ×
              </button>
            </div>
          ))}
          {savingPreset ? (
            <div className="inline-flex items-center gap-1">
              <input
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSave();
                  if (e.key === 'Escape') setSavingPreset(false);
                }}
                placeholder="策略名稱..."
                autoFocus
                className="th-input th-text w-28 rounded-full border px-2.5 py-1 text-xs focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSave}
                className="th-accent-btn rounded-full px-2.5 py-1 text-xs font-semibold"
              >
                儲存
              </button>
              <button
                type="button"
                onClick={() => {
                  setSavingPreset(false);
                  setNewPresetName('');
                }}
                className="th-subtle th-text-muted rounded-full border px-2 py-1 text-xs"
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSavingPreset(true)}
              className="th-subtle th-text-muted rounded-full border border-dashed px-2.5 py-1 text-[0.75rem] font-medium hover:opacity-90"
              title="將目前條件存成自訂策略按鈕（支援跨裝置同步碼）"
            >
              + 存為自訂策略
            </button>
          )}
        </div>

        <div className="grid gap-2.5 sm:grid-cols-4">
          <div className="relative sm:col-span-3">
            <Search className="th-text-muted pointer-events-none absolute top-2.5 left-3 h-4 w-4" />
            <input
              type="text"
              value={filters.search}
              onChange={(e) => onChangeFilters((f) => ({ ...f, search: e.target.value }))}
              placeholder="搜尋台股代號、名稱或產業（例：2330、台積電、半導體）"
              className="th-input w-full rounded-xl border py-2 pr-3 pl-9 text-xs placeholder:opacity-60"
            />
          </div>

          <select
            value={filters.sortBy}
            onChange={(e) =>
              onChangeFilters((f) => ({
                ...f,
                sortBy: e.target.value as ScreenerFilters['sortBy'],
              }))
            }
            className="th-input rounded-xl border px-3 py-2 text-xs"
          >
            <option value="ai_score">排序：AI / 綜合評分</option>
            <option value="quant_score">排序：量化初篩分數</option>
            <option value="pct_1d">排序：單日漲跌幅</option>
            <option value="pct_20d">排序：近 20 日漲幅</option>
            <option value="vol_ratio">排序：量能倍數</option>
            <option value="rsi14">排序：RSI(14)</option>
            <option value="dividend_yield">排序：現金殖利率</option>
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
          <select
            value={filters.maAlignment}
            onChange={(e) =>
              onChangeFilters((f) => ({
                ...f,
                maAlignment: e.target.value as ScreenerFilters['maAlignment'],
              }))
            }
            className="th-input rounded-xl border px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">均線排列：全部</option>
            <option value="bullish">多頭排列</option>
            <option value="neutral">盤整整理</option>
            <option value="bearish">空頭排列</option>
          </select>

          <select
            value={filters.strategy}
            onChange={(e) => onChangeFilters((f) => ({ ...f, strategy: e.target.value }))}
            className="th-input rounded-xl border px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">預設策略：全部</option>
            {(meta?.strategies || []).map((st) => (
              <option key={st.id} value={st.name}>
                {st.name}
              </option>
            ))}
          </select>

          <input
            type="number"
            value={filters.minRsi}
            onChange={(e) => onChangeFilters((f) => ({ ...f, minRsi: e.target.value }))}
            placeholder="RSI 下限"
            className="th-input rounded-xl border px-2.5 py-1.5 font-mono text-xs placeholder:opacity-60"
          />
          <input
            type="number"
            value={filters.maxRsi}
            onChange={(e) => onChangeFilters((f) => ({ ...f, maxRsi: e.target.value }))}
            placeholder="RSI 上限"
            className="th-input rounded-xl border px-2.5 py-1.5 font-mono text-xs placeholder:opacity-60"
          />
          <input
            type="number"
            step="0.1"
            value={filters.minVolRatio}
            onChange={(e) => onChangeFilters((f) => ({ ...f, minVolRatio: e.target.value }))}
            placeholder="最小量比"
            className="th-input rounded-xl border px-2.5 py-1.5 font-mono text-xs placeholder:opacity-60"
          />
          <input
            type="number"
            value={filters.maxPe}
            onChange={(e) => onChangeFilters((f) => ({ ...f, maxPe: e.target.value }))}
            placeholder="PE 上限"
            className="th-input rounded-xl border px-2.5 py-1.5 font-mono text-xs placeholder:opacity-60"
          />
          <input
            type="number"
            step="0.5"
            value={filters.minYield}
            onChange={(e) => onChangeFilters((f) => ({ ...f, minYield: e.target.value }))}
            placeholder="殖利率% ≥"
            className="th-input rounded-xl border px-2.5 py-1.5 font-mono text-xs placeholder:opacity-60"
          />
          <input
            type="number"
            step="1"
            value={filters.maxConc90}
            onChange={(e) => onChangeFilters((f) => ({ ...f, maxConc90: e.target.value }))}
            placeholder="集中度% ≤10"
            className="th-input rounded-xl border px-2.5 py-1.5 font-mono text-xs placeholder:opacity-60"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {(isShortMode
            ? [
                { key: 'onlyInstSell' as const, label: '台股三大法人賣超' },
                { key: 'onlyDistribution' as const, label: '高位籌碼派發' },
                { key: 'onlyMtfResonance' as const, label: '多週期三屏共振' },
                { key: 'onlyInstBuy' as const, label: '台股三大法人買超' },
              ]
            : [
                { key: 'onlyMtfResonance' as const, label: '多週期三屏共振' },
                { key: 'onlyBreakout20d' as const, label: '突破 20 日新高' },
                { key: 'onlyVwmaBreakout' as const, label: 'VWMA 粘合突破' },
                { key: 'onlyMacdCross' as const, label: 'MACD 黃金交叉' },
                { key: 'onlyKdCross' as const, label: 'KD 黃金交叉' },
                { key: 'onlyInstBuy' as const, label: '台股三大法人買超' },
                { key: 'onlyInstSell' as const, label: '台股三大法人賣超' },
                { key: 'onlyDistribution' as const, label: '高位籌碼派發' },
              ]
          ).map((toggle) => (
            <button
              key={toggle.key}
              type="button"
              onClick={() => onChangeFilters((f) => ({ ...f, [toggle.key]: !f[toggle.key] }))}
              className={`rounded-full border px-3 py-1 font-medium transition ${
                filters[toggle.key] ? 'th-accent-soft' : 'th-subtle th-text-sub'
              }`}
            >
              {toggle.label}
            </button>
          ))}

          <button
            type="button"
            onClick={() => onChangeFilters(initialFilters)}
            className="th-text-muted ml-auto text-xs underline hover:opacity-80"
          >
            重設條件
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between text-xs">
        <span className="th-text-sub">
          符合條件：<strong className="th-text font-mono">{filteredScreener.length}</strong> 檔（目前顯示 {visibleList.length} 筆）
        </span>
        {renderViewToggle()}
      </div>

      {viewMode === 'table' ? (
        renderStockTable(visibleList)
      ) : (
        <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
          {visibleList.map((s) => renderStockCard(s, { contextList: visibleList }))}
        </div>
      )}

      {remaining > 0 && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => setVisibleCount((c) => c + 60)}
            className="th-surface th-text-sub rounded-xl border px-5 py-2 text-xs font-semibold transition hover:opacity-85"
          >
            載入更多（+60 筆・剩餘 {remaining} 檔）
          </button>
        </div>
      )}
    </section>
  );
}
