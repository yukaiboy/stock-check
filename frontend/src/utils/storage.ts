import type { LocalUserData, ThemeId, WatchlistGroup } from '../types';

const STORAGE_KEY = 'stock_check_user_data_v1';
const VALID_THEMES: ThemeId[] = ['midnight', 'obsidian', 'editorial', 'emerald'];

export const DEFAULT_WATCHLIST_GROUPS: WatchlistGroup[] = [
  { id: 'core', name: '核心觀察', keys: [] },
  { id: 'swing', name: '波段潛力', keys: [] },
  { id: 'hedge', name: '避險追蹤', keys: [] },
];

export const DEFAULT_USER_DATA: LocalUserData = {
  watchlist: ['TW_2330', 'TW_2454', 'US_NVDA', 'US_AAPL'],
  enabledSkills: [],
  weightMode: 'default',
  customWeights: {},
  dynamicWeights: {},
  evalHorizon: 5,
  marketBias: 'long',
  dailyScoreLogs: [],
  geminiApiKey: '',
  geminiModel: 'gemini-helium',
  aiProvider: 'gemini',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiApiKey: '',
  openaiModel: 'gpt-4o-mini',
  colorConvention: 'tw',
  theme: 'midnight',
  viewMode: 'cards',
  fontScale: 'normal',
  stockNotes: {},
  tradePlans: {},
  positions: {},
  tradeJournal: [],
  watchlistGroups: DEFAULT_WATCHLIST_GROUPS.map((g) => ({ ...g, keys: [...g.keys] })),
  savedScreenerPresets: [],
};

export function loadUserData(): LocalUserData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_USER_DATA };
    const parsed = JSON.parse(raw) as Partial<LocalUserData>;
    return {
      watchlist: Array.isArray(parsed.watchlist) ? parsed.watchlist : DEFAULT_USER_DATA.watchlist,
      enabledSkills: Array.isArray(parsed.enabledSkills) ? parsed.enabledSkills : [],
      weightMode:
        parsed.weightMode === 'custom' || parsed.weightMode === 'dynamic'
          ? parsed.weightMode
          : 'default',
      customWeights:
        parsed.customWeights && typeof parsed.customWeights === 'object'
          ? parsed.customWeights
          : {},
      dynamicWeights:
        parsed.dynamicWeights && typeof parsed.dynamicWeights === 'object'
          ? parsed.dynamicWeights
          : {},
      evalHorizon:
        parsed.evalHorizon === 1 || parsed.evalHorizon === 20 ? parsed.evalHorizon : 5,
      marketBias: parsed.marketBias === 'short' ? 'short' : 'long',
      dailyScoreLogs: Array.isArray(parsed.dailyScoreLogs)
        ? parsed.dailyScoreLogs.slice(-300)
        : [],
      geminiApiKey: typeof parsed.geminiApiKey === 'string' ? parsed.geminiApiKey : '',
      geminiModel:
        typeof parsed.geminiModel === 'string' && parsed.geminiModel
          ? parsed.geminiModel
          : 'gemini-helium',
      aiProvider: parsed.aiProvider === 'openai' ? 'openai' : 'gemini',
      openaiBaseUrl:
        typeof parsed.openaiBaseUrl === 'string' && parsed.openaiBaseUrl
          ? parsed.openaiBaseUrl
          : 'https://api.openai.com/v1',
      openaiApiKey: typeof parsed.openaiApiKey === 'string' ? parsed.openaiApiKey : '',
      openaiModel:
        typeof parsed.openaiModel === 'string' && parsed.openaiModel
          ? parsed.openaiModel
          : 'gpt-4o-mini',
      colorConvention: parsed.colorConvention === 'us' ? 'us' : 'tw',
      theme: parsed.theme && VALID_THEMES.includes(parsed.theme) ? parsed.theme : 'midnight',
      viewMode: parsed.viewMode === 'table' ? 'table' : 'cards',
      fontScale: parsed.fontScale === 'large' ? 'large' : 'normal',
      stockNotes:
        parsed.stockNotes && typeof parsed.stockNotes === 'object' ? parsed.stockNotes : {},
      tradePlans:
        parsed.tradePlans && typeof parsed.tradePlans === 'object' ? parsed.tradePlans : {},
      positions:
        parsed.positions && typeof parsed.positions === 'object' ? parsed.positions : {},
      tradeJournal: Array.isArray(parsed.tradeJournal)
        ? parsed.tradeJournal.slice(-300)
        : [],
      watchlistGroups: Array.isArray(parsed.watchlistGroups) && parsed.watchlistGroups.length > 0
        ? parsed.watchlistGroups
        : DEFAULT_WATCHLIST_GROUPS.map((g) => ({ ...g, keys: [...g.keys] })),
      savedScreenerPresets: Array.isArray(parsed.savedScreenerPresets)
        ? parsed.savedScreenerPresets.slice(0, 20)
        : [],
    };
  } catch {
    return { ...DEFAULT_USER_DATA };
  }
}

export function saveUserData(data: LocalUserData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // 忽略隱私模式或空間不足錯誤
  }
}

/** 估算 Stock-Check 目前在 localStorage 使用的位元組數（供設定頁健康診斷） */
export function estimateLocalStorageBytes(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || '';
    return new TextEncoder().encode(raw).length;
  } catch {
    return 0;
  }
}

