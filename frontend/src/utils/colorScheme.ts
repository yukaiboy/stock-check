/**
 * 全站統一金融語義色表：
 * - 台股模式 ('tw')：正（漲／賺／對 ✓／多頭／高命中／買超／加權）＝ 紅色 (rose)；負（跌／賠／錯 ✕／空頭／低命中／賣超／降權）＝ 綠色 (emerald)
 * - 美股模式 ('us')：正 ＝ 綠色 (emerald)；負 ＝ 紅色 (rose)
 * - 中性／觀望／震盪：統一為琥珀黃 (amber)
 */
export interface SemanticPalette {
  posText: string;
  negText: string;
  warnText: string;
  posBg: string;
  negBg: string;
  warnBg: string;
  posBadge: string;
  negBadge: string;
  warnBadge: string;
  posPill: string;
  negPill: string;
  posBorder: string;
  negBorder: string;
  warnBorder: string;
  posHex: string;
  negHex: string;
  warnHex: string;
  posWord: string;
  negWord: string;
}

export function getSemanticColors(convention: 'tw' | 'us'): SemanticPalette {
  const isTw = convention === 'tw';
  if (isTw) {
    return {
      posText: 'text-rose-400',
      negText: 'text-emerald-400',
      warnText: 'text-amber-400',
      posBg: 'bg-rose-500',
      negBg: 'bg-emerald-500',
      warnBg: 'bg-amber-500',
      posBadge: 'border-rose-500/40 bg-rose-500/15 text-rose-400',
      negBadge: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400',
      warnBadge: 'border-amber-500/40 bg-amber-500/15 text-amber-400',
      posPill: 'bg-rose-500/15 text-rose-400',
      negPill: 'bg-emerald-500/15 text-emerald-400',
      posBorder: 'border-rose-500/35',
      negBorder: 'border-emerald-500/35',
      warnBorder: 'border-amber-500/30',
      posHex: '#f43f5e',
      negHex: '#10b981',
      warnHex: '#f59e0b',
      posWord: '紅',
      negWord: '綠',
    };
  }
  return {
    posText: 'text-emerald-400',
    negText: 'text-rose-400',
    warnText: 'text-amber-400',
    posBg: 'bg-emerald-500',
    negBg: 'bg-rose-500',
    warnBg: 'bg-amber-500',
    posBadge: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400',
    negBadge: 'border-rose-500/40 bg-rose-500/15 text-rose-400',
    warnBadge: 'border-amber-500/40 bg-amber-500/15 text-amber-400',
    posPill: 'bg-emerald-500/15 text-emerald-400',
    negPill: 'bg-rose-500/15 text-rose-400',
    posBorder: 'border-emerald-500/35',
    negBorder: 'border-rose-500/35',
    warnBorder: 'border-amber-500/30',
    posHex: '#10b981',
    negHex: '#f43f5e',
    warnHex: '#f59e0b',
    posWord: '綠',
    negWord: '紅',
  };
}
