import { getSetting, setSetting } from '@/database/db';
import { getLanguageByCode, LearningLanguage } from '@/constants/languages';
import { SETTING_LEARNING_LANGUAGE } from '@/contexts/LanguageContext';
import { AiModelOption, AiProviderType, OnlineExampleItem, OnlineExampleResult, ReaderTranslateMode, ReaderViewMode } from '@/types';

const SETTING_PROVIDER = 'ai_provider';
const SETTING_API_KEY = 'ai_api_key';
const SETTING_GEMINI_MODEL = 'ai_model_gemini';
const SETTING_OPENAI_MODEL = 'ai_model_openai';
const SETTING_READER_TRANSLATE_MODE = 'reader_translate_mode';
const SETTING_READER_VIEW_MODE = 'reader_view_mode';
const DEFAULT_GEMINI_API_KEY = '';
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';

export function getDefaultModelForProvider(provider: AiProviderType): string {
  if (provider === 'gemini') return DEFAULT_GEMINI_MODEL;
  if (provider === 'openai') return DEFAULT_OPENAI_MODEL;
  return '';
}

export async function getSavedModelForProvider(provider: AiProviderType): Promise<string> {
  if (provider === 'gemini') {
    const raw = await getSetting(SETTING_GEMINI_MODEL);
    return (raw || '').trim() || DEFAULT_GEMINI_MODEL;
  }
  if (provider === 'openai') {
    const raw = await getSetting(SETTING_OPENAI_MODEL);
    return (raw || '').trim() || DEFAULT_OPENAI_MODEL;
  }
  return '';
}

export async function getAiSettings(): Promise<{
  provider: AiProviderType;
  apiKey: string;
  model: string;
}> {
  const [providerRaw, keyRaw, geminiModelRaw, openaiModelRaw] = await Promise.all([
    getSetting(SETTING_PROVIDER),
    getSetting(SETTING_API_KEY),
    getSetting(SETTING_GEMINI_MODEL),
    getSetting(SETTING_OPENAI_MODEL),
  ]);
  const provider: AiProviderType =
    providerRaw === 'gemini' || providerRaw === 'openai' || providerRaw === 'free'
      ? providerRaw
      : 'gemini';
  const resolvedKey = (keyRaw || '').trim() || (provider === 'gemini' ? DEFAULT_GEMINI_API_KEY : '');
  const model =
    provider === 'gemini'
      ? (geminiModelRaw || '').trim() || DEFAULT_GEMINI_MODEL
      : provider === 'openai'
        ? (openaiModelRaw || '').trim() || DEFAULT_OPENAI_MODEL
        : '';
  return { provider, apiKey: resolvedKey, model };
}

export async function saveAiSettings(
  provider: AiProviderType,
  apiKey: string,
  model?: string
): Promise<void> {
  const tasks: Promise<void>[] = [
    setSetting(SETTING_PROVIDER, provider),
    setSetting(SETTING_API_KEY, apiKey.trim()),
  ];
  const trimmedModel = (model || '').trim();
  if (provider === 'gemini' && trimmedModel) {
    tasks.push(setSetting(SETTING_GEMINI_MODEL, trimmedModel));
  } else if (provider === 'openai' && trimmedModel) {
    tasks.push(setSetting(SETTING_OPENAI_MODEL, trimmedModel));
  }
  await Promise.all(tasks);
}