/** 產生安全備份物件（嚴格剔除所有敏感 API Key，避免匯出或同步時外洩） */
function buildSafeBackupPayload(data: LocalUserData) {
  return {
    version: 3,
    exported_at: new Date().toISOString(),
    watchlist: data.watchlist,
    enabledSkills: data.enabledSkills,
    weightMode: data.weightMode,
    customWeights: data.customWeights,
    dynamicWeights: data.dynamicWeights,
    evalHorizon: data.evalHorizon,
    marketBias: data.marketBias,
    dailyScoreLogs: data.dailyScoreLogs.slice(-300),
    colorConvention: data.colorConvention,
    fontScale: data.fontScale,
    stockNotes: data.stockNotes,
    tradePlans: data.tradePlans,
    positions: data.positions,
    tradeJournal: data.tradeJournal.slice(-300),
    watchlistGroups: data.watchlistGroups,
    savedScreenerPresets: data.savedScreenerPresets.slice(0, 20),
  };
}

/** 匯出設定、自選股、交易筆記與盈虧比計畫（不含敏感 API Key） */
export function exportUserBackup(data: LocalUserData): void {
  const safePayload = buildSafeBackupPayload(data);
  const blob = new Blob([JSON.stringify(safePayload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `stock-check-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/** 產生跨裝置剪貼簿同步碼（SC1: 前綴 ＋ UTF-8 安全 Base64，不含 API Key） */
export function encodeSyncCode(data: LocalUserData): string {
  const payload = buildSafeBackupPayload(data);
  // 同步碼為求簡短好傳 LINE，省略大量歷史 dailyScoreLogs（保留最近 30 筆）與交易覆盤保留最近 100 筆
  const compact = {
    ...payload,
    dailyScoreLogs: payload.dailyScoreLogs.slice(-30),
    tradeJournal: payload.tradeJournal.slice(-100),
  };
  const json = JSON.stringify(compact);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `SC1:${btoa(binary)}`;
}

/** 解碼剪貼簿同步碼（亦相容直接貼上 JSON）並安全合併至現有設定 */
export function decodeSyncCode(rawInput: string, current: LocalUserData): LocalUserData {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('同步碼為空');
  }
  let jsonText = trimmed;
  if (trimmed.startsWith('SC1:')) {
    const b64 = trimmed.slice(4).replace(/\s+/g, '');
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    jsonText = new TextDecoder().decode(bytes);
  }
  return parseUserBackup(jsonText, current);
}

/** 匯入備份檔並合併到現有設定 */
export function parseUserBackup(jsonText: string, current: LocalUserData): LocalUserData {
  const parsed = JSON.parse(jsonText) as Partial<LocalUserData>;
  return {
    ...current,
    watchlist: Array.isArray(parsed.watchlist)
      ? Array.from(new Set(parsed.watchlist.filter((x): x is string => typeof x === 'string')))
      : current.watchlist,
    enabledSkills: Array.isArray(parsed.enabledSkills)
      ? parsed.enabledSkills.filter((x): x is string => typeof x === 'string')
      : current.enabledSkills,
    weightMode:
      parsed.weightMode === 'custom' || parsed.weightMode === 'dynamic' || parsed.weightMode === 'default'
        ? parsed.weightMode
        : current.weightMode,
    customWeights:
      parsed.customWeights && typeof parsed.customWeights === 'object'
        ? { ...current.customWeights, ...parsed.customWeights }
        : current.customWeights,
    dynamicWeights:
      parsed.dynamicWeights && typeof parsed.dynamicWeights === 'object'
        ? { ...current.dynamicWeights, ...parsed.dynamicWeights }
        : current.dynamicWeights,
    evalHorizon:
      parsed.evalHorizon === 1 || parsed.evalHorizon === 5 || parsed.evalHorizon === 20
        ? parsed.evalHorizon
        : current.evalHorizon,
    marketBias:
      parsed.marketBias === 'short'
        ? 'short'
        : parsed.marketBias === 'long'
          ? 'long'
          : current.marketBias,
    dailyScoreLogs: Array.isArray(parsed.dailyScoreLogs)
      ? parsed.dailyScoreLogs.slice(-300)
      : current.dailyScoreLogs,
    colorConvention:
      parsed.colorConvention === 'us'
        ? 'us'
        : parsed.colorConvention === 'tw'
          ? 'tw'
          : current.colorConvention,
    fontScale:
      parsed.fontScale === 'large'
        ? 'large'
        : parsed.fontScale === 'normal'
          ? 'normal'
          : current.fontScale,
    stockNotes:
      parsed.stockNotes && typeof parsed.stockNotes === 'object'
        ? { ...current.stockNotes, ...parsed.stockNotes }
        : current.stockNotes,
    tradePlans:
      parsed.tradePlans && typeof parsed.tradePlans === 'object'
        ? { ...current.tradePlans, ...parsed.tradePlans }
        : current.tradePlans,
    positions:
      parsed.positions && typeof parsed.positions === 'object'
        ? { ...current.positions, ...parsed.positions }
        : current.positions,
    tradeJournal: Array.isArray(parsed.tradeJournal)
      ? parsed.tradeJournal.slice(-300)
      : current.tradeJournal,
    watchlistGroups:
      Array.isArray(parsed.watchlistGroups) && parsed.watchlistGroups.length > 0
        ? parsed.watchlistGroups
        : current.watchlistGroups,
    savedScreenerPresets: Array.isArray(parsed.savedScreenerPresets)
      ? parsed.savedScreenerPresets.slice(0, 20)
      : current.savedScreenerPresets,
  };
}
