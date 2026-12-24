import { GoogleGenAI } from '@google/genai';
import type { AiAnalysis, NewsItem, SkillManifestItem, StockSnapshot } from '../types';

const OUTLOOK_SCHEMA = {
  type: 'object',
  properties: {
    direction: {
      type: 'string',
      enum: ['up', 'flat', 'down'],
      description: '明日（下一個交易日）多空方向預判：up=看漲、flat=震盪、down=看跌',
    },
    confidence: {
      type: 'integer',
      description: '明日預判信心度（50 到 95 整數）',
    },
    reason: {
      type: 'string',
      description: '一句話繁體中文明日走勢判斷依據（不超過 35 字）',
    },
  },
  required: ['direction', 'confidence', 'reason'],
};

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    overall_score: { type: 'integer', description: '綜合評分 0 到 100' },
    signal: { type: 'string', enum: ['bullish', 'neutral', 'bearish'] },
    tags: { type: 'array', items: { type: 'string' } },
    support_price: { type: 'number' },
    resistance_price: { type: 'number' },
    summary: { type: 'string' },
    next_day_outlook: OUTLOOK_SCHEMA,
    skill_reports: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          skill_id: { type: 'string' },
          display_name: { type: 'string' },
          score: { type: 'integer' },
          signal: { type: 'string', enum: ['bullish', 'neutral', 'bearish'] },
          comment: { type: 'string' },
          next_day_outlook: OUTLOOK_SCHEMA,
        },
        required: [
          'skill_id',
          'display_name',
          'score',
          'signal',
          'comment',
          'next_day_outlook',
        ],
      },
    },
  },
  required: [
    'overall_score',
    'signal',
    'tags',
    'support_price',
    'resistance_price',
    'summary',
    'next_day_outlook',
    'skill_reports',
  ],
};

/**
 * 瀏覽器端即時呼叫 Gemini API，套用使用者勾選的專科 Agent Skills 進行會診。
 * API Key 僅存在於使用者手機本地 localStorage，不會上傳至任何第三方伺服器。
 */
