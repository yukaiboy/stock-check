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
}): Promise<AiAnalysis> {
  const { apiKey, model, snapshot, news, skills } = params;
  if (!apiKey.trim()) {
    throw new Error('請先至「設定」頁面輸入你的免費 Gemini API Key。');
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
    '你是一個由多位專科 Agent Skill 組成的多角度股票分析團隊。\n' +
    '請嚴格遵守下方每個專科 SKILL.md 的分析準則與評分標準，分別獨立產出各專科的評分、觀點與「明日（下一個交易日）多空預測（direction: up/flat/down、confidence: 50~95、reason: 一句話依據）」，' +
    '最後彙整綜合評分（0～100）、多空訊號、綜合明日多空預測（next_day_outlook）、關鍵支撐與壓力價位以及繁體中文白話總結。\n' +
    '一律使用繁體中文（台灣股市用語），不可捏造未提供的數據或新聞。\n\n' +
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
    `【近期新聞標題】\n${newsText}`;

  const ai = new GoogleGenAI({ apiKey: apiKey.trim() });
  const targetModel = model || 'gemini-helium';

  let rawText = '';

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

  if (!rawText) {
    throw new Error('Gemini 回傳空內容，請稍後再試。');
  }

  const parsed = JSON.parse(rawText) as Omit<AiAnalysis, 'mode' | 'model'>;
  return {
    ...parsed,
    mode: 'live_gemini',
    model: targetModel,
  };
}
