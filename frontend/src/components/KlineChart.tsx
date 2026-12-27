import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  createChart,
  createSeriesMarkers,
} from 'lightweight-charts';
import type { BenchmarkPoint, ChipPoint, KlinePoint, Market, ThemeId, TradePlan } from '../types';
import { THEMES } from '../utils/themes';
import {
  type ChartMarker,
  aggregateToMonthly,
  aggregateToWeekly,
  calcBollingerBands,
  calcKdSeries,
  calcMacdSeries,
  calcRsiSeries,
  calcSmaSeries,
  calcVwmaSeries,
  detectSignalMarkers,
} from '../utils/kline';

type Timeframe = 'D' | 'W' | 'M';
type RangePreset = '1M' | '3M' | '6M' | '1Y' | '3Y';
type SubPaneA = 'volume' | 'inst_total' | 'foreign' | 'trust';
type SubPaneB = 'macd' | 'kd' | 'rsi' | 'none';

interface KlineChartProps {
  market: Market;
  kline: KlinePoint[];
  chips: ChipPoint[];
  benchmark: BenchmarkPoint[];
  colorConvention: 'tw' | 'us';
  themeId: ThemeId;
  supportPrice?: number;
  resistancePrice?: number;
  tradePlan?: TradePlan;
  backtestMarkers?: ChartMarker[];
  showBacktestMarkers?: boolean;
}

