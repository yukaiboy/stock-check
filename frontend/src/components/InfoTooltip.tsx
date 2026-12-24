import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle } from 'lucide-react';

interface InfoTooltipProps {
  title: string;
  meaning: string;
  guide: string;
  align?: 'left' | 'center' | 'right';
}

/**
 * 透過 React Portal 掛載至 document.body 的頂層 Tooltip：
 * 永遠不會被 overflow 容器或頂部分頁列裁切，並自動判斷上下翻轉與左右邊界防溢位。
 */
export function InfoTooltip({
  title,
  meaning,
  guide,
  align = 'center',
}: InfoTooltipProps) {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; placeBelow: boolean } | null>(
    null
  );

  const updatePosition = () => {
    const el = btnRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const tooltipWidth = 256;
    const margin = 12;

    // 距離上方不足 170px 時自動改為向下展開，避免被標題列或視窗頂部擋住
    const placeBelow = rect.top < 170;
    const top = placeBelow ? rect.bottom + 8 : rect.top - 8;

    let left =
      align === 'left'
        ? rect.left
        : align === 'right'
          ? rect.right - tooltipWidth
          : rect.left + rect.width / 2 - tooltipWidth / 2;

    left = Math.max(margin, Math.min(window.innerWidth - tooltipWidth - margin, left));
    setCoords({ top, left, placeBelow });
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onScrollOrResize = () => setOpen(false);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open]);

  return (
    <span
      className="inline-flex items-center align-middle"
      onMouseEnter={() => {
        updatePosition();
        setOpen(true);
      }}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        ref={btnRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (!open) updatePosition();
          setOpen((v) => !v);
        }}
        className="th-text-muted inline-flex items-center justify-center rounded-full p-0.5 transition hover:text-[var(--accent)] focus:outline-none"
        aria-label={`${title} 說明`}
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            role="tooltip"
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              width: 256,
              transform: coords.placeBelow ? 'none' : 'translateY(-100%)',
              zIndex: 9999,
            }}
            onClick={(e) => e.stopPropagation()}
            className="th-surface pointer-events-none rounded-xl border border-[var(--border-strong)] p-3 text-left shadow-2xl"
          >
            <div className="th-text text-[0.75rem] font-bold">{title}</div>
            <p className="th-text-sub mt-1 text-[0.6875rem] leading-relaxed">{meaning}</p>
            <div className="th-border mt-1.5 border-t pt-1.5 text-[0.6875rem] leading-relaxed text-[var(--accent)]">
              {guide}
            </div>
          </div>,
          document.body
        )}
    </span>
  );
}
