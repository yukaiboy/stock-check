import { ArrowDown, ArrowUp, GripVertical, StickyNote, Star } from 'lucide-react';
import type { StockSnapshot } from '../types';
import type { SemanticPalette } from '../utils/colorScheme';
import type { PositionPnl, PriceAlertBadge } from '../utils/marketAnalytics';
import { MiniSparkline } from './MacroIndicesPanel';

/** 專業級圓環評分指示器（套用全站紅綠語義） */
function ScoreRing({
  score,
  signal,
  colorConvention,
}: {
  score: number;
  signal: string;
  colorConvention: 'tw' | 'us';
}) {
  const radius = 17;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const offset = circumference - (clamped / 100) * circumference;
  const strokeColor =
    signal === 'bullish'
      ? colorConvention === 'tw'
        ? '#f43f5e'
        : '#10b981'
      : signal === 'bearish'
        ? colorConvention === 'tw'
          ? '#10b981'
          : '#f43f5e'
        : '#f59e0b';

  return (
    <div className="relative flex h-11 w-11 shrink-0 items-center justify-center">
      <svg className="h-11 w-11 -rotate-90" viewBox="0 0 42 42">
        <circle
          cx="21"
          cy="21"
          r={radius}
          fill="none"
          stroke="var(--ring-track)"
          strokeWidth="3.5"
        />
        <circle
          cx="21"
          cy="21"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="3.5"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
        />
      </svg>
      <span className="th-text absolute font-mono text-xs font-bold">{score}</span>
    </div>
  );
}

interface StockCardProps {
  stock: StockSnapshot;
  stockKeyId: string;
  watched: boolean;
  score: number;
  signal: string;
  colorConvention: 'tw' | 'us';
  sem: SemanticPalette;
  isShortMode: boolean;
  isInverseEtf: boolean;
  shortDefensePrice: number | null;
  priceAlert?: PriceAlertBadge | null;
  positionPnl?: PositionPnl | null;
  note?: string;
  isCompared?: boolean;
  onToggleCompare?: () => void;
  batchMode?: boolean;
  batchSelected?: boolean;
  sortable?: boolean;
  index?: number;
  total?: number;
  isDragging?: boolean;
  isDragOver?: boolean;
  formatPctClass: (pct: number | null | undefined) => string;
  onOpen: () => void;
  onToggleWatch: () => void;
  onMove?: (dir: -1 | 1) => void;
  onDragStart?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: () => void;
  onDrop?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
}

/**
 * 精緻個股卡片元件（強制單行標籤 ＋ 觸價紀律警示 ＋ 20 日迷你走勢 ＋ 底部指標置底）
 */