export async function fetchAvailableModels(
  provider: AiProviderType,
  apiKey: string
): Promise<AiModelOption[]> {
  const cleanKey = apiKey.trim();
  if (provider === 'free') return [];
  if (!cleanKey) {
    throw new Error('Modelleri listelemek için önce API anahtarı girin.');
  }

  if (provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cleanKey)}&pageSize=100`;
    const res = await fetch(url);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `Gemini model listesi alınamadı (${res.status})`);
    }
    const rawModels: any[] = Array.isArray(data?.models) ? data.models : [];
    const options: AiModelOption[] = rawModels
      .filter((m) => {
        const methods: string[] = Array.isArray(m?.supportedGenerationMethods)
          ? m.supportedGenerationMethods
          : [];
        const name = String(m?.name || '');
        const lower = name.toLowerCase();
        return (
          methods.includes('generateContent') &&
          !lower.includes('embedding') &&
          !lower.includes('aqa') &&
          !lower.includes('imagen') &&
          !lower.includes('veo')
        );
      })
      .map((m) => {
        const id = String(m.name || '').replace(/^models\//, '');
        return {
          id,
          displayName: String(m.displayName || id),
          description: m.description ? String(m.description) : undefined,
        };
      });

    // Gemini modellerini üstte ve güncel sürümler önde olacak şekilde sırala
    options.sort((a, b) => b.id.localeCompare(a.id));
    return options;
  }

  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/models', {
      headers: {
        Authorization: `Bearer ${cleanKey}`,
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `OpenAI model listesi alınamadı (${res.status})`);
    }
    const rawModels: any[] = Array.isArray(data?.data) ? data.data : [];
    const excludedTokens = [
      'instruct',
      'realtime',
      'audio',
      'tts',
      'whisper',
      'dall-e',
      'embedding',
      'moderation',
      'transcribe',
      'image',
      'search',
    ];
    const filtered = rawModels.filter((m) => {
      const id = String(m?.id || '').toLowerCase();
      const isChatPrefix =
        id.startsWith('gpt-') ||
        id.startsWith('o1') ||
        id.startsWith('o3') ||
        id.startsWith('o4') ||
        id.startsWith('chatgpt-');
      return isChatPrefix && !excludedTokens.some((tok) => id.includes(tok));
    });

    filtered.sort((a, b) => (Number(b?.created) || 0) - (Number(a?.created) || 0));
    return filtered.map((m) => ({
      id: String(m.id),
      displayName: String(m.id),
    }));
  }

  return [];
}

export async function getActiveLearningLanguage(): Promise<LearningLanguage> {
  const code = await getSetting(SETTING_LEARNING_LANGUAGE);
  return getLanguageByCode(code);
}

function buildPrompt(word: string, turkishMeaning?: string, lang?: LearningLanguage): string {
  const activeLang = lang || getLanguageByCode('en');
  const hint = turkishMeaning ? ` (Türkçe anlamı: "${turkishMeaning}")` : '';
  return `You are a ${activeLang.aiName} vocabulary tutor for Turkish learners.
For the ${activeLang.aiName} word/phrase "${word}"${hint}, return ONLY valid JSON (no markdown fences) with this exact shape:
{
  "phonetic": "/.../",
  "partOfSpeech": "noun/verb/adj...",
  "memoryTip": "Short, practical Turkish memorization tip (1-2 sentences).",
  "examples": [
    { "english": "Natural B1/B2 ${activeLang.aiName} sentence using the word.", "turkish": "Doğal Türkçe çevirisi." },
    { "english": "Another daily-life ${activeLang.aiName} sentence.", "turkish": "Doğal Türkçe çevirisi." },
    { "english": "A third memorable ${activeLang.aiName} sentence.", "turkish": "Doğal Türkçe çevirisi." }
  ]
}`;
}

function parseAiJson(rawText: string, sourceLabel: string): OnlineExampleResult {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const parsed = JSON.parse(cleaned);
  const examples: OnlineExampleItem[] = Array.isArray(parsed.examples)
    ? parsed.examples
        .filter((x: any) => x?.english)
        .slice(0, 4)
        .map((x: any) => ({
          english: String(x.english).trim(),
          turkish: String(x.turkish || '').trim(),
          source: sourceLabel,
        }))
    : [];

  return {
    phonetic: parsed.phonetic ? String(parsed.phonetic) : undefined,
    partOfSpeech: parsed.partOfSpeech ? String(parsed.partOfSpeech) : undefined,
    memoryTip: parsed.memoryTip ? String(parsed.memoryTip) : undefined,
    examples,
  };
}

async function fetchWithGemini(
  word: string,
  apiKey: string,
  model: string,
  turkishMeaning?: string,
  lang?: LearningLanguage
): Promise<OnlineExampleResult> {
  const modelId = (model || DEFAULT_GEMINI_MODEL).replace(/^models\//, '').trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: buildPrompt(word, turkishMeaning, lang) }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.7 },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Gemini API hatası (${res.status})`);
  }
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!text) throw new Error('Gemini API boş yanıt döndürdü.');
  return parseAiJson(text, 'Gemini AI');
}

