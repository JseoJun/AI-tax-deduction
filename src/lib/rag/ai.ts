/**
 * AI 공급자 계층 (Gemini 기본, OpenAI 선택)
 *
 * 선택 규칙: AI_PROVIDER=gemini|openai 로 지정하면 그 공급자(키가 있을 때),
 * 지정이 없으면 GEMINI_API_KEY → OPENAI_API_KEY 순으로 실제 키가 있는 쪽을 씁니다.
 * 키가 없으면 null → 호출부가 결정론적 Fallback(원문 요지, 키워드 매핑, 키워드 검색)으로 동작합니다.
 *
 * 모델은 환경변수로 바꿀 수 있습니다 (Gemini 모델은 수시로 교체·폐지되므로 코드에 고정하지 않음).
 *   GEMINI_MODEL (기본 gemini-3.5-flash-lite), GEMINI_EMBEDDING_MODEL (기본 gemini-embedding-2)
 *   OPENAI_MODEL (기본 gpt-4o-mini), OPENAI_EMBEDDING_MODEL (기본 text-embedding-3-small)
 */
import OpenAI from 'openai';

export type AiProvider = 'gemini' | 'openai';

/** 수집 시와 검색 시 반드시 같은 모델·차원을 써야 코사인 유사도가 의미를 가집니다. */
export const EMBEDDING_DIMS = 256;

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

/** .env.example 의 예시값(your_...)은 키가 없는 것으로 취급 */
function realKey(value: string | undefined): string | null {
  const key = value?.trim();
  return key && !/^your[_-]/i.test(key) ? key : null;
}

export const geminiKey = () => realKey(process.env.GEMINI_API_KEY);
export const openAiKey = () => realKey(process.env.OPENAI_API_KEY);

export function getAiProvider(): AiProvider | null {
  const preferred = process.env.AI_PROVIDER?.trim().toLowerCase();
  if (preferred === 'openai' && openAiKey()) return 'openai';
  if (preferred === 'gemini' && geminiKey()) return 'gemini';
  if (geminiKey()) return 'gemini';
  if (openAiKey()) return 'openai';
  return null;
}

export function chatModel(provider: AiProvider): string {
  return provider === 'gemini'
    ? process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite'
    : process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
}

/**
 * Gemini 기본 모델이 한도 초과(429)·과부하(503)일 때 바로 시도할 예비 모델.
 * 무료 등급 한도는 모델별로 따로 계산되므로 다른 경량 모델이 응답할 가능성이 높습니다. 'none' 이면 사용 안 함.
 */
export function geminiFallbackModel(): string | null {
  const value = process.env.GEMINI_FALLBACK_MODEL?.trim() || 'gemini-3.1-flash-lite';
  return value === 'none' || value === chatModel('gemini') ? null : value;
}

export function embeddingModel(provider: AiProvider): string {
  return provider === 'gemini'
    ? process.env.GEMINI_EMBEDDING_MODEL?.trim() || 'gemini-embedding-2'
    : process.env.OPENAI_EMBEDDING_MODEL?.trim() || 'text-embedding-3-small';
}

/** 지식베이스에 저장하는 임베딩 모델 식별자 (검색 시 같은 값일 때만 벡터 검색 사용) */
export function currentEmbeddingId(): string | null {
  const provider = getAiProvider();
  return provider ? `${provider}:${embeddingModel(provider)}` : null;
}

export class AiHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'AiHttpError';
  }
}

/** 429 응답의 RetryInfo.retryDelay("37s") → ms (최대 65초) */
export function retryDelayMs(errorBody: string): number | null {
  const match = errorBody.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
  return match ? Math.min(65_000, Math.ceil(Number(match[1]) * 1000) + 1000) : null;
}