export function StockCard({
  stock: s,
  watched,
  score,
  signal,
  colorConvention,
  sem,
  isShortMode,
  isInverseEtf,
  shortDefensePrice,
  priceAlert,
  positionPnl,
  note,
  isCompared = false,
  onToggleCompare,
  batchMode = false,
  batchSelected = false,
  sortable = false,
  index,
  total,
  isDragging = false,
  isDragOver = false,
  formatPctClass,
  onOpen,
  onToggleWatch,
  onMove,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
}: StockCardProps) {
  const pct = s.pct_1d ?? 0;

  return (
    <div
      draggable={sortable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      onClick={onOpen}
      className={`th-surface th-surface-hover group flex h-full min-w-0 cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border p-3.5 shadow-sm transition-all duration-150 sm:p-4 ${
        isDragging ? 'scale-[0.98] opacity-50' : ''
      } ${
        isDragOver || batchSelected
          ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-transparent'
          : ''
      }`}
    >
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="min-w-0 flex-1 overflow-hidden">
          <div className="flex items-center gap-1.5">
            {batchMode && (
              <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[0.625rem] font-bold ${
                  batchSelected
                    ? 'th-accent-btn border-transparent'
                    : 'th-subtle th-border text-transparent'
                }`}
              >
                ✓
              </span>
            )}
            {sortable && !batchMode && (
              <span
                className="th-text-muted -ml-1 cursor-grab p-0.5 active:cursor-grabbing"
                title="拖拉排序"
                onClick={(e) => e.stopPropagation()}
              >
                <GripVertical className="h-3.5 w-3.5" />
              </span>
            )}
            <span className="th-accent-soft shrink-0 rounded border px-1.5 py-0.5 text-[0.6875rem] font-bold">
              {s.market}
            </span>
            <span className="th-text shrink-0 font-mono text-sm font-bold tracking-tight">
              {s.symbol}
            </span>
            <span className="th-text-sub truncate text-sm font-medium">{s.name}</span>
          </div>

          {/* 第一行：觸價紀律警示（優先）＋ 策略標籤 */}
          <div className="mt-2.5 flex h-6 items-center gap-1.5 overflow-hidden whitespace-nowrap">
            {priceAlert && (
              <span
                title={priceAlert.detail}
                className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[0.6875rem] font-semibold ${
                  priceAlert.tone === 'pos'
                    ? sem.posBadge
                    : priceAlert.tone === 'neg'
                      ? sem.negBadge
                      : sem.warnBadge
                }`}
              >
                {priceAlert.label}
              </span>
            )}
            {(s.ai_analysis?.tags || s.matched_strategies)
              .slice(0, priceAlert ? 1 : 2)
              .map((tag) => (
                <span
                  key={tag}
                  className="th-subtle th-text-sub shrink-0 rounded-md border px-1.5 py-0.5 text-[0.6875rem] font-medium"
                >
                  {tag}
                </span>
              ))}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 text-right sm:gap-2">
          <div className="whitespace-nowrap">
            <div className={`font-mono text-sm font-bold sm:text-base ${formatPctClass(s.pct_1d)}`}>
              {s.close}
            </div>
            <div className={`font-mono text-[0.75rem] font-medium ${formatPctClass(s.pct_1d)}`}>
              {pct >= 0 ? `+${pct.toFixed(2)}%` : `${pct.toFixed(2)}%`}
            </div>
          </div>

          <ScoreRing score={score} signal={signal} colorConvention={colorConvention} />

          {onToggleCompare && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleCompare();
              }}
              className={`rounded-md border px-1.5 py-0.5 font-mono text-[0.6875rem] font-bold transition ${
                isCompared
                  ? 'th-accent-btn border-transparent'
                  : 'th-subtle th-text-muted hover:opacity-85'
              }`}
              title={isCompared ? '移出多股 PK 比較' : '加入多股 PK 比較（最多 4 檔）'}
            >
              PK
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleWatch();
            }}
            className="th-text-muted p-1 transition hover:text-amber-500"
            aria-label="切換自選股"
          >
            <Star
              className="h-4 w-4"
              fill={watched ? '#f59e0b' : 'none'}
              color={watched ? '#f59e0b' : 'currentColor'}
            />
          </button>
        </div>
      </div>

      {/* 第二行：左側放持股損益 / 三屏共振 / 籌碼法人 / 殖利率，右側放近 20 日迷你走勢線 */}
      <div className="mt-2 flex h-7 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap">
          {s.mtf_resonance === 'bull_resonance' && (
            <span
              title="多週期三屏共振：月 K 戰略多頭 ＋ 週 K 縮量回踩就位 ＋ 日 K 二次確認觸發"
              className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[0.6875rem] font-semibold ${sem.posBadge}`}
            >
              三屏共振
            </span>
          )}
          {positionPnl && (
            <span
              title={`${positionPnl.direction === 'short' ? '空單' : '持股'} ${positionPnl.shares.toLocaleString()} 股｜均價 ${positionPnl.avgCost}｜未實現 ${positionPnl.pnlAmount >= 0 ? '+' : ''}${positionPnl.pnlAmount.toLocaleString()}`}
              className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[0.6875rem] font-semibold ${
                positionPnl.pnlAmount >= 0 ? sem.posPill : sem.negPill
              }`}
            >
              {positionPnl.direction === 'short' ? '空' : '持'}{' '}
              {positionPnl.pnlPct >= 0 ? `+${positionPnl.pnlPct}%` : `${positionPnl.pnlPct}%`}
            </span>
          )}
          {s.market === 'TW' && s.inst_total != null && s.inst_total !== 0 && (
            <span
              className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[0.6875rem] font-medium ${
                s.inst_total > 0 ? sem.posPill : sem.negPill
              }`}
            >
              法人 {s.inst_total > 0 ? `+${s.inst_total}` : s.inst_total}張
            </span>
          )}
          {s.dividend_yield != null && s.dividend_yield >= 4 && (
            <span className="shrink-0 rounded-md bg-amber-500/12 px-1.5 py-0.5 font-mono text-[0.6875rem] font-medium text-amber-500">
              息 {s.dividend_yield.toFixed(1)}%
            </span>
          )}
        </div>

        {s.sparkline && s.sparkline.length >= 2 && (
          <MiniSparkline
            values={s.sparkline}
            isUp={(s.pct_20d ?? 0) >= 0}
            colorConvention={colorConvention}
            width={86}
            height={24}
            filled
          />
        )}
      </div>

      {note && note.trim() && (
        <div
          className="th-subtle th-text-sub mt-2 flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[0.6875rem]"
          title={note}
        >
          <StickyNote className="h-3 w-3 shrink-0 text-[var(--accent)]" />
          <span className="truncate">{note.trim()}</span>
        </div>
      )}

      <div className="mt-auto pt-3">
        <div className="th-border th-text-muted flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5 border-t pt-2.5 font-mono text-[0.75rem]">
          {s.foreign_streak >= 3 && (
            <span
              className={`whitespace-nowrap ${s.foreign_streak > 0 ? sem.posText : sem.negText}`}
              title={`外資${s.foreign_streak > 0 ? '連買' : '連賣'} ${Math.abs(s.foreign_streak)} 天`}
            >
              外資{s.foreign_streak > 0 ? '連買' : '連賣'} {Math.abs(s.foreign_streak)}天
            </span>
          )}
          {s.turnover_rate != null && (
            <span className="whitespace-nowrap" title="當日換手率">
              換手 {s.turnover_rate.toFixed(2)}%
            </span>
          )}
          {s.chip_stage && s.chip_stage !== 'neutral' && (
            <span
              className={`whitespace-nowrap ${
                s.chip_stage === 'accumulation'
                  ? 'text-sky-400'
                  : s.chip_stage === 'breakout'
                    ? sem.posText
                    : sem.negText
              }`}
              title={
                s.chip_stage === 'accumulation'
                  ? '低位吸籌蓄勢：換手衰減模型顯示主力仍在收集籌碼'
                  : s.chip_stage === 'breakout'
                    ? '真控盤突破觀察：籌碼高度鎖定且價格突破'
                    : '高位派發警戒：高檔換手放大，主力出貨機率高'
              }
            >
              {s.chip_stage === 'accumulation'
                ? '吸籌'
                : s.chip_stage === 'breakout'
                  ? '突破'
                  : '派發'}
            </span>
          )}
          <span className="whitespace-nowrap" title="RSI(14) 相對強弱指標">
            RSI {s.rsi14?.toFixed(1) ?? '-'}
          </span>
          <span className="whitespace-nowrap" title="量比：當日成交量 / 60 日均量">
            量比 {s.vol_ratio ? `${s.vol_ratio.toFixed(2)}x` : '-'}
          </span>
          <span className="whitespace-nowrap" title="近 20 個交易日漲跌">
            20日 {s.pct_20d != null ? `${s.pct_20d > 0 ? '+' : ''}${s.pct_20d.toFixed(1)}%` : '-'}
          </span>
          {sortable && onMove ? (
            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                disabled={index === 0}
                onClick={() => onMove(-1)}
                className="th-subtle th-text-sub rounded p-1 transition hover:opacity-85 disabled:opacity-30"
                title="向前移動"
                aria-label="向前移動"
              >
                <ArrowUp className="h-3 w-3" />
              </button>
              <button
                type="button"
                disabled={index !== undefined && total !== undefined && index >= total - 1}
                onClick={() => onMove(1)}
                className="th-subtle th-text-sub rounded p-1 transition hover:opacity-85 disabled:opacity-30"
                title="向後移動"
                aria-label="向後移動"
              >
                <ArrowDown className="h-3 w-3" />
              </button>
            </div>
          ) : s.ai_analysis ? (
            isShortMode ? (
              isInverseEtf ? (
                <span
                  className="font-semibold whitespace-nowrap text-[var(--accent)]"
                  title="反向避險 ETF 以買進上漲為主，參考下方支撐作防守"
                >
                  避險防守 {s.ai_analysis.support_price}
                </span>
              ) : (
                <span
                  className={`font-semibold whitespace-nowrap ${sem.negText}`}
                  title="空方防守停損位（優先取上方近端壓力：MA20 → 近20日高點 → 壓力價）"
                >
                  空防 {shortDefensePrice ?? '-'}
                </span>
              )
            ) : (
              <span className="font-semibold whitespace-nowrap text-[var(--accent)]">
                防守 {s.ai_analysis.support_price}
              </span>
            )
          ) : (
            <span className="whitespace-nowrap">
              MA {s.ma_alignment === 'bullish' ? '多頭' : s.ma_alignment === 'bearish' ? '空頭' : '整理'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