async function fetchWithOpenAI(
  word: string,
  apiKey: string,
  model: string,
  turkishMeaning?: string,
  lang?: LearningLanguage
): Promise<OnlineExampleResult> {
  const modelId = (model || DEFAULT_OPENAI_MODEL).trim();
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: modelId,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: buildPrompt(word, turkishMeaning, lang) }],
      temperature: 0.7,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `OpenAI API hatası (${res.status})`);
  }
  const text = data?.choices?.[0]?.message?.content || '';
  if (!text) throw new Error('OpenAI API boş yanıt döndürdü.');
  return parseAiJson(text, 'OpenAI');
}

async function translatePairMyMemory(text: string, sl: string, tl: string): Promise<string> {
  try {
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(sl)}|${encodeURIComponent(tl)}`
    );
    if (!res.ok) return '';
    const data = await res.json();
    const translated = data?.responseData?.translatedText;
    return typeof translated === 'string' ? translated.trim() : '';
  } catch {
    return '';
  }
}

async function fetchWithFreeDictionary(word: string, lang: LearningLanguage): Promise<OnlineExampleResult> {
  const cleanWord = word.trim().split(/\s+/)[0].replace(/[.,!?;:'"()]/g, '');
  if (!cleanWord) {
    throw new Error(`Geçerli bir ${lang.name} kelime bulunamadı.`);
  }

  const res = await fetch(
    `https://api.dictionaryapi.dev/api/v2/entries/${encodeURIComponent(lang.code)}/${encodeURIComponent(cleanWord)}`
  );
  if (!res.ok) {
    throw new Error('Ücretsiz sözlükte bu kelime için örnek bulunamadı. Ayarlar sekmesinden Gemini/OpenAI API anahtarı ekleyebilirsiniz.');
  }

  const entries = await res.json();
  const entry = Array.isArray(entries) ? entries[0] : null;
  if (!entry) throw new Error('Sözlük verisi okunamadı.');

  const phonetic =
    entry.phonetic ||
    entry.phonetics?.find((p: any) => p?.text)?.text ||
    undefined;
  const firstMeaning = entry.meanings?.[0];
  const partOfSpeech = firstMeaning?.partOfSpeech || undefined;

  const rawSentences: string[] = [];
  for (const m of entry.meanings || []) {
    for (const def of m.definitions || []) {
      if (def.example && rawSentences.length < 3) {
        const s = String(def.example).trim();
        if (!rawSentences.includes(s)) rawSentences.push(s);
      }
    }
  }

  if (rawSentences.length === 0 && firstMeaning?.definitions?.[0]?.definition) {
    rawSentences.push(`${cleanWord}: ${firstMeaning.definitions[0].definition}`);
  }

  if (rawSentences.length === 0) {
    throw new Error('Bu kelime için hazır online örnek cümle bulunamadı.');
  }

  const translations = await Promise.all(rawSentences.map((s) => translatePairMyMemory(s, lang.code, 'tr')));
  const examples: OnlineExampleItem[] = rawSentences.map((english, idx) => ({
    english,
    turkish: translations[idx] || '',
    source: 'Free Dictionary + Çeviri',
  }));

  return {
    phonetic,
    partOfSpeech,
    examples,
  };
}

export async function fetchOnlineExamples(
  word: string,
  turkishMeaning?: string
): Promise<OnlineExampleResult> {
  const [{ provider, apiKey, model }, lang] = await Promise.all([
    getAiSettings(),
    getActiveLearningLanguage(),
  ]);

  if (provider === 'gemini' && apiKey) {
    return fetchWithGemini(word, apiKey, model, turkishMeaning, lang);
  }
  if (provider === 'openai' && apiKey) {
    return fetchWithOpenAI(word, apiKey, model, turkishMeaning, lang);
  }
  return fetchWithFreeDictionary(word, lang);
}

export async function getReaderTranslateMode(): Promise<ReaderTranslateMode> {
  const raw = await getSetting(SETTING_READER_TRANSLATE_MODE);
  return raw === 'ai' ? 'ai' : 'google';
}

export async function saveReaderTranslateMode(mode: ReaderTranslateMode): Promise<void> {
  await setSetting(SETTING_READER_TRANSLATE_MODE, mode);
}

export async function getReaderViewMode(): Promise<ReaderViewMode> {
  const raw = await getSetting(SETTING_READER_VIEW_MODE);
  return raw === 'scroll' ? 'scroll' : 'paged';
}

export async function saveReaderViewMode(mode: ReaderViewMode): Promise<void> {
  await setSetting(SETTING_READER_VIEW_MODE, mode);
}

