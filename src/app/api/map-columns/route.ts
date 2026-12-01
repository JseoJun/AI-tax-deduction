import { NextRequest, NextResponse } from 'next/server';
import { ColumnMappingResponseSchema } from '@/schemas';
import { mapColumns, MAX_HEADER_LENGTH, MAX_HEADERS, normalizeHeaders } from '@/lib/rag/columnMapping';

/** 명세 7.2-10: AI 호출 타임아웃 */
const AI_TIMEOUT_MS = 4500; // 키워드 대체 처리 시간을 포함해 전체 5초 이내

const badRequest = (message: string) =>
  NextResponse.json({ error: 'BAD_REQUEST', message }, { status: 400 });

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return badRequest('요청 본문이 올바른 JSON이 아닙니다.');
  }

  const rawHeaders = (body as { headers?: unknown } | null)?.headers;
  if (!Array.isArray(rawHeaders) || rawHeaders.length === 0) {
    return badRequest('headers 배열은 최소 1개 이상의 문자열을 포함해야 합니다.');
  }
  if (!rawHeaders.every((header) => typeof header === 'string')) {
    return NextResponse.json(
      { error: 'VALIDATION_ERROR', message: 'headers 항목은 모두 string 타입이어야 합니다.' },
      { status: 422 },
    );
  }
  if (rawHeaders.length > MAX_HEADERS || rawHeaders.some((header) => header.length > MAX_HEADER_LENGTH)) {
    return NextResponse.json(
      {
        error: 'VALIDATION_ERROR',
        message: `headers 는 최대 ${MAX_HEADERS}개, 각 ${MAX_HEADER_LENGTH}자 이하여야 합니다.`,
      },
      { status: 422 },
    );
  }

  const headers = normalizeHeaders(rawHeaders);
  if (headers.length === 0) return badRequest('headers 배열에 비어 있지 않은 열 이름이 없습니다.');

  try {
    const result = await mapColumns(headers, { signal: AbortSignal.timeout(AI_TIMEOUT_MS) });
    const validated = ColumnMappingResponseSchema.safeParse(result);
    if (!validated.success) throw new Error('mapping schema violation');
    return NextResponse.json({ source: result.source, ...validated.data });
  } catch {
    return NextResponse.json(
      { error: 'INTERNAL_SERVER_ERROR', message: '열 매핑 처리 중 서버 오류가 발생했습니다.' },
      { status: 500 },
    );
  }
}