export function KlineChart({
  market,
  kline,
  chips,
  benchmark,
  colorConvention,
  themeId,
  supportPrice,
  resistancePrice,
  tradePlan,
  backtestMarkers,
  showBacktestMarkers = false,
}: KlineChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [timeframe, setTimeframe] = useState<Timeframe>('D');
  const [rangePreset, setRangePreset] = useState<RangePreset>('6M');
  const [showMA, setShowMA] = useState(true);
  const [showVWMA, setShowVWMA] = useState(false);
  const [showBB, setShowBB] = useState(false);
  const [showSignals, setShowSignals] = useState(true);
  const [showLevels, setShowLevels] = useState(true);
  const [showBenchmark, setShowBenchmark] = useState(false);

  const [paneA, setPaneA] = useState<SubPaneA>('volume');
  const [paneB, setPaneB] = useState<SubPaneB>('macd');
  const [tallChart, setTallChart] = useState(false);
  const [hoveredBar, setHoveredBar] = useState<{ bar: KlinePoint; pct: number } | null>(null);

  const bars = useMemo(() => {
    if (timeframe === 'W') return aggregateToWeekly(kline);
    if (timeframe === 'M') return aggregateToMonthly(kline);
    return kline;
  }, [kline, timeframe]);

  const barIndexByDate = useMemo(() => {
    const map = new Map<string, number>();
    bars.forEach((b, idx) => map.set(b.date, idx));
    return map;
  }, [bars]);

  const upColor = colorConvention === 'tw' ? '#ef4444' : '#22c55e';
  const downColor = colorConvention === 'tw' ? '#22c55e' : '#ef4444';

  const latestBarInfo = useMemo(() => {
    if (bars.length === 0) return null;
    const last = bars[bars.length - 1];
    const prev = bars.length >= 2 ? bars[bars.length - 2] : last;
    const pct = prev.close > 0 ? ((last.close - prev.close) / prev.close) * 100 : 0;
    return { bar: last, pct };
  }, [bars]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || bars.length === 0) return;

    const totalHeight = (paneB === 'none' ? 430 : 530) + (tallChart ? 180 : 0);
    const chartTheme = (THEMES[themeId] || THEMES.midnight).chart;

    const chart = createChart(el, {
      width: el.clientWidth,
      height: totalHeight,
      layout: {
        background: { type: ColorType.Solid, color: chartTheme.background },
        textColor: chartTheme.textColor,
        panes: {
          separatorColor: chartTheme.separatorColor,
          separatorHoverColor: 'rgba(56, 189, 248, 0.4)',
          enableResize: true,
        },
      },
      grid: {
        vertLines: { color: chartTheme.gridColor },
        horzLines: { color: chartTheme.gridColor },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
      },
      rightPriceScale: {
        borderColor: chartTheme.borderColor,
      },
      timeScale: {
        borderColor: chartTheme.borderColor,
        timeVisible: false,
      },
    });

    // === Pane 0：主 K 線圖 ===
    const candleSeries = chart.addSeries(
      CandlestickSeries,
      {
        upColor,
        downColor,
        borderVisible: false,
        wickUpColor: upColor,
        wickDownColor: downColor,
      },
      0
    );

    candleSeries.setData(
      bars.map((b) => ({
        time: b.date,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      }))
    );

    // 均線疊加（MA5 / MA20 / MA60 / MA120）
    if (showMA) {
      const maConfigs = [
        { period: 5, color: '#f59e0b', title: 'MA5' },
        { period: 20, color: '#38bdf8', title: 'MA20' },
        { period: 60, color: '#a855f7', title: 'MA60' },
        { period: 120, color: '#ec4899', title: 'MA120' },
      ];
      for (const cfg of maConfigs) {
        const data = calcSmaSeries(bars, cfg.period);
        if (data.length === 0) continue;
        const series = chart.addSeries(
          LineSeries,
          {
            color: cfg.color,
            lineWidth: 1,
            priceLineVisible: false,
            lastValueVisible: false,
            title: cfg.title,
          },
          0
        );
        series.setData(data);
      }
    }

    // 成交量加權均線疊加（VWMA 5 / 13 / 34）
    if (showVWMA) {
      const vwmaConfigs = [
        { period: 5, color: '#14b8a6', title: 'VWMA5' },
        { period: 13, color: '#f97316', title: 'VWMA13' },
        { period: 34, color: '#e11d48', title: 'VWMA34' },
      ];
      for (const cfg of vwmaConfigs) {
        const data = calcVwmaSeries(bars, cfg.period);
        if (data.length === 0) continue;
        const series = chart.addSeries(
          LineSeries,
          {
            color: cfg.color,
            lineWidth: 2,
            lineStyle: 0,
            priceLineVisible: false,
            lastValueVisible: false,
            title: cfg.title,
          },
          0
        );
        series.setData(data);
      }
    }

    // 布林通道疊加
    if (showBB) {
      const bb = calcBollingerBands(bars, 20, 2);
      if (bb.upper.length > 0) {
        for (const [seriesData, color, title] of [
          [bb.upper, 'rgba(56, 189, 248, 0.65)', 'BB上'],
          [bb.lower, 'rgba(56, 189, 248, 0.65)', 'BB下'],
        ] as const) {
          const line = chart.addSeries(
            LineSeries,
            {
              color,
              lineWidth: 1,
              lineStyle: 2,
              priceLineVisible: false,
              lastValueVisible: false,
              title,
            },
            0
          );
          line.setData([...seriesData]);
        }
      }
    }

    // 大盤基準走勢疊加（歸一化至起始視窗的個股價位，一眼比對強弱）
    if (showBenchmark && benchmark.length > 0) {
      const benchByDate = new Map(benchmark.map((b) => [b.date, b.close]));
      const aligned: Array<{ time: string; value: number }> = [];
      let baseStock = 0;
      let baseBench = 0;

      // 依目前縮放區間抓基準起點，讓起點貼合個股價格
      const rangeCount =
        rangePreset === '1M'
          ? 22
          : rangePreset === '3M'
            ? 65
            : rangePreset === '6M'
              ? 130
              : rangePreset === '1Y'
                ? 250
                : bars.length;
      const startIdx = Math.max(0, bars.length - rangeCount);

      for (let i = startIdx; i < bars.length; i++) {
        const bClose = benchByDate.get(bars[i].date);
        if (bClose === undefined) continue;
        if (baseStock === 0) {
          baseStock = bars[i].close;
          baseBench = bClose;
        }
        if (baseBench > 0) {
          aligned.push({
            time: bars[i].date,
            value: Number(((bClose / baseBench) * baseStock).toFixed(2)),
          });
        }
      }

      if (aligned.length > 1) {
        const benchSeries = chart.addSeries(
          LineSeries,
          {
            color: '#94a3b8',
            lineWidth: 2,
            lineStyle: 1,
            priceLineVisible: false,
            title: market === 'TW' ? '加權對比' : 'S&P500對比',
          },
          0
        );
        benchSeries.setData(aligned);
      }
    }

    // 支撐與壓力參考線
    if (showLevels && supportPrice && supportPrice > 0) {
      candleSeries.createPriceLine({
        price: supportPrice,
        color: '#22c55e',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: '支撐',
      });
    }
    if (showLevels && resistancePrice && resistancePrice > 0) {
      candleSeries.createPriceLine({
        price: resistancePrice,
        color: '#f97316',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: '壓力',
      });
    }

    // 個人進出場盈虧比計畫線
    if (tradePlan?.showOnChart) {
      const entry = Number(tradePlan.entryPrice);
      const sl = Number(tradePlan.stopLossPrice);
      const tp = Number(tradePlan.targetPrice);
      if (entry > 0) {
        candleSeries.createPriceLine({
          price: entry,
          color: '#38bdf8',
          lineWidth: 2,
          lineStyle: 0,
          axisLabelVisible: true,
          title: '計畫進場',
        });
      }
      if (sl > 0) {
        candleSeries.createPriceLine({
          price: sl,
          color: '#ef4444',
          lineWidth: 2,
          lineStyle: 2,
          axisLabelVisible: true,
          title: '停損位',
        });
      }
      if (tp > 0) {
        candleSeries.createPriceLine({
          price: tp,
          color: '#10b981',
          lineWidth: 2,
          lineStyle: 2,
          axisLabelVisible: true,
          title: '目標價',
        });
      }
    }

    // K 線訊號標記（優先顯示回測買賣點 B/S，否則顯示技術訊號箭頭）
    const activeMarkers: ChartMarker[] =
      showBacktestMarkers && backtestMarkers && backtestMarkers.length > 0 && timeframe === 'D'
        ? backtestMarkers
        : showSignals
          ? detectSignalMarkers(bars)
          : [];

    if (activeMarkers.length > 0) {
      createSeriesMarkers(candleSeries, activeMarkers);
    }

    // === Pane 1：副圖槽 A（成交量 / 台股三大法人） ===
    const volOrChipSeries = chart.addSeries(
      HistogramSeries,
      {
        priceFormat: paneA === 'volume' ? { type: 'volume' } : { type: 'price', precision: 0, minMove: 1 },
      },
      1
    );

    if (paneA === 'volume' || market !== 'TW' || chips.length === 0) {
      volOrChipSeries.setData(
        bars.map((b) => ({
          time: b.date,
          value: b.volume,
          color: b.close >= b.open ? `${upColor}88` : `${downColor}88`,
        }))
      );
    } else {
      const chipByDate = new Map(chips.map((c) => [c.date, c]));
      const chipData = bars
        .filter((b) => chipByDate.has(b.date))
        .map((b) => {
          const c = chipByDate.get(b.date)!;
          const val =
            paneA === 'foreign' ? c.foreign : paneA === 'trust' ? c.trust : c.total;
          return {
            time: b.date,
            value: val,
            color: val >= 0 ? '#ef4444cc' : '#22c55ecc',
          };
        });
      volOrChipSeries.setData(chipData);
    }

    // === Pane 2：副圖槽 B（MACD / KD / RSI） ===
    if (paneB === 'macd') {
      const macd = calcMacdSeries(bars);
      const histSeries = chart.addSeries(HistogramSeries, { priceLineVisible: false }, 2);
      histSeries.setData(macd.hist);
      const difSeries = chart.addSeries(
        LineSeries,
        { color: '#38bdf8', lineWidth: 1, priceLineVisible: false, title: 'DIF' },
        2
      );
      difSeries.setData(macd.dif);
      const deaSeries = chart.addSeries(
        LineSeries,
        { color: '#f59e0b', lineWidth: 1, priceLineVisible: false, title: 'DEA' },
        2
      );
      deaSeries.setData(macd.dea);
    } else if (paneB === 'kd') {
      const kd = calcKdSeries(bars, 9);
      const kSeries = chart.addSeries(
        LineSeries,
        { color: '#38bdf8', lineWidth: 2, priceLineVisible: false, title: 'K9' },
        2
      );
      kSeries.setData(kd.kSeries);
      const dSeries = chart.addSeries(
        LineSeries,
        { color: '#f59e0b', lineWidth: 2, priceLineVisible: false, title: 'D9' },
        2
      );
      dSeries.setData(kd.dSeries);
      kSeries.createPriceLine({ price: 80, color: 'rgba(239,68,68,0.45)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' });
      kSeries.createPriceLine({ price: 20, color: 'rgba(34,197,94,0.45)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' });
    } else if (paneB === 'rsi') {
      const rsi6 = calcRsiSeries(bars, 6);
      const rsi14 = calcRsiSeries(bars, 14);
      const s14 = chart.addSeries(
        LineSeries,
        { color: '#a855f7', lineWidth: 2, priceLineVisible: false, title: 'RSI14' },
        2
      );
      s14.setData(rsi14);
      const s6 = chart.addSeries(
        LineSeries,
        { color: '#38bdf8', lineWidth: 1, priceLineVisible: false, title: 'RSI6' },
        2
      );
      s6.setData(rsi6);
      s14.createPriceLine({ price: 70, color: 'rgba(239,68,68,0.45)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' });
      s14.createPriceLine({ price: 30, color: 'rgba(34,197,94,0.45)', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' });
    }

    // 調整三個 Pane 的高度比例（主圖佔大宗，副圖簡潔）
    const panes = chart.panes();
    if (panes[0]) panes[0].setStretchFactor(3.4);
    if (panes[1]) panes[1].setStretchFactor(1.1);
    if (panes[2]) panes[2].setStretchFactor(1.3);

    // 十字查價監聽
    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== 'string') {
        setHoveredBar(null);
        return;
      }
      const idx = barIndexByDate.get(param.time);
      if (idx === undefined) return;
      const bar = bars[idx];
      const prev = idx > 0 ? bars[idx - 1] : bar;
      const pct = prev.close > 0 ? ((bar.close - prev.close) / prev.close) * 100 : 0;
      setHoveredBar({ bar, pct });
    });

    // 套用快速時間區間
    const total = bars.length;
    const countMap: Record<RangePreset, number> = {
      '1M': timeframe === 'D' ? 22 : timeframe === 'W' ? 5 : 2,
      '3M': timeframe === 'D' ? 65 : timeframe === 'W' ? 14 : 4,
      '6M': timeframe === 'D' ? 130 : timeframe === 'W' ? 26 : 6,
      '1Y': timeframe === 'D' ? 250 : timeframe === 'W' ? 52 : 12,
      '3Y': total,
    };
    const showCount = countMap[rangePreset];
    if (showCount < total) {
      chart.timeScale().setVisibleLogicalRange({ from: total - showCount, to: total + 3 });
    } else {
      chart.timeScale().fitContent();
    }

    const handleResize = () => {
      if (el) chart.applyOptions({ width: el.clientWidth });
    };
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      chart.remove();
    };
  }, [
    bars,
    barIndexByDate,
    benchmark,
    chips,
    market,
    themeId,
    upColor,
    downColor,
    showMA,
    showVWMA,
    showBB,
    showSignals,
    showLevels,
    showBenchmark,
    supportPrice,
    resistancePrice,
    tradePlan,
    backtestMarkers,
    showBacktestMarkers,
    paneA,
    paneB,
    tallChart,
    rangePreset,
    timeframe,
  ]);

  const displayBar = hoveredBar || latestBarInfo;

  // 計算當前十字查價 K 棒對應的 MA5 / MA20 / MA60 精準讀數
  const displayMaValues = useMemo(() => {
    if (!displayBar) return { ma5: null, ma20: null, ma60: null };
    const idx = barIndexByDate.get(displayBar.bar.date);
    if (idx === undefined) return { ma5: null, ma20: null, ma60: null };
    const avg = (period: number): number | null => {
      if (idx + 1 < period) return null;
      let sum = 0;
      for (let i = idx - period + 1; i <= idx; i += 1) {
        sum += bars[i].close;
      }
      return Number((sum / period).toFixed(2));
    };
    return { ma5: avg(5), ma20: avg(20), ma60: avg(60) };
  }, [displayBar, barIndexByDate, bars]);

  return (
    <div className="space-y-2.5">
      {/* 第一列：週期 + 快速區間 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="th-subtle inline-flex rounded-lg border p-1 text-xs">
          {(['D', 'W', 'M'] as const).map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => setTimeframe(tf)}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                timeframe === tf ? 'th-accent-btn font-semibold' : 'th-text-sub hover:opacity-100'
              }`}
            >
              {tf === 'D' ? '日 K' : tf === 'W' ? '週 K' : '月 K'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="th-subtle inline-flex rounded-lg border p-1 text-[0.75rem]">
            {(['1M', '3M', '6M', '1Y', '3Y'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRangePreset(r)}
                className={`rounded px-2 py-0.5 font-mono transition ${
                  rangePreset === r ? 'th-accent-soft font-semibold' : 'th-text-muted'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setTallChart((v) => !v)}
            className={`rounded-lg border px-2 py-1 text-[0.75rem] font-medium transition ${
              tallChart ? 'th-accent-soft font-semibold' : 'th-subtle th-text-sub hover:opacity-85'
            }`}
            title={tallChart ? '切換回標準圖表高度' : '放大 K 線圖表高度，細節更清晰'}
          >
            {tallChart ? '標準' : '大圖'}
          </button>
        </div>
      </div>

      {/* 第二列：主圖疊加開關 */}
      <div className="flex flex-wrap items-center gap-1.5 text-[0.75rem]">
        {[
          { label: '均線 MA', active: showMA, toggle: () => setShowMA((v) => !v) },
          { label: 'VWMA 5/13/34', active: showVWMA, toggle: () => setShowVWMA((v) => !v) },
          { label: '布林通道', active: showBB, toggle: () => setShowBB((v) => !v) },
          { label: '訊號箭頭', active: showSignals, toggle: () => setShowSignals((v) => !v) },
          { label: '支撐/壓力', active: showLevels, toggle: () => setShowLevels((v) => !v) },
          {
            label: market === 'TW' ? '對比加權' : '對比 S&P500',
            active: showBenchmark,
            toggle: () => setShowBenchmark((v) => !v),
          },
        ].map((btn) => (
          <button
            key={btn.label}
            type="button"
            onClick={btn.toggle}
            className={`rounded-md border px-2.5 py-1 font-medium transition ${
              btn.active ? 'th-accent-soft' : 'th-subtle th-text-sub'
            }`}
          >
            {btn.label}
          </button>
        ))}

        {showBacktestMarkers && (
          <span className="rounded-md border border-emerald-500/50 bg-emerald-500/15 px-2 py-1 text-emerald-400">
            顯示回測買賣點 B/S
          </span>
        )}
      </div>

      {/* 第三列：即時十字查價列 */}
      {displayBar && (
        <div className="th-subtle th-text-sub flex flex-wrap items-center gap-x-3.5 gap-y-1 rounded-xl border px-3 py-1.5 font-mono text-[0.75rem]">
          <span className="th-text font-semibold">{displayBar.bar.date}</span>
          <span>開 {displayBar.bar.open}</span>
          <span>高 {displayBar.bar.high}</span>
          <span>低 {displayBar.bar.low}</span>
          <span>收 {displayBar.bar.close}</span>
          <span
            className={`font-semibold ${
              (colorConvention === 'tw' ? displayBar.pct >= 0 : displayBar.pct < 0)
                ? 'th-price-up-tw'
                : 'th-price-down-tw'
            }`}
          >
            {displayBar.pct >= 0 ? `+${displayBar.pct.toFixed(2)}%` : `${displayBar.pct.toFixed(2)}%`}
          </span>
          <span className="th-text-muted">
            量 {Math.round(displayBar.bar.volume / 1000).toLocaleString()}K
          </span>
          {displayMaValues.ma5 != null && (
            <span className="text-amber-400">MA5 {displayMaValues.ma5}</span>
          )}
          {displayMaValues.ma20 != null && (
            <span className="text-sky-400">MA20 {displayMaValues.ma20}</span>
          )}
          {displayMaValues.ma60 != null && (
            <span className="text-purple-400">MA60 {displayMaValues.ma60}</span>
          )}
        </div>
      )}

      {/* 圖表本體 */}
      <div
        ref={containerRef}
        className="th-border w-full overflow-hidden rounded-xl border shadow-sm"
      />

      {/* 第四列：雙副圖選擇控制 */}
      <div className="th-subtle flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[0.75rem]">
        <div className="flex items-center gap-1.5">
          <span className="th-text-muted">副圖 1：</span>
          {[
            { id: 'volume' as const, label: '成交量' },
            ...(market === 'TW' && chips.length > 0
              ? [
                  { id: 'inst_total' as const, label: '三大法人' },
                  { id: 'foreign' as const, label: '外資' },
                  { id: 'trust' as const, label: '投信' },
                ]
              : []),
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setPaneA(opt.id)}
              className={`rounded px-2 py-0.5 font-medium transition ${
                paneA === opt.id ? 'th-accent-soft' : 'th-text-sub'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <span className="th-text-muted">副圖 2：</span>
          {[
            { id: 'macd' as const, label: 'MACD' },
            { id: 'kd' as const, label: 'KD' },
            { id: 'rsi' as const, label: 'RSI' },
            { id: 'none' as const, label: '關閉' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setPaneB(opt.id)}
              className={`rounded px-2 py-0.5 font-medium transition ${
                paneB === opt.id ? 'th-accent-soft' : 'th-text-sub'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