/** 오류 본문에서 원인(메시지 첫 줄·초과한 한도 이름)만 추림 */
function summarizeGeminiError(errorBody: string): string {
  const message = errorBody.match(/"message"\s*:\s*"([^"\\]*)/)?.[1] ?? errorBody.slice(0, 200);
  const quotas = [...new Set([...errorBody.matchAll(/"quotaId"\s*:\s*"([^"]+)"/g)].map((match) => match[1]))];
  return quotas.length > 0 ? `${message} [${quotas.join(', ')}]` : message;
}

async function geminiPost(path: string, body: unknown, signal?: AbortSignal, retries = 3): Promise<unknown> {
  const key = geminiKey();
  if (!key) throw new Error('GEMINI_API_KEY 없음');
  // API 요청 경로(signal 있음)에서는 한도 초과 시 기다리지 않고 즉시 실패 → 호출부가 원문 요지·키워드로 대체.
  // 429의 retryDelay(수십 초)를 기다리면 명세 7.2-10의 5초 상한을 넘기 때문 (재시도는 수집 스크립트에서만)
  if (signal) retries = 0;
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`${GEMINI_BASE}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
      signal,
    });
    if (response.ok) return response.json();
    const text = await response.text();
    // 무료 등급 분당 한도(429)·일시 오류(5xx)는 잠시 후 재시도 (요청 경로에서는 signal 타임아웃이 상한)
    if ((response.status === 429 || response.status >= 500) && attempt < retries && !signal?.aborted) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs(text) ?? 2000 * 2 ** attempt));
      continue;
    }
    throw new AiHttpError(`Gemini ${response.status}: ${summarizeGeminiError(text)}`, response.status);
  }
}

// ─── 구조화 출력 (Structured Outputs) ───────────────────────────────

export interface JsonSchemaSpec {
  name: string;
  schema: Record<string, unknown>;
}

/** JSON Schema → Gemini responseSchema(OpenAPI 부분집합). additionalProperties·strict 는 지원되지 않아 제거 */
export function toGeminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (typeof schema !== 'object' || schema === null) return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'additionalProperties' || key === 'strict' || key === '$schema') continue;
    if (key === 'type' && typeof value === 'string') out.type = value.toUpperCase();
    else if (key === 'properties' && typeof value === 'object' && value !== null) {
      out.properties = Object.fromEntries(Object.entries(value).map(([name, sub]) => [name, toGeminiSchema(sub)]));
      out.propertyOrdering = Object.keys(value);
    } else out[key] = toGeminiSchema(value);
  }
  return out;
}

function extractGeminiText(json: unknown): string {
  const candidate = (json as { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[] })
    .candidates?.[0];
  const text = candidate?.content?.parts?.map((part) => part.text ?? '').join('') ?? '';
  if (!text) throw new Error(`Gemini 응답이 비어 있음 (finishReason=${candidate?.finishReason ?? 'none'})`);
  return text;
}

/** 시스템 프롬프트 + 사용자 입력 → 스키마를 강제한 JSON (파싱된 객체) */
export async function generateJson(input: {
  system: string;
  user: string;
  schema: JsonSchemaSpec;
  signal: AbortSignal;
}): Promise<unknown> {
  const provider = getAiProvider();
  if (!provider) throw new Error('AI API 키가 없습니다.');

  if (provider === 'gemini') {
    const body = {
      systemInstruction: { parts: [{ text: input.system }] },
      contents: [{ role: 'user', parts: [{ text: input.user }] }],
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json',
        responseSchema: toGeminiSchema(input.schema.schema),
      },
    };
    const models = [chatModel('gemini'), geminiFallbackModel()].filter((model): model is string => model !== null);
    for (let index = 0; ; index++) {
      try {
        const json = await geminiPost(`models/${models[index]}:generateContent`, body, input.signal, 0);
        return JSON.parse(extractGeminiText(json));
      } catch (error) {
        const overloaded = error instanceof AiHttpError && (error.status === 429 || error.status >= 500);
        if (!overloaded || index + 1 >= models.length || input.signal.aborted) throw error;
      }
    }
  }

  const completion = await new OpenAI({ apiKey: openAiKey()! }).chat.completions.create(
    {
      model: chatModel('openai'),
      temperature: 0,
      response_format: {
        type: 'json_schema',
        json_schema: { name: input.schema.name, strict: true, schema: input.schema.schema },
      },
      messages: [
        { role: 'system', content: input.system },
        { role: 'user', content: input.user },
      ],
    },
    { signal: input.signal },
  );
  return JSON.parse(completion.choices[0]?.message?.content ?? '{}');
}

// ─── 임베딩 ────────────────────────────────────────────────────────

function l2Normalize(vector: number[]): number[] {
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return norm === 0 ? vector : vector.map((value) => value / norm);
}

/**
 * kind: 'query'(검색어) | 'document'(지식베이스 문단).
 * gemini-embedding-2 는 taskType 대신 텍스트 앞 접두어로 용도를 지정하고,
 * gemini-embedding-001 은 taskType 필드를 씁니다.
 */
export async function embedTexts(
  texts: string[],
  kind: 'query' | 'document',
  signal?: AbortSignal,
): Promise<number[][]> {
  const provider = getAiProvider();
  if (!provider) throw new Error('AI API 키가 없습니다.');
  const model = embeddingModel(provider);

  if (provider === 'gemini') {
    const legacy = /embedding-001$/.test(model);
    const requests = texts.map((text) => ({
      model: `models/${model}`,
      content: {
        parts: [
          {
            text: legacy ? text : kind === 'query' ? `task: search result | query: ${text}` : `title: none | text: ${text}`,
          },
        ],
      },
      outputDimensionality: EMBEDDING_DIMS,
      ...(legacy ? { taskType: kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT' } : {}),
    }));
    const json = (await geminiPost(`models/${model}:batchEmbedContents`, { requests }, signal, signal ? 0 : 10)) as {
      embeddings?: { values?: number[] }[];
    };
    const vectors = json.embeddings?.map((item) => item.values ?? []) ?? [];
    if (vectors.length !== texts.length || vectors.some((vector) => vector.length === 0)) {
      throw new Error('Gemini 임베딩 응답 개수가 요청과 다릅니다.');
    }
    return vectors.map(l2Normalize);
  }

  const response = await new OpenAI({ apiKey: openAiKey()! }).embeddings.create(
    { model, input: texts, dimensions: EMBEDDING_DIMS },
    signal ? { signal } : undefined,
  );
  return response.data.sort((a, b) => a.index - b.index).map((item) => item.embedding);
}
