import type { FontScale, ThemeId } from '../types';

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  subtitle: string;
  isLight: boolean;
  metaThemeColor: string;
  swatches: [string, string, string]; // [背景, 卡片, 強調色]
  chart: {
    background: string;
    textColor: string;
    gridColor: string;
    borderColor: string;
    separatorColor: string;
    benchmarkColor: string;
  };
}

export const THEMES: Record<ThemeId, ThemeDefinition> = {
  midnight: {
    id: 'midnight',
    name: '極夜藍',
    subtitle: 'Midnight Terminal・專業看盤',
    isLight: false,
    metaThemeColor: '#080d1a',
    swatches: ['#080d1a', '#111a2e', '#38bdf8'],
    chart: {
      background: '#0d1526',
      textColor: '#94a3b8',
      gridColor: 'rgba(148, 163, 184, 0.08)',
      borderColor: 'rgba(148, 163, 184, 0.18)',
      separatorColor: 'rgba(148, 163, 184, 0.2)',
      benchmarkColor: '#94a3b8',
    },
  },
  obsidian: {
    id: 'obsidian',
    name: '純黑 OLED',
    subtitle: 'Obsidian Gold・交易室省電',
    isLight: false,
    metaThemeColor: '#050507',
    swatches: ['#050507', '#111216', '#f59e0b'],
    chart: {
      background: '#090a0d',
      textColor: '#a1a1aa',
      gridColor: 'rgba(161, 161, 170, 0.08)',
      borderColor: 'rgba(161, 161, 170, 0.2)',
      separatorColor: 'rgba(245, 158, 11, 0.22)',
      benchmarkColor: '#a1a1aa',
    },
  },
  editorial: {
    id: 'editorial',
    name: '暖白日間',
    subtitle: 'Editorial Light・護眼紙感',
    isLight: true,
    metaThemeColor: '#f5f2eb',
    swatches: ['#f5f2eb', '#ffffff', '#0284c7'],
    chart: {
      background: '#ffffff',
      textColor: '#475569',
      gridColor: 'rgba(15, 23, 42, 0.07)',
      borderColor: 'rgba(15, 23, 42, 0.14)',
      separatorColor: 'rgba(15, 23, 42, 0.14)',
      benchmarkColor: '#64748b',
    },
  },
  emerald: {
    id: 'emerald',
    name: '墨綠翡翠',
    subtitle: 'Emerald Vault・私銀質感',
    isLight: false,
    metaThemeColor: '#061310',
    swatches: ['#061310', '#0d221c', '#10b981'],
    chart: {
      background: '#0a1c17',
      textColor: '#86a79d',
      gridColor: 'rgba(16, 185, 129, 0.08)',
      borderColor: 'rgba(16, 185, 129, 0.2)',
      separatorColor: 'rgba(16, 185, 129, 0.22)',
      benchmarkColor: '#94a3b8',
    },
  },
};

export const THEME_LIST: ThemeDefinition[] = [
  THEMES.midnight,
  THEMES.obsidian,
  THEMES.editorial,
  THEMES.emerald,
];

export function applyThemeToDocument(themeId: ThemeId): void {
  const def = THEMES[themeId] || THEMES.midnight;
  document.documentElement.setAttribute('data-theme', def.id);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', def.metaThemeColor);
  }
}

export function applyFontScaleToDocument(scale: FontScale): void {
  document.documentElement.style.fontSize = scale === 'large' ? '115%' : '100%';
}