async function translateWithGoogleFree(
  text: string,
  sl = 'en',
  tl = 'tr'
): Promise<string> {
  const clean = text.trim();
  if (!clean) return '';
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(clean)}`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.[0])) {
        const joined = data[0].map((part: any) => (Array.isArray(part) ? part[0] : '')).join('').trim();
        if (joined) return joined;
      }
    }
  } catch {
    // Fallback below
  }
  const fallback = await translatePairMyMemory(clean, sl, tl);
  if (fallback) return fallback;
  throw new Error('Ücretsiz çeviri servisine şu an ulaşılamıyor.');
}

async function translateWithAiApi(
  text: string,
  provider: AiProviderType,
  apiKey: string,
  model: string,
  contextSentence?: string,
  sourceLangName = 'English',
  targetLangName = 'Turkish'
): Promise<string> {
  const ctx =
    contextSentence && contextSentence.trim() !== text.trim()
      ? `\nContext sentence: "${contextSentence.trim()}"`
      : '';
  const prompt = `Translate the following ${sourceLangName} word/phrase/sentence into natural ${targetLangName}. Return ONLY the ${targetLangName} translation, no quotes, no extra explanation.${ctx}\n\nText: "${text.trim()}"`;

  if (provider === 'gemini') {
    const modelId = (model || DEFAULT_GEMINI_MODEL).replace(/^models\//, '').trim();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2 },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `Gemini çeviri hatası (${res.status})`);
    }
    const out = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
    if (!out) throw new Error('Gemini boş çeviri döndürdü.');
    return out;
  }

  if (provider === 'openai') {
    const modelId = (model || DEFAULT_OPENAI_MODEL).trim();
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: modelId,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.2,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `OpenAI çeviri hatası (${res.status})`);
    }
    const out = String(data?.choices?.[0]?.message?.content || '').trim();
    if (!out) throw new Error('OpenAI boş çeviri döndürdü.');
    return out;
  }

  return translateWithGoogleFree(text);
}

export async function translateReaderText(
  text: string,
  contextSentence?: string
): Promise<{ translation: string; usedMode: string }> {
  const [mode, lang] = await Promise.all([
    getReaderTranslateMode(),
    getActiveLearningLanguage(),
  ]);
  if (mode === 'ai') {
    const { provider, apiKey, model } = await getAiSettings();
    if ((provider === 'gemini' || provider === 'openai') && apiKey) {
      const translation = await translateWithAiApi(
        text,
        provider,
        apiKey,
        model,
        contextSentence,
        lang.aiName,
        'Turkish'
      );
      return {
        translation,
        usedMode: provider === 'gemini' ? `Gemini (${model})` : `OpenAI (${model})`,
      };
    }
  }
  const translation = await translateWithGoogleFree(text, lang.code, 'tr');
  return { translation, usedMode: `Ücretsiz Google Çeviri (${lang.short} → TR)` };
}

export async function lookupPopupDictionary(
  query: string,
  direction: 'target-to-tr' | 'tr-to-target'
): Promise<{ translation: string; usedMode: string; language: LearningLanguage }> {
  const clean = query.trim();
  if (!clean) {
    throw new Error('Lütfen aramak istediğiniz kelimeyi yazın.');
  }
  const [lang, { provider, apiKey, model }] = await Promise.all([
    getActiveLearningLanguage(),
    getAiSettings(),
  ]);
  const sl = direction === 'target-to-tr' ? lang.code : 'tr';
  const tl = direction === 'target-to-tr' ? 'tr' : lang.code;
  const sourceName = direction === 'target-to-tr' ? lang.aiName : 'Turkish';
  const targetName = direction === 'target-to-tr' ? 'Turkish' : lang.aiName;

  if ((provider === 'gemini' || provider === 'openai') && apiKey) {
    try {
      const translation = await translateWithAiApi(
        clean,
        provider,
        apiKey,
        model,
        undefined,
        sourceName,
        targetName
      );
      return {
        translation,
        usedMode: provider === 'gemini' ? `Gemini (${model})` : `OpenAI (${model})`,
        language: lang,
      };
    } catch {
      // Fall back to Google Free if AI call fails
    }
  }

  const translation = await translateWithGoogleFree(clean, sl, tl);
  return {
    translation,
    usedMode: 'Google Çeviri',
    language: lang,
  };
}
