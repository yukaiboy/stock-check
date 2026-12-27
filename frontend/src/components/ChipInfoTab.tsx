import { useState } from 'react';
import { Activity, ExternalLink, HelpCircle, Newspaper } from 'lucide-react';
import type { ChipPoint, ChipProfileBin, NewsItem, StockSnapshot } from '../types';
import type { SemanticPalette } from '../utils/colorScheme';
import { InfoTooltip } from './InfoTooltip';

export type MetricTone = 'good' | 'warn' | 'bad' | 'neutral';

export function toneClasses(tone: MetricTone, sem: SemanticPalette) {
  switch (tone) {
    case 'good':
      return { val: sem.posText, badge: sem.posText, border: sem.posBorder };
    case 'warn':
      return { val: sem.warnText, badge: sem.warnText, border: sem.warnBorder };
    case 'bad':
      return { val: sem.negText, badge: sem.negText, border: sem.negBorder };
    default:
      return { val: 'th-text', badge: 'th-text-muted', border: '' };
  }
}

interface ChipInfoTabProps {
  snap: StockSnapshot;
  chipProfile?: ChipProfileBin[];
  recentChips: ChipPoint[];
  newsList: NewsItem[];
  note: string;
  onChangeNote: (val: string) => void;
  sem: SemanticPalette;
}

/**
 * 個股詳情「籌碼・基本面」分頁：
 * 動態籌碼分布與五步自查清單、基本面三色估值卡、台股三大法人表、個人交易筆記與近期新聞。
 */
