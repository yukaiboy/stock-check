import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Star, X } from 'lucide-react';
import type { StockSnapshot } from '../types';

interface QuickSearchModalProps {
  stocks: StockSnapshot[];
  watchlist: string[];
  recentKeys?: string[];
  getDisplayScore: (s: StockSnapshot) => number;
  formatPctClass: (pct: number | null | undefined) => string;
  onSelectStock: (s: StockSnapshot, list: StockSnapshot[]) => void;
  onToggleWatch: (s: StockSnapshot) => void;
  onClose: () => void;
}

/**
 * 全站極速查股彈窗（支援 Header 點擊或鍵盤 / 呼叫）：
 * 即時比對台股全市場 + 美股前 10 大龍頭，支援 ↑/↓/Enter/Esc 快捷操作。
 */
export function QuickSearchModal({
  stocks,
  watchlist,
  recentKeys = [],
  getDisplayScore,
  formatPctClass,
  onSelectStock,
  onToggleWatch,
  onClose,
}: QuickSearchModalProps) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const recentStocks = useMemo(() => {
    if (recentKeys.length === 0) return [];
    const map = new Map<string, StockSnapshot>();
    for (const s of stocks) map.set(`${s.market}_${s.symbol}`, s);
    return recentKeys.map((k) => map.get(k)).filter((x): x is StockSnapshot => Boolean(x));
  }, [recentKeys, stocks]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // 未輸入時優先展示自選股，不足則補高分精選
      const watched = stocks.filter((s) => watchlist.includes(`${s.market}_${s.symbol}`));
      const rest = stocks
        .filter((s) => !watchlist.includes(`${s.market}_${s.symbol}`))
        .sort((a, b) => getDisplayScore(b) - getDisplayScore(a));
      return [...watched, ...rest].slice(0, 12);
    }
    const exact: StockSnapshot[] = [];
    const prefix: StockSnapshot[] = [];
    const fuzzy: StockSnapshot[] = [];
    for (const s of stocks) {
      const sym = s.symbol.toLowerCase();
      const name = s.name.toLowerCase();
      if (sym === q || name === q) exact.push(s);
      else if (sym.startsWith(q) || name.startsWith(q)) prefix.push(s);
      else if (sym.includes(q) || name.includes(q) || (s.sector || '').toLowerCase().includes(q)) {
        fuzzy.push(s);
      }
    }
    return [...exact, ...prefix, ...fuzzy].slice(0, 12);
  }, [query, stocks, watchlist, getDisplayScore]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (results.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (i - 1 + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = results[activeIdx] || results[0];
      if (chosen) {
        onSelectStock(chosen, results);
        onClose();
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 px-3 pt-14 backdrop-blur-sm sm:pt-20"
      onClick={onClose}
    >
      <div
        className="th-surface th-border w-full max-w-lg overflow-hidden rounded-2xl border shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="th-border flex items-center gap-2 border-b px-3.5 py-3">
          <Search className="th-text-muted h-4 w-4 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="輸入代號、名稱或產業（如 2330、台積電、半導體、NVDA）..."
            className="th-text w-full bg-transparent text-sm focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="th-text-muted rounded-lg p-1 hover:opacity-80"
            aria-label="關閉搜尋"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2">
          {!query.trim() && recentStocks.length > 0 && (
            <div className="mb-2 px-2">
              <div className="th-text-muted mb-1 text-[0.6875rem]">最近瀏覽</div>
              <div className="flex flex-wrap gap-1.5">
                {recentStocks.map((rs) => (
                  <button
                    key={`${rs.market}_${rs.symbol}`}
                    type="button"
                    onClick={() => {
                      onSelectStock(rs, recentStocks);
                      onClose();
                    }}
                    className="th-subtle th-text inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition hover:border-[var(--accent)]"
                  >
                    <span className="font-mono font-bold">{rs.symbol}</span>
                    <span className="th-text-sub max-w-[72px] truncate">{rs.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="th-text-muted px-2 py-1 text-[0.6875rem]">
            {query.trim()
              ? `找到 ${results.length} 筆結果（↑↓ 選擇・Enter 開啟會診）`
              : '自選與熱門標的（支援代號、中文名、產業搜尋）'}
          </div>
          {results.length === 0 ? (
            <div className="th-text-muted py-8 text-center text-xs">
              找不到符合「{query}」的標的
            </div>
          ) : (
            <div className="space-y-1">
              {results.map((s, idx) => {
                const key = `${s.market}_${s.symbol}`;
                const watched = watchlist.includes(key);
                const pct = s.pct_1d ?? 0;
                const score = getDisplayScore(s);
                const isActive = idx === activeIdx;
                return (
                  <div
                    key={key}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => {
                      onSelectStock(s, results);
                      onClose();
                    }}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition ${
                      isActive ? 'th-accent-soft' : 'th-surface-hover'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="th-accent-soft shrink-0 rounded border px-1.5 py-0.5 text-[0.625rem] font-bold">
                        {s.market}
                      </span>
                      <span className="th-text shrink-0 font-mono text-xs font-bold">
                        {s.symbol}
                      </span>
                      <span className="th-text-sub truncate text-xs font-medium">{s.name}</span>
                      {s.sector && (
                        <span className="th-text-muted hidden truncate text-[0.6875rem] sm:inline">
                          {s.sector}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <div className="text-right font-mono text-xs">
                        <span className={`font-bold ${formatPctClass(s.pct_1d)}`}>{s.close}</span>
                        <span className={`ml-1.5 text-[0.6875rem] ${formatPctClass(s.pct_1d)}`}>
                          {pct >= 0 ? `+${pct.toFixed(2)}%` : `${pct.toFixed(2)}%`}
                        </span>
                      </div>
                      <span className="th-subtle th-text rounded-md border px-1.5 py-0.5 font-mono text-[0.6875rem] font-bold">
                        {score}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatch(s);
                        }}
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
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
