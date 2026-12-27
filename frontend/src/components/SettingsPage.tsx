import { useRef, useState } from 'react';
import {
  Bot,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  KeyRound,
  Palette,
  RefreshCw,
  Sliders,
  Upload,
} from 'lucide-react';
import type {
  LocalUserData,
  MetaInfo,
  SkillManifestItem,
  ThemeId,
  WeightMode,
} from '../types';
import { THEME_LIST } from '../utils/themes';
import {
  decodeSyncCode,
  encodeSyncCode,
  estimateLocalStorageBytes,
  exportUserBackup,
  parseUserBackup,
} from '../utils/storage';

interface SettingsPageProps {
  userData: LocalUserData;
  skills: SkillManifestItem[];
  skillCatalog: Array<{ id: string; display_name: string; weight: number }>;
  effectiveWeights: Record<string, number>;
  meta: MetaInfo | null;
  loadingData: boolean;
  onUpdateUserData: (updater: (prev: LocalUserData) => LocalUserData) => void;
  onSelectTheme: (theme: ThemeId) => void;
  onGoPerformance: () => void;
  onCheckRefresh: () => Promise<void>;
}

export function SettingsPage({
  userData,
  skills,
  skillCatalog,
  effectiveWeights,
  meta,
  loadingData,
  onUpdateUserData,
  onSelectTheme,
  onGoPerformance,
  onCheckRefresh,
}: SettingsPageProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [showSyncPaste, setShowSyncPaste] = useState(false);
  const [syncInput, setSyncInput] = useState('');
  const [refreshStatus, setRefreshStatus] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const handleCopySyncCode = async () => {
    try {
      const code = encodeSyncCode(userData);
      await navigator.clipboard.writeText(code);
      setBackupMessage('已複製跨裝置同步碼（不含 API Key），貼到 LINE 即可在另一台裝置還原！');
    } catch {
      setBackupMessage('無法自動寫入剪貼簿，請改用「匯出 JSON」備份。');
    }
  };

  const handleApplySyncCode = () => {
    try {
      const next = decodeSyncCode(syncInput, userData);
      onUpdateUserData(() => next);
      setSyncInput('');
      setShowSyncPaste(false);
      setBackupMessage(`已透過同步碼還原 ${next.watchlist.length} 檔自選股與設定！`);
    } catch {
      setBackupMessage('同步碼無效：請確認已完整複製 SC1: 開頭字串或 JSON 內容。');
    }
  };

  const handleImportFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const next = parseUserBackup(String(reader.result || ''), userData);
        onUpdateUserData(() => next);
        setBackupMessage(`已成功匯入 ${next.watchlist.length} 檔自選股與筆記設定！`);
      } catch {
        setBackupMessage('匯入失敗：JSON 格式不正確。');
      }
    };
    reader.readAsText(file);
  };

  /** 手動檢查最新盤後資料與 PWA App 版本（免關閉 App） */
  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setRefreshStatus(null);
    try {
      await onCheckRefresh();
      let swUpdated = false;
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          await reg.update();
          if (reg.waiting || reg.installing) {
            swUpdated = true;
          }
        }
      }
      setRefreshStatus(
        swUpdated
          ? '已偵測到新版 App，即將自動重新載入套用...'
          : '已重新載入最新盤後資料，目前為最新版本！'
      );
      if (swUpdated) {
        setTimeout(() => window.location.reload(), 900);
      }
    } catch {
      setRefreshStatus('檢查更新時發生網路錯誤，請稍後再試。');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const buildHash = typeof __APP_GIT_HASH__ !== 'undefined' ? __APP_GIT_HASH__ : 'dev';
  const buildTime = typeof __APP_BUILD_TIME__ !== 'undefined' ? __APP_BUILD_TIME__ : '-';

  return (
    <section className="space-y-4">
      {/* 系統版本與手動檢查最新資料卡片 */}
      <div className="th-surface flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 shadow-sm">
        <div className="min-w-0 space-y-0.5">
          <div className="th-text text-sm font-bold">系統版本與盤後資料狀態</div>
          <div className="th-text-muted font-mono text-[0.75rem]">
            前端版本：build {buildHash}（{buildTime}）
          </div>
          <div className="th-text-muted font-mono text-[0.75rem]">
            盤後資料：{meta ? meta.updated_at.slice(0, 19) : '讀取中'}
          </div>
          {refreshStatus && (
            <div className="pt-1 text-xs font-medium text-emerald-400">{refreshStatus}</div>
          )}
        </div>

        <button
          type="button"
          onClick={() => void handleCheckUpdate()}
          disabled={checkingUpdate || loadingData}
          className="th-accent-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition hover:opacity-90 disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${checkingUpdate || loadingData ? 'animate-spin' : ''}`}
          />
          {checkingUpdate || loadingData ? '檢查更新中...' : '檢查最新資料與版本'}
        </button>
      </div>

      {/* 分析師啟用與自訂權重管理 */}
      <div className="th-surface rounded-2xl border p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="th-text flex items-center gap-2 text-sm font-bold">
            <Sliders className="h-4 w-4 text-[var(--accent)]" />
            分析師啟用與評分權重設定
          </div>
          <div className="th-subtle inline-flex rounded-xl border p-1 text-xs">
            {(
              [
                { id: 'default', label: '系統預設' },
                { id: 'custom', label: '手動自訂' },
                { id: 'dynamic', label: '自動動態權重' },
              ] as Array<{ id: WeightMode; label: string }>
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onUpdateUserData((prev) => ({ ...prev, weightMode: m.id }))}
                className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                  userData.weightMode === m.id ? 'th-accent-btn' : 'th-text-sub'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <p className="th-text-muted mt-1.5 text-xs">
          勾選要參與總分統算的專科分析師；切換至「手動自訂」可自由拖拉權重（系統自動歸一化為 100%），或至「分析師績效」頁開啟依歷史準度調整的「自動動態權重」。
        </p>

        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          {skillCatalog.map((sk) => {
            const isEnabled =
              userData.enabledSkills.length === 0 || userData.enabledSkills.includes(sk.id);
            const effPct = Math.round((effectiveWeights[sk.id] ?? 0) * 100);
            const sliderVal = Math.round((userData.customWeights[sk.id] ?? sk.weight) * 100);

            const toggleEnabled = () => {
              const allIds = skillCatalog.map((x) => x.id);
              const current = userData.enabledSkills.length === 0 ? allIds : userData.enabledSkills;
              if (current.includes(sk.id)) {
                if (current.length <= 1) return;
                onUpdateUserData((prev) => ({
                  ...prev,
                  enabledSkills: current.filter((id) => id !== sk.id),
                }));
              } else {
                const next = [...current, sk.id];
                onUpdateUserData((prev) => ({
                  ...prev,
                  enabledSkills: next.length === allIds.length ? [] : next,
                }));
              }
            };

            return (
              <div
                key={sk.id}
                className={`th-subtle rounded-xl border p-3 transition ${
                  isEnabled ? '' : 'opacity-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-bold">
                    <input
                      type="checkbox"
                      checked={isEnabled}
                      onChange={toggleEnabled}
                      className="h-4 w-4 rounded accent-[var(--accent)]"
                    />
                    <span className="th-text">{sk.display_name}</span>
                  </label>
                  <span className="th-accent-soft rounded border px-2 py-0.5 font-mono text-[0.6875rem] font-bold">
                    實際 {effPct}%
                  </span>
                </div>

                {userData.weightMode === 'custom' && isEnabled && (
                  <div className="mt-2.5 flex items-center gap-2">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={sliderVal}
                      onChange={(e) => {
                        const val = Number(e.target.value) / 100;
                        onUpdateUserData((prev) => ({
                          ...prev,
                          customWeights: { ...prev.customWeights, [sk.id]: val },
                        }));
                      }}
                      className="h-1.5 flex-1 cursor-pointer accent-[var(--accent)]"
                    />
                    <span className="th-text-sub w-10 text-right font-mono text-[0.75rem]">
                      {sliderVal}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <button
            type="button"
            onClick={onGoPerformance}
            className="font-medium text-[var(--accent)] hover:underline"
          >
            前往「分析師績效」驗證準度與計算動態權重 →
          </button>
          <button
            type="button"
            onClick={() =>
              onUpdateUserData((prev) => ({
                ...prev,
                enabledSkills: [],
                weightMode: 'default',
                customWeights: {},
              }))
            }
            className="th-text-muted underline hover:opacity-80"
          >
            重設為全部啟用與系統預設權重
          </button>
        </div>
      </div>

      {/* 4 套金融主題大卡選擇 */}
      <div className="th-surface rounded-2xl border p-4 shadow-sm">
        <div className="th-text flex items-center gap-2 text-sm font-bold">
          <Palette className="h-4 w-4 text-[var(--accent)]" />
          介面與 K 線圖表主題（即時同步套用）
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {THEME_LIST.map((t) => {
            const active = userData.theme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTheme(t.id)}
                className={`flex flex-col rounded-2xl border p-3 text-left transition ${
                  active
                    ? 'th-accent-soft ring-2 ring-[var(--accent)]'
                    : 'th-subtle hover:opacity-90'
                }`}
              >
                <div
                  className="mb-2.5 flex h-12 w-full items-end justify-between rounded-xl border p-2"
                  style={{
                    backgroundColor: t.swatches[0],
                    borderColor: t.swatches[2],
                  }}
                >
                  <div className="flex gap-1">
                    <span className="h-4 w-4 rounded" style={{ backgroundColor: t.swatches[1] }} />
                    <span className="h-4 w-8 rounded" style={{ backgroundColor: t.swatches[2] }} />
                  </div>
                  {active && (
                    <span
                      className="rounded-full p-0.5 text-white"
                      style={{ backgroundColor: t.swatches[2] }}
                    >
                      <Check className="h-3 w-3" />
                    </span>
                  )}
                </div>
                <div className="th-text text-xs font-bold">{t.name}</div>
                <div className="th-text-muted mt-0.5 text-[0.6875rem]">{t.subtitle}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* AI 會診 API 設定（Gemini 原生 / OpenAI 相容） */}
      <div className="th-surface rounded-2xl border p-4 shadow-sm">
        <div className="th-text flex items-center gap-2 text-sm font-bold">
          <KeyRound className="h-4 w-4 text-[var(--accent)]" />
          個人 AI API Key（選填，用於任意個股即時 AI 會診）
        </div>
        <p className="th-text-muted mt-1 text-xs">
          此金鑰僅儲存在你的手機瀏覽器本地（localStorage），絕不會上傳至任何伺服器（直接傳你所選的 AI 供應商）。
        </p>

        <div className="mt-3 flex gap-2 text-xs">
          <button
            type="button"
            onClick={() => onUpdateUserData((p) => ({ ...p, aiProvider: 'gemini' }))}
            className={`flex-1 rounded-xl border py-2 font-medium transition ${
              userData.aiProvider === 'gemini' ? 'th-accent-soft' : 'th-subtle th-text-sub'
            }`}
          >
            Gemini（免費）
          </button>
          <button
            type="button"
            onClick={() => onUpdateUserData((p) => ({ ...p, aiProvider: 'openai' }))}
            className={`flex-1 rounded-xl border py-2 font-medium transition ${
              userData.aiProvider === 'openai' ? 'th-accent-soft' : 'th-subtle th-text-sub'
            }`}
          >
            OpenAI 相容 API
          </button>
        </div>

        {userData.aiProvider === 'gemini' ? (
          <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
            <input
              type="password"
              value={userData.geminiApiKey}
              onChange={(e) =>
                onUpdateUserData((prev) => ({ ...prev, geminiApiKey: e.target.value }))
              }
              placeholder="貼上你的 Gemini API Key"
              className="th-input rounded-xl border px-3 py-2 text-xs sm:col-span-2"
            />
            <input
              type="text"
              value={userData.geminiModel}
              onChange={(e) =>
                onUpdateUserData((prev) => ({ ...prev, geminiModel: e.target.value }))
              }
              placeholder="模型名稱（預設 gemini-helium）"
              className="th-input rounded-xl border px-3 py-2 font-mono text-xs"
            />
          </div>
        ) : (
          <div className="mt-3 grid gap-2.5">
            <div className="grid gap-2.5 sm:grid-cols-3">
              <input
                type="password"
                value={userData.openaiApiKey}
                onChange={(e) =>
                  onUpdateUserData((prev) => ({ ...prev, openaiApiKey: e.target.value }))
                }
                placeholder="API Key（sk-... 或供應商金鑰）"
                className="th-input rounded-xl border px-3 py-2 text-xs sm:col-span-2"
              />
              <input
                type="text"
                value={userData.openaiModel}
                onChange={(e) =>
                  onUpdateUserData((prev) => ({ ...prev, openaiModel: e.target.value }))
                }
                placeholder="模型名稱（預設 gpt-4o-mini）"
                className="th-input rounded-xl border px-3 py-2 font-mono text-xs"
              />
            </div>
            <input
              type="url"
              value={userData.openaiBaseUrl}
              onChange={(e) =>
                onUpdateUserData((prev) => ({ ...prev, openaiBaseUrl: e.target.value }))
              }
              placeholder="Base URL（如 https://api.openai.com/v1、https://openrouter.ai/api/v1、http://localhost:11434/v1）"
              className="th-input rounded-xl border px-3 py-2 font-mono text-xs"
            />
            <p className="th-text-muted text-[0.6875rem]">
              支援任何 OpenAI 相容端點：OpenAI、OpenRouter、Groq、Ollama、LM Studio、vLLM 等。
              部分供應商不支援 json_schema 結構化輸出，若解析失敗請改用支援 structured output 的模型。
            </p>
          </div>
        )}
      </div>

      {/* 漲跌配色、字體大小與備份匯出 */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="th-surface rounded-2xl border p-4 shadow-sm">
          <h3 className="th-text text-sm font-bold">漲跌顏色習慣</h3>
          <div className="mt-3 flex gap-2 text-xs">
            <button
              type="button"
              onClick={() => onUpdateUserData((p) => ({ ...p, colorConvention: 'tw' }))}
              className={`flex-1 rounded-xl border py-2 font-medium transition ${
                userData.colorConvention === 'tw' ? 'th-accent-soft' : 'th-subtle th-text-sub'
              }`}
            >
              台股（紅漲綠跌）
            </button>
            <button
              type="button"
              onClick={() => onUpdateUserData((p) => ({ ...p, colorConvention: 'us' }))}
              className={`flex-1 rounded-xl border py-2 font-medium transition ${
                userData.colorConvention === 'us' ? 'th-accent-soft' : 'th-subtle th-text-sub'
              }`}
            >
              美股（綠漲紅跌）
            </button>
          </div>
        </div>

        <div className="th-surface rounded-2xl border p-4 shadow-sm">
          <h3 className="th-text text-sm font-bold">字體大小</h3>
          <div className="mt-3 flex gap-2 text-xs">
            <button
              type="button"
              onClick={() => onUpdateUserData((p) => ({ ...p, fontScale: 'normal' }))}
              className={`flex-1 rounded-xl border py-2 font-medium transition ${
                userData.fontScale === 'normal' ? 'th-accent-soft' : 'th-subtle th-text-sub'
              }`}
            >
              標準（100%）
            </button>
            <button
              type="button"
              onClick={() => onUpdateUserData((p) => ({ ...p, fontScale: 'large' }))}
              className={`flex-1 rounded-xl border py-2 font-medium transition ${
                userData.fontScale === 'large' ? 'th-accent-soft' : 'th-subtle th-text-sub'
              }`}
            >
              放大（115%）
            </button>
          </div>
        </div>

        <div className="th-surface rounded-2xl border p-4 shadow-sm">
          <h3 className="th-text text-sm font-bold">自選股、筆記與試算備份</h3>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <button
              type="button"
              onClick={handleCopySyncCode}
              className="th-accent-soft inline-flex items-center justify-center gap-1.5 rounded-xl border py-2 font-semibold transition hover:opacity-85"
              title="複製不含 API Key 的同步碼，可透過 LINE 貼到手機或電腦還原"
            >
              <Copy className="h-3.5 w-3.5" /> 複製同步碼
            </button>
            <button
              type="button"
              onClick={() => setShowSyncPaste((v) => !v)}
              className="th-subtle th-text inline-flex items-center justify-center gap-1.5 rounded-xl border py-2 font-medium transition hover:opacity-85"
            >
              <ClipboardPaste className="h-3.5 w-3.5" /> 貼上同步碼
            </button>
            <button
              type="button"
              onClick={() => exportUserBackup(userData)}
              className="th-subtle th-text inline-flex items-center justify-center gap-1.5 rounded-xl border py-2 font-medium transition hover:opacity-85"
            >
              <Download className="h-3.5 w-3.5" /> 匯出 JSON
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="th-subtle th-text inline-flex items-center justify-center gap-1.5 rounded-xl border py-2 font-medium transition hover:opacity-85"
            >
              <Upload className="h-3.5 w-3.5" /> 匯入 JSON
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => handleImportFile(e.target.files?.[0])}
            />
          </div>
          {showSyncPaste && (
            <div className="mt-2.5 space-y-2">
              <textarea
                rows={2}
                value={syncInput}
                onChange={(e) => setSyncInput(e.target.value)}
                placeholder="請貼上 SC1:... 同步碼（不會覆蓋您的本機 API Key）"
                className="th-input th-text w-full rounded-xl border px-3 py-2 font-mono text-xs focus:outline-none"
              />
              <div className="flex justify-end gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setShowSyncPaste(false);
                    setSyncInput('');
                  }}
                  className="th-subtle th-text-sub rounded-lg border px-3 py-1"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleApplySyncCode}
                  disabled={!syncInput.trim()}
                  className="th-accent-btn rounded-lg px-3 py-1 font-semibold disabled:opacity-40"
                >
                  套用還原
                </button>
              </div>
            </div>
          )}
          {backupMessage && <p className="mt-2 text-xs text-emerald-500">{backupMessage}</p>}

          {/* 本機儲存空間與資料健康診斷 */}
          {(() => {
            const usedKb = (estimateLocalStorageBytes() / 1024).toFixed(1);
            const posCount = Object.values(userData.positions).filter(
              (p) => Number(p.shares) > 0 && Number(p.avgCost) > 0
            ).length;
            return (
              <div className="th-border mt-3 space-y-1.5 border-t pt-2.5 text-[0.6875rem]">
                <div className="th-text-muted flex flex-wrap items-center justify-between gap-2 font-mono">
                  <span>本機用量：{usedKb} KB / 5,120 KB</span>
                  <span>
                    自選 {userData.watchlist.length} · 持股 {posCount} · 覆盤{' '}
                    {userData.tradeJournal.length} · 策略 {userData.savedScreenerPresets.length}
                  </span>
                </div>
                {userData.dailyScoreLogs.length > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="th-text-muted">
                      實盤打卡暫存：{userData.dailyScoreLogs.length} 筆
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateUserData((p) => ({ ...p, dailyScoreLogs: [] }));
                        setBackupMessage('已清理舊實盤打卡暫存（自選股、持股與覆盤皆完整保留）。');
                      }}
                      className="text-xs font-medium text-[var(--accent)] hover:underline"
                    >
                      清理舊打卡紀錄
                    </button>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>

      {/* 已載入的標準 Agent Skills 總覽 */}
      <div className="th-surface rounded-2xl border p-4 shadow-sm">
        <div className="th-text flex items-center gap-2 text-sm font-bold">
          <Bot className="h-4 w-4 text-[var(--accent)]" />
          已載入的專科 Agent Skills ({skills.length})
        </div>
        <p className="th-text-muted mt-1 text-xs">
          只要在專案 <code className="text-[var(--accent)]">skills/</code> 目錄新增或修改{' '}
          <code className="text-[var(--accent)]">SKILL.md</code>，排程與本 App 會自動同步套用。
        </p>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {skills.map((sk) => (
            <div key={sk.id} className="th-subtle rounded-xl border p-3">
              <div className="flex items-center justify-between">
                <span className="th-text text-xs font-bold">{sk.display_name}</span>
                <span className="th-accent-soft rounded border px-1.5 py-0.5 font-mono text-[0.6875rem] font-semibold">
                  權重 {Math.round(sk.weight * 100)}%
                </span>
              </div>
              <p className="th-text-sub mt-1.5 text-xs leading-relaxed">{sk.description}</p>
              <div className="th-text-muted mt-2 font-mono text-[0.6875rem]">{sk.path}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