export async function runLiveSkillAnalysis(params: {
  apiKey: string;
  model: string;
  snapshot: StockSnapshot;
  news: NewsItem[];
  skills: SkillManifestItem[];
  provider?: 'gemini' | 'openai';
  baseUrl?: string;
}): Promise<AiAnalysis> {
  const { apiKey, model, snapshot, news, skills } = params;
  const provider = params.provider ?? 'gemini';
  if (!apiKey.trim()) {
    throw new Error(
      provider === 'openai'
        ? '請先至「設定」頁面輸入 OpenAI 相容 API 的 API Key 與 Base URL。'
        : '請先至「設定」頁面輸入你的免費 Gemini API Key。'
    );
  }
  if (skills.length === 0) {
    throw new Error('請至少勾選一個專科 Agent Skill。');
  }

  const skillBlocks = skills
    .map(
      (sk) =>
        `=== 專科 Skill：${sk.display_name} (id: ${sk.id}, 權重: ${sk.weight}) ===\n${sk.content}`
    )
    .join('\n\n');

  const systemInstruction =
    '【語言規定】所有輸出文字（summary、reason、comment、tags 等欄位）一律使用繁體中文（正體中文，台港澳繁體字形，台股用語）。' +
    '嚴禁輸出簡體中文：若草稿出現簡化字形（如 与/與、们/們、个/個、为/為、说/說、对/對、发/發、会/會、涨/漲、跌、盘/盤、线/線、码/碼、筹/籌、业/業、绩/績、风/風、险/險、价/價、买/買、卖/賣、东/東、资/資、产/產、场/場、经/經、营/營、类/類、标/標、题/題、时/時、间/間、实/實、现/現、关/關、联/聯、数/數、据/據、结/結、论/論、评/評、报/報、总/總、压/壓、撑/撐、获/獲、换/換、离/離、规/規、则/則），' +
    '輸出前必須逐字轉換為對應繁體字形。此規定優先於下方任何 Skill 內容中的用語。\n\n' +
    '你是一個由多位專科 Agent Skill 組成的多角度股票分析團隊。\n' +
    '請嚴格遵守下方每個專科 SKILL.md 的分析準則與評分標準，分別獨立產出各專科的評分、觀點與「明日（下一個交易日）多空預測（direction: up/flat/down、confidence: 50~95、reason: 一句話依據）」，' +
    '最後彙整綜合評分（0～100）、多空訊號、綜合明日多空預測（next_day_outlook）、關鍵支撐與壓力價位以及繁體中文白話總結。\n' +
    '不可捏造未提供的數據或新聞。\n\n' +
    skillBlocks;

  const newsText =
    news.length > 0
      ? news.map((n) => `- [${n.source || '新聞'}] ${n.title}`).join('\n')
      : '（近期無顯著新聞資料）';

  const userInput =
    `請針對以下個股資料進行多專科 Skill 會診（必須為以下每個 skill_id 產出對應的 skill_reports）：${JSON.stringify(
      skills.map((s) => s.id)
    )}\n\n` +
    `【個股量化與籌碼數據】\n${JSON.stringify(snapshot, null, 2)}\n\n` +
    `【近期新聞標題】\n${newsText}\n\n` +
    `再次提醒：所有文字欄位（summary、reason、comment、tags）必須以繁體中文（正體中文）輸出，嚴禁簡體字。`;

  let rawText = '';
  let targetModel = model;

  if (provider === 'openai') {
    // OpenAI 相容 API（OpenAI / OpenRouter / Ollama / LM Studio / vLLM 等）
    const baseUrl = (params.baseUrl || '').trim().replace(/\/+$/, '');
    if (!baseUrl) {
      throw new Error('請至「設定」頁面填寫 OpenAI 相容 API 的 Base URL（例如 https://api.openai.com/v1）。');
    }
    targetModel = model || 'gpt-4o-mini';

    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: targetModel,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: userInput },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'skill_consult', strict: true, schema: RESPONSE_SCHEMA },
        },
      }),
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(`OpenAI 相容 API 錯誤 (${resp.status})：${errBody.slice(0, 200) || resp.statusText}`);
    }

    const data = (await resp.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    rawText = (data.choices?.[0]?.message?.content || '').trim();
  } else {
    const ai = new GoogleGenAI({ apiKey: apiKey.trim() });
    targetModel = model || 'gemini-helium';

    // 優先使用新版 Interactions API，若套件版本尚未包含則自動相容 generateContent
    const aiAny = ai as unknown as Record<string, unknown>;
    if (
      aiAny.interactions &&
      typeof (aiAny.interactions as { create?: unknown }).create === 'function'
    ) {
      const interactionsApi = aiAny.interactions as {
        create: (req: Record<string, unknown>) => Promise<{ output_text?: string }>;
      };
      const interaction = await interactionsApi.create({
        model: targetModel,
        system_instruction: systemInstruction,
        input: userInput,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: RESPONSE_SCHEMA,
        },
      });
      rawText = (interaction.output_text || '').trim();
    } else {
      const resp = await ai.models.generateContent({
        model: targetModel,
        contents: userInput,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
        },
      });
      rawText = (resp.text || '').trim();
    }
  }

  if (!rawText) {
    throw new Error(provider === 'openai' ? 'API 回傳空內容，請稍後再試。' : 'Gemini 回傳空內容，請稍後再試。');
  }

  const parsed = JSON.parse(rawText) as Omit<AiAnalysis, 'mode' | 'model'>;
  warnIfSimplifiedChinese(parsed);
  return {
    ...parsed,
    mode: provider === 'openai' ? 'live_openai' : 'live_gemini',
    model: targetModel,
  };
}

/** 股票分析語境高頻簡體字表（用於輸出後偵測警告） */
const SIMPLIFIED_CHARS = new Set(
  '与们为说对应当发会涨盘线码筹业绩风险价买卖东资产场经营类标题时间实现关联数据结论评报告总压撑突破度获利例换手离规则荡张银证监购减回购库藏权债货币货胀缩涨临难观欢鸡鸟麦黄党点'
);

/** 偵測回傳內容是否摻雜簡體字，僅於 console 警告，不改寫內容 */
function warnIfSimplifiedChinese(analysis: Omit<AiAnalysis, 'mode' | 'model'>): void {
  const texts: string[] = [analysis.summary ?? ''];
  if (analysis.next_day_outlook?.reason) texts.push(analysis.next_day_outlook.reason);
  for (const rep of analysis.skill_reports ?? []) {
    texts.push(rep.comment ?? '', rep.next_day_outlook?.reason ?? '');
  }
  const hits = new Set<string>();
  for (const t of texts) {
    for (const ch of t) {
      if (SIMPLIFIED_CHARS.has(ch)) hits.add(ch);
    }
  }
  if (hits.size > 0) {
    console.warn(
      `[AI 會診] 偵測到疑似簡體中文用字：${[...hits].join(' ')}。建議在設定中改用其他模型或重試。`
    );
  }
}
