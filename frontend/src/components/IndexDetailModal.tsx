import { useEffect, useState } from 'react';
import { Loader2, TrendingUp, X } from 'lucide-react';
import type { LocalUserData, MarketIndexDetail, MarketIndexSummary } from '../types';
import { KlineChart } from './KlineChart';

interface IndexDetailModalProps {
  index: MarketIndexSummary;
  userData: LocalUserData;
  updatedAt?: string;
  onClose: () => void;
}

export function IndexDetailModal({ index, userData, updatedAt, onClose }: IndexDetailModalProps) {
  const [detail, setDetail] = useState<MarketIndexDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(`./data/kline/IDX_${index.id}.json`)
      .then((res) => {
        if (!res.ok) throw new Error('讀取指數 K 線失敗');
        return res.json() as Promise<MarketIndexDetail>;
      })
      .then((data) => {
        if (active) setDetail(data);
      })
      .catch(() => {
        if (active) setDetail(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [index.id]);

  const pct = index.pct_1d;
  const isUp = pct >= 0;
  const priceColor =
    userData.colorConvention === 'tw'
      ? isUp
        ? 'th-price-up-tw'
        : 'th-price-down-tw'
      : isUp
        ? 'th-price-down-tw'
        : 'th-price-up-tw';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-3">
      <div className="th-app th-border flex h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl border shadow-2xl sm:rounded-2xl">
        {/* 頂部指數標題列 */}
        <div className="th-surface th-border flex items-center justify-between border-b px-4 py-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="th-accent-soft inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[0.75rem] font-bold">
                <TrendingUp className="h-3 w-3" />
                {index.market} 指數
              </span>
              <h2 className="th-text text-lg font-bold">{index.name}</h2>
              <span className="th-text-muted font-mono text-xs">{index.ticker}</span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs">
              <span className={`font-mono text-base font-bold ${priceColor}`}>
                {index.close.toLocaleString()}
                {index.unit}
              </span>
              <span className={`font-mono font-semibold ${priceColor}`}>
                {index.change >= 0 ? `+${index.change}` : index.change} (
                {pct >= 0 ? `+${pct.toFixed(2)}%` : `${pct.toFixed(2)}%`})
              </span>
              <span className="th-text-muted font-mono">
                更新：{updatedAt || index.date}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="th-subtle th-text-sub rounded-lg border p-2 transition hover:opacity-80"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3 年完整 K 線與副圖區 */}
        <div className="flex-1 overflow-y-auto p-4">
          {loading ? (
            <div className="th-surface th-text-muted flex h-80 items-center justify-center rounded-xl border text-sm">
              <Loader2 className="mr-2 h-5 w-5 animate-spin text-[var(--accent)]" />
              載入 {index.name} 近 3 年走勢與副圖指標中...
            </div>
          ) : detail && detail.kline.length > 0 ? (
            <KlineChart
              market={index.market}
              kline={detail.kline}
              chips={[]}
              benchmark={[]}
              colorConvention={userData.colorConvention}
              themeId={userData.theme}
            />
          ) : (
            <div className="th-surface th-text-muted rounded-xl border p-8 text-center text-sm">
              暫無此指數的歷史 K 線資料。
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