export function ChipInfoTab({
  snap,
  chipProfile,
  recentChips,
  newsList,
  note,
  onChangeNote,
  sem,
}: ChipInfoTabProps) {
  const [showChipRules, setShowChipRules] = useState(false);

  return (
    <div className="space-y-4">
      {/* 動態籌碼分布與五步自查面板 */}
      {snap.chip_conc_90 != null && (
        <div className="th-surface space-y-4 rounded-2xl border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[var(--accent)]" />
              <h3 className="th-text text-sm font-bold">動態籌碼分布（換手衰減模型）</h3>
              <span
                className={`rounded-full border px-2 py-0.5 text-[0.6875rem] font-semibold ${
                  snap.chip_stage === 'breakout'
                    ? sem.posBadge
                    : snap.chip_stage === 'accumulation'
                      ? 'border-sky-500/40 bg-sky-500/15 text-sky-400'
                      : snap.chip_stage === 'distribution'
                        ? sem.negBadge
                        : 'th-subtle th-text-sub'
                }`}
              >
                {snap.chip_stage === 'breakout'
                  ? '真控盤突破觀察'
                  : snap.chip_stage === 'accumulation'
                    ? '低位吸籌蓄勢'
                    : snap.chip_stage === 'distribution'
                      ? '高位派發警戒'
                      : '籌碼中性整理'}
              </span>
            </div>
            <span className="th-text-muted inline-flex items-center gap-1 font-mono text-[0.75rem]">
              <span>
                衰減係數 k = {snap.decay_k ?? 1.0}
                {snap.turnover_estimated ? '（均量估算換手）' : '（實收股本換手）'}
              </span>
              <InfoTooltip
                title="歷史換手衰減係數 (k)"
                meaning="控制每日舊籌碼隨換手率被沖掉的速度，系統依 60 日均換手率自動分檔。"
                guide="怎麼看：活躍小盤股用 1.3（偏近期、過濾對倒）；低換手大盤股用 0.85（延長記憶週期）。"
                align="right"
              />
            </span>
          </div>

          {/* 4 張動態籌碼核心指標（交通燈三色分級） */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {[
              (() => {
                const c = snap.chip_conc_90;
                const [tone, sub]: [MetricTone, string] =
                  c < 10
                    ? ['good', '高度鎖定 (<10%)']
                    : c <= 18
                      ? ['warn', '逐步收斂中']
                      : ['bad', '籌碼偏分散'];
                return {
                  label: '90% 籌碼集中度',
                  val: `${c.toFixed(1)}%`,
                  sub,
                  tone,
                  meaning: '九成場內持倉者的成本價格區間寬度，數值越小代表籌碼越集中。',
                  guide: '怎麼看：<10% 為籌碼高度鎖定；7%～8% 極度集中；>20% 代表籌碼分散。',
                  align: 'left' as const,
                };
              })(),
              (() => {
                const wr = snap.winner_ratio;
                const p30 = snap.pct_30d ?? 0;
                const [tone, statusText]: [MetricTone, string] =
                  wr == null
                    ? ['neutral', '無資料']
                    : wr >= 70 && wr <= 92 && p30 <= 20
                      ? ['good', '蓄勢背離']
                      : wr < 35
                        ? ['bad', '套牢盤偏重']
                        : wr > 92
                          ? ['warn', '高檔獲利豐']
                          : ['neutral', '中性分布'];
                return {
                  label: '獲利盤比例',
                  val: wr != null ? `${wr.toFixed(1)}%` : '-',
                  sub: `${statusText}・30日 ${p30 > 0 ? '+' : ''}${p30.toFixed(1)}%`,
                  tone,
                  meaning: '持倉成本低於目前收盤價（處於賺錢狀態）的籌碼占比。',
                  guide: '怎麼看：股價低位平盤（30日漲幅 ≤20%）但獲利盤達 70%～90%，常為主力吸籌尾聲。',
                  align: 'center' as const,
                };
              })(),
              (() => {
                const pen = snap.penetration_ratio;
                const tr = snap.turnover_rate ?? 0;
                const [tone, statusText]: [MetricTone, string] =
                  pen == null
                    ? ['neutral', '無資料']
                    : pen >= 3
                      ? ['good', '控盤輕盈']
                      : pen < 0
                        ? ['bad', '走弱承壓']
                        : tr >= 10 && pen < 1
                          ? ['bad', '爆量低穿透']
                          : ['warn', '動能普通'];
                return {
                  label: '籌碼穿透率',
                  val: pen != null ? pen.toFixed(2) : '-',
                  sub: `${statusText}・換手 ${snap.turnover_rate?.toFixed(2) ?? '-'}%`,
                  tone,
                  meaning: '當日漲跌幅(%) ÷ 當日換手率(%)，衡量主力拉升所遇拋壓輕重。',
                  guide: '怎麼看：上漲日 >=3（甚至 >7）代表控盤輕盈真突破；大漲但穿透率 <1 須防假突破或派發。',
                  align: 'center' as const,
                };
              })(),
              (() => {
                const ok = Boolean(snap.vwma_breakout);
                const tone: MetricTone = ok ? 'good' : 'neutral';
                return {
                  label: 'VWMA 5/13/34',
                  val: ok ? '粘合突破' : '未粘合',
                  sub:
                    snap.vwma5 && snap.vwma34
                      ? `${snap.vwma5} / ${snap.vwma34}`
                      : '成交量加權均線',
                  tone,
                  meaning: '以成交量加權的 5 / 13 / 34 日均線，比一般 SMA 更貼近真實市場成本。',
                  guide: '怎麼看：三線高度粘合且股價收紅站上三線時，屬盈虧比相對佔優的啟動點。',
                  align: 'right' as const,
                };
              })(),
            ].map((card) => {
              const tc = toneClasses(card.tone, sem);
              return (
                <div key={card.label} className={`th-subtle rounded-xl border p-3 ${tc.border}`}>
                  <div className="th-text-muted flex items-center gap-1 text-[0.75rem]">
                    <span>{card.label}</span>
                    <InfoTooltip
                      title={card.label}
                      meaning={card.meaning}
                      guide={card.guide}
                      align={card.align}
                    />
                  </div>
                  <div className={`mt-1 font-mono text-base font-bold ${tc.val}`}>
                    {card.val}
                  </div>
                  <div className={`mt-0.5 text-[0.6875rem] font-medium ${tc.badge}`}>
                    {card.sub}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 橫向籌碼峰分布圖 ＋ 交易前五步自查清單 */}
          <div className="grid gap-4 md:grid-cols-2">
            {chipProfile && chipProfile.length > 0 && (
              <div className="th-subtle rounded-xl border p-3">
                <div className="mb-2 flex items-center justify-between text-[0.75rem]">
                  <span className="th-text inline-flex items-center gap-1 font-semibold">
                    <span>持倉成本籌碼峰分布</span>
                    <InfoTooltip
                      title="持倉成本籌碼峰分布"
                      meaning="顯示各價位目前殘留的持倉比例（柱子越長代表該價位堆積越多籌碼）。"
                      guide="怎麼看：低位單峰集中＝吸籌支撐強；上方藍色長峰＝套牢壓力區；高檔雙峰＝警戒派發。"
                      align="left"
                    />
                  </span>
                  <span className="flex items-center gap-2 text-[0.6875rem]">
                    <span className="flex items-center gap-1 text-rose-400">
                      <span className="inline-block h-2 w-2 rounded-xs bg-rose-500/80" /> 獲利盤
                    </span>
                    <span className="flex items-center gap-1 text-sky-400">
                      <span className="inline-block h-2 w-2 rounded-xs bg-sky-500/60" /> 套牢盤
                    </span>
                  </span>
                </div>
                <div className="flex max-h-52 flex-col-reverse gap-0.5 overflow-y-auto pr-1">
                  {chipProfile.map((bin) => (
                    <div
                      key={bin.price}
                      className="group flex items-center gap-2 text-[0.6875rem]"
                      title={`價位 ${bin.price}｜籌碼占比 ${bin.pct}%（${bin.profit ? '獲利盤' : '套牢盤'}）`}
                    >
                      <span className="th-text-muted w-14 shrink-0 text-right font-mono">
                        {bin.price}
                      </span>
                      <div className="h-2 flex-1 overflow-hidden rounded-xs bg-slate-500/10">
                        <div
                          className={`h-full rounded-xs transition-all ${
                            bin.profit ? 'bg-rose-500/75' : 'bg-sky-500/55'
                          }`}
                          style={{ width: `${Math.max(3, bin.norm)}%` }}
                        />
                      </div>
                      <span className="th-text-muted w-10 shrink-0 font-mono opacity-80">
                        {bin.pct.toFixed(1)}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(() => {
              const isDist = snap.chip_stage === 'distribution';
              const fiveSteps: Array<{
                status: 'pass' | 'wait' | 'danger';
                title: string;
                desc: string;
              }> = [
                {
                  status:
                    (snap.chip_conc_90 ?? 99) < 10 && (snap.avg_turnover_60d ?? 0) >= 0.5
                      ? 'pass'
                      : 'wait',
                  title: '1. 90% 集中度夠低（< 10%）且具流動性',
                  desc: `目前 ${snap.chip_conc_90.toFixed(1)}%，60日均換手 ${snap.avg_turnover_60d?.toFixed(2) ?? '-'}%`,
                },
                {
                  status:
                    (snap.winner_ratio ?? 0) >= 70 &&
                    (snap.winner_ratio ?? 0) <= 92 &&
                    (snap.pct_30d ?? 0) <= 20
                      ? 'pass'
                      : 'wait',
                  title: '2. 價平獲利盤升背離（獲利盤 70～90%）',
                  desc: `獲利盤 ${snap.winner_ratio?.toFixed(1) ?? '-'}%，30日漲幅 ${snap.pct_30d != null ? `${snap.pct_30d > 0 ? '+' : ''}${snap.pct_30d.toFixed(1)}%` : '-'}`,
                },
                {
                  status: 'pass',
                  title: '3. 已依個股股性校準換手衰減係數',
                  desc: `系統自動套用 k = ${snap.decay_k ?? 1.0}（同尺橫向比較）`,
                },
                {
                  status:
                    Boolean(snap.vwma_breakout) || (snap.penetration_ratio ?? 0) >= 3
                      ? 'pass'
                      : 'wait',
                  title: '4. 突破穿透率放大或 VWMA 5/13/34 粘合站上',
                  desc: `穿透率 ${snap.penetration_ratio?.toFixed(2) ?? '-'}｜${snap.vwma_breakout ? 'VWMA 已粘合突破' : '等待突破訊號'}`,
                },
                {
                  status: isDist ? 'danger' : 'pass',
                  title: '5. 無高位爆量派發警訊（一票否決紅線）',
                  desc: isDist
                    ? '紅燈警戒：高檔高換手低穿透率，須嚴防主力派發！'
                    : '尚未出現高檔放量派發背離，進場仍請嚴設停損',
                },
              ];

              const passCount = fiveSteps.filter((st) => st.status === 'pass').length;
              const verdict = isDist
                ? { label: '派發警戒・一票否決', cls: sem.negBadge }
                : passCount === 5
                  ? { label: '5/5 啟動觀察', cls: sem.posBadge }
                  : passCount === 4
                    ? {
                        label: '4/5 蓄勢待發',
                        cls: 'border-sky-500/50 bg-sky-500/15 text-sky-400',
                      }
                    : { label: `${passCount}/5 先行觀望`, cls: sem.warnBadge };

              return (
                <div className="th-subtle flex flex-col justify-between rounded-xl border p-3">
                  <div>
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex items-center gap-2">
                        <span className="th-text text-[0.75rem] font-semibold">
                          動態籌碼五步自查清單
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 font-mono text-[0.6875rem] font-semibold ${verdict.cls}`}
                        >
                          {verdict.label}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowChipRules((v) => !v)}
                        className="th-surface th-text-sub inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[0.6875rem] font-medium transition hover:opacity-85"
                      >
                        <HelpCircle className="h-3 w-3 text-[var(--accent)]" />
                        {showChipRules ? '收起規則' : '規則'}
                      </button>
                    </div>

                    {showChipRules && (
                      <div className="th-surface th-border th-text-sub mb-3 space-y-1 rounded-lg border p-2.5 text-[0.6875rem] leading-relaxed">
                        <div className="th-text font-semibold">判讀原則（綠勾越多越佳）：</div>
                        <div>• <strong>5/5 通過</strong>：籌碼鎖定＋獲利盤蓄勢＋突破訊號＋無派發，屬高勝率啟動觀察。</div>
                        <div>• <strong>4/5 通過</strong>：多數已就緒（通常只差第 4 步突破），適合放自選等發動。</div>
                        <div>• <strong>3/5 以下</strong>：籌碼分散或套牢盤偏重，建議先行觀望。</div>
                        <div>• <strong>第 5 步紅燈 ✕（一票否決）</strong>：高檔爆量低穿透率代表派發風險，優先避開或嚴格停損。</div>
                        <div className="th-text-muted">※ 燈號：綠 ✓ 通過 ／ 黃 ! 未達標等待中 ／ 紅 ✕ 風險否決</div>
                      </div>
                    )}

                    <ul className="space-y-2 text-xs">
                      {fiveSteps.map((step) => (
                        <li key={step.title} className="flex items-start gap-2">
                          <span
                            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[0.6875rem] font-bold ${
                              step.status === 'pass'
                                ? sem.posPill
                                : step.status === 'danger'
                                  ? sem.negPill
                                  : 'bg-amber-500/20 text-amber-400'
                            }`}
                          >
                            {step.status === 'pass' ? '✓' : step.status === 'danger' ? '✕' : '!'}
                          </span>
                          <div className="min-w-0">
                            <div className="th-text text-[0.75rem] font-medium">{step.title}</div>
                            <div className="th-text-muted text-[0.6875rem]">{step.desc}</div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="th-border th-text-muted mt-3 border-t pt-2 text-[0.6875rem]">
                    口訣：<strong className={sem.posText}>5/5 啟動</strong> ·{' '}
                    <strong className="text-sky-400">4/5 蓄勢</strong> ·{' '}
                    <strong className={sem.warnText}>≤3/5 觀望</strong> ·{' '}
                    <strong className={sem.negText}>第5步✕否決</strong>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* 基本面估值卡（交通燈三色分級） */}
      <div className="grid grid-cols-3 gap-2.5">
        {[
          (() => {
            const v = snap.pe_ratio;
            const [tone, status]: [MetricTone, string] =
              v == null
                ? ['neutral', '無公開資料']
                : v > 0 && v <= 20
                  ? ['good', '合理偏低']
                  : v > 20 && v <= 35
                    ? ['warn', '估值適中']
                    : ['bad', '估值偏貴'];
            return {
              label: '本益比 (PE)',
              val: v != null ? `${v.toFixed(2)} 倍` : '無資料',
              tone,
              status,
              meaning: '股價 ÷ 每股盈餘 (EPS)，衡量買進後需要幾年獲利才能回本。',
              guide: '怎麼看：傳統股 <15 倍、科技成長股 <25 倍屬合理；>40 倍估值偏高需靠強動能支撐。',
              align: 'left' as const,
            };
          })(),
          (() => {
            const v = snap.dividend_yield;
            const [tone, status]: [MetricTone, string] =
              v == null
                ? ['neutral', '無公開資料']
                : v >= 4.5
                  ? ['good', '高息防禦']
                  : v >= 2.5
                    ? ['warn', '穩健配息']
                    : ['neutral', '成長低息'];
            return {
              label: '現金殖利率',
              val: v != null ? `${v.toFixed(2)}%` : '無資料',
              tone,
              status,
              meaning: '年度現金股利 ÷ 目前股價，代表每年配息的現金報酬率。',
              guide: '怎麼看：台股 >=4.5% 具備良好下檔防禦力；高成長科技股偏低屬正常現象。',
              align: 'center' as const,
            };
          })(),
          (() => {
            const v = snap.pb_ratio;
            const [tone, status]: [MetricTone, string] =
              v == null
                ? ['neutral', '無公開資料']
                : v > 0 && v <= 1.5
                  ? ['good', '安全邊際']
                  : v <= 4
                    ? ['warn', '合理區間']
                    : ['bad', '溢價偏高'];
            return {
              label: '股價淨值比 (PB)',
              val: v != null ? `${v.toFixed(2)} 倍` : '無資料',
              tone,
              status,
              meaning: '股價 ÷ 每股淨值，衡量股價相對於公司帳面資產的倍數。',
              guide: '怎麼看：PB <1.2 倍在金融/傳產/景氣循環股通常具備帳面價值安全邊際。',
              align: 'right' as const,
            };
          })(),
        ].map((v) => {
          const tc = toneClasses(v.tone, sem);
          return (
            <div
              key={v.label}
              className={`th-surface rounded-xl border p-3 text-center ${tc.border}`}
            >
              <div className="th-text-muted flex items-center justify-center gap-1 text-[0.75rem]">
                <span>{v.label}</span>
                <InfoTooltip
                  title={v.label}
                  meaning={v.meaning}
                  guide={v.guide}
                  align={v.align}
                />
              </div>
              <div className={`mt-1 font-mono text-base font-bold ${tc.val}`}>{v.val}</div>
              <div className={`mt-0.5 text-[0.6875rem] font-medium ${tc.badge}`}>{v.status}</div>
            </div>
          );
        })}
      </div>

      {/* 台股三大法人明細表 */}
      {recentChips.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="mb-2 text-xs font-bold text-white">
            台股三大法人近期買賣超（單位：張）
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400">
                <tr className="border-b border-slate-800">
                  <th className="py-1.5 pr-3">日期</th>
                  <th className="py-1.5 pr-3 text-right">外資</th>
                  <th className="py-1.5 pr-3 text-right">投信</th>
                  <th className="py-1.5 pr-3 text-right">自營商</th>
                  <th className="py-1.5 text-right">合計</th>
                </tr>
              </thead>
              <tbody>
                {recentChips.map((c) => (
                  <tr key={c.date} className="border-b border-slate-800/50 last:border-none">
                    <td className="py-1.5 pr-3 text-slate-300">{c.date}</td>
                    <td className={`py-1.5 pr-3 text-right font-mono ${c.foreign >= 0 ? sem.posText : sem.negText}`}>
                      {c.foreign > 0 ? `+${c.foreign}` : c.foreign}
                    </td>
                    <td className={`py-1.5 pr-3 text-right font-mono ${c.trust >= 0 ? sem.posText : sem.negText}`}>
                      {c.trust > 0 ? `+${c.trust}` : c.trust}
                    </td>
                    <td className={`py-1.5 pr-3 text-right font-mono ${c.dealer >= 0 ? sem.posText : sem.negText}`}>
                      {c.dealer > 0 ? `+${c.dealer}` : c.dealer}
                    </td>
                    <td className={`py-1.5 text-right font-mono font-semibold ${c.total >= 0 ? sem.posText : sem.negText}`}>
                      {c.total > 0 ? `+${c.total}` : c.total}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 個人交易筆記 */}
      <div className="th-surface rounded-2xl border p-4">
        <div className="th-text mb-2 flex items-center justify-between text-xs font-bold">
          <span>個人觀察與交易筆記（自動存於手機本地）</span>
          <span className="th-text-muted font-normal">亦會直顯於自選股卡片，可隨同步碼備份</span>
        </div>
        <textarea
          rows={4}
          value={note}
          onChange={(e) => onChangeNote(e.target.value)}
          placeholder="記錄你的進場理由、觀察重點、法說會日期或操作紀律..."
          className="th-input w-full rounded-xl border p-3 text-xs placeholder:opacity-60"
        />
      </div>

      {/* 近期相關新聞 */}
      {newsList.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="mb-2.5 flex items-center gap-2 text-sm font-bold text-white">
            <Newspaper className="h-4 w-4 text-sky-400" />
            近期相關新聞
          </div>
          <ul className="space-y-2">
            {newsList.map((n, idx) => (
              <li key={`${n.title}-${idx}`}>
                <a
                  href={n.link}
                  target="_blank"
                  rel="noreferrer"
                  className="group flex items-start justify-between gap-2 rounded-lg p-2 text-xs text-slate-300 transition hover:bg-slate-800/70 hover:text-white"
                >
                  <span>
                    {n.source && (
                      <span className="mr-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[0.6875rem] text-sky-300">
                        {n.source}
                      </span>
                    )}
                    {n.title}
                  </span>
                  <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500 group-hover:text-sky-400" />
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
