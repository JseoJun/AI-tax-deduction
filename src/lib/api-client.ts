import { z } from 'zod';
import { ColumnMappingResponseSchema, RagPrecedentResponseSchema } from '@/schemas';
import type { PrecedentItem, RagPrecedentRequest } from '@/schemas';

/**
 * 프론트엔드 → Next.js API 호출 모듈.
 *
 * 두 API 모두 "POST + JSON" 형태라서 아래 postJson() 하나로 처리합니다.
 *  - POST /api/map-columns       : 엑셀 열 이름 → 표준 필드 매핑
 *  - POST /api/rag/precedents    : 특수 직원 케이스 → 관련 예규 검색
 *
 * 서버가 4xx/5xx 를 주면 { error, message } JSON 이 오므로 status 를 먼저 확인합니다.
 */

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
  }
}

const DEFAULT_TIMEOUT_MS = 20_000;

async function requestJson<T extends z.ZodTypeAny>(
  url: string,
  body: unknown,
  schema: T,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<{ data: z.infer<T>; raw: unknown }> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  // 호출자가 넘긴 signal 이 있으면 abort 를 그대로 전파합니다.
  options.signal?.addEventListener('abort', () => controller.abort(), { once: true });

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const text = await response.text();
    let payload: unknown = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      throw new ApiRequestError('서버 응답을 해석할 수 없습니다. (JSON 아님)', response.status);
    }

    if (!response.ok) {
      const detail = payload as { error?: string; message?: string } | null;
      throw new ApiRequestError(
        detail?.message ?? `요청이 실패했습니다. (HTTP ${response.status})`,
        response.status,
        detail?.error,
      );
    }

    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new ApiRequestError(
        `응답 형식이 예상과 다릅니다: ${parsed.error.issues[0]?.message ?? '알 수 없는 오류'}`,
        response.status,
        'CLIENT_SCHEMA_MISMATCH',
      );
    }
    return { data: parsed.data, raw: payload };
  } catch (error) {
    if (error instanceof ApiRequestError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiRequestError('요청 시간이 초과되었습니다. 잠시 후 다시 시도하세요.', 408, 'TIMEOUT');
    }
    throw new ApiRequestError(
      error instanceof Error ? error.message : '알 수 없는 네트워크 오류입니다.',
      0,
      'NETWORK_ERROR',
    );
  } finally {
    clearTimeout(timer);
  }
}

// ─────────────────────────────────────────────────────────────
// 1. 열 매핑 API
// ─────────────────────────────────────────────────────────────

export interface ColumnMappingResult {
  source: 'AI' | 'KEYWORD_FALLBACK';
  mapping: Record<string, string>;
  confidence: Record<string, number>;
}

/** 서버는 매핑 결과에 source 필드까지 함께 내려줍니다. */
const MapColumnsResponseSchema = ColumnMappingResponseSchema.extend({
  source: z.enum(['AI', 'KEYWORD_FALLBACK']).optional(),
});

export async function mapColumns(
  headers: string[],
  options: { signal?: AbortSignal } = {},
): Promise<ColumnMappingResult> {
  const { data } = await requestJson(
    '/api/map-columns',
    { headers },
    MapColumnsResponseSchema,
    options,
  );
  return {
    source: data.source === 'AI' ? 'AI' : 'KEYWORD_FALLBACK',
    mapping: data.mapping,
    confidence: data.confidence,
  };
}

// ─────────────────────────────────────────────────────────────
// 2. 예규 검색 API
// ─────────────────────────────────────────────────────────────

/**
 * 예규 사례 + 원문 URL.
 *
 * ⚠️ 현재 서버(RAG API) 응답 스키마에는 `url` 필드가 없어서 값이 내려오지 않습니다.
 *    (필요한 변경: `src/schemas` 의 PrecedentItem·RagPrecedentResponseSchema 에 url 추가 +
 *     `src/lib/rag/extract.ts` 의 toPrecedentItem() 에서 doc.url 전달)
 *    그때까지는 url 이 undefined 이고, 화면에는 '원문 보기' 링크가 나오지 않습니다.
 */
export interface PrecedentWithUrl extends PrecedentItem {
  /** 원문 링크 (서버가 내려줄 때만 존재). http(s) 만 사용합니다. */
  url?: string | null;
}

export interface PrecedentSearchResult {
  exceptionReason: string;
  precedents: PrecedentWithUrl[];
}

/** zod 가 모르는 필드(url)를 잘라내므로, 원본 JSON 에서 docId 기준으로 다시 붙여 줍니다. */
function pickUrlByDocId(raw: unknown, docId: string): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const list = (raw as { precedents?: unknown }).precedents;
  if (!Array.isArray(list)) return null;

  const hit = list.find(
    (item): item is { docId?: unknown; url?: unknown } =>
      Boolean(item) && typeof item === 'object' && (item as { docId?: unknown }).docId === docId,
  );
  if (!hit) return null;

  return typeof hit.url === 'string' ? hit.url : null;
}

export async function searchPrecedents(
  request: RagPrecedentRequest,
  options: { signal?: AbortSignal } = {},
): Promise<PrecedentSearchResult> {
  const { data, raw } = await requestJson(
    '/api/rag/precedents',
    request,
    RagPrecedentResponseSchema,
    options,
  );

  return {
    exceptionReason: data.exceptionReason,
    precedents: data.precedents.map((precedent) => ({
      ...precedent,
      url: pickUrlByDocId(raw, precedent.docId),
    })),
  };
}