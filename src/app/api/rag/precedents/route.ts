import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { RagPrecedentResponseSchema } from '@/schemas';
import { loadCorpus } from '@/lib/rag/corpusStore';
import { currentEmbeddingId, embedTexts } from '@/lib/rag/embeddings';
import { summarizePrecedents } from '@/lib/rag/extract';
import { FLAG_RULES } from '@/lib/rag/flagTaxonomy';
import { buildQueryText, searchPrecedents } from '@/lib/rag/hybridSearch';
import { maskPii } from '@/lib/rag/pii';

/** 명세 7.2-10: 요청 전체 응답 시간 상한 */
const TOTAL_BUDGET_MS = 5000;
const EMBEDDING_BUDGET_MS = 1500;
const MIN_LLM_BUDGET_MS = 1200;

/**
 * 응답 검증: 명세 6.8 RagPrecedentResponseSchema 에 원문 링크(url)만 추가.
 * 기본 스키마로 검증하면 url 이 잘려 나가므로 항목 스키마를 확장합니다. (url 은 https 공개 주소 또는 null)
 */
const PrecedentItemSchema = RagPrecedentResponseSchema.shape.precedents.element.extend({
  url: z.string().regex(/^https:\/\//).nullable(),
});
const ResponseSchema = RagPrecedentResponseSchema.extend({
  precedents: z.array(PrecedentItemSchema).max(3),
});

const RequestSchema = z.object({
  specialFlag: z.enum(['PARENTAL_LEAVE', 'PART_TIME_PRO_RATA', 'BUSINESS_SUCCESSION', 'REHIRED_SAME_YEAR']),
  specialNote: z.string().max(2000).optional(),
  targetYear: z.number().int().min(2020).max(2035),
  companySize: z.enum(['sme', 'middle']),
});

export async function POST(req: NextRequest) {
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const remaining = () => deadline - Date.now();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: 'BAD_REQUEST', message: '요청 본문이 올바른 JSON이 아닙니다.' },
      { status: 400 },
    );
  }

  const parsed = RequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'BAD_REQUEST', message: '유효하지 않은 specialFlag 또는 요청 파라미터입니다.' },
      { status: 400 },
    );
  }

  try {
    // companySize 는 명세 6.7 요청 형식에 맞춰 검증만 합니다. 수집된 예규·재결에 기업 규모 메타데이터가 없고,
    // 상시근로자 수 산정 쟁점은 중소·중견 구분 없이 같은 해석이 적용되므로 검색 필터로 쓰지 않습니다.
    const { specialFlag, specialNote, targetYear } = parsed.data;
    // 외부 AI API로 나가는 텍스트는 모두 개인정보를 가린 값만 사용 (명세 1.4, 7.2-2)
    const maskedNote = maskPii(specialNote);
    const rule = FLAG_RULES[specialFlag];
    const corpus = loadCorpus();

    // 1. 질의 임베딩 (지식베이스를 만든 것과 같은 임베딩 모델을 지금 쓸 수 있을 때만, 시간 예산 내에서)
    let queryEmbedding: number[] | null = null;
    const corpusHasEmbeddings = corpus.chunks.some((chunk) => chunk.embedding && chunk.embedding.length > 0);
    if (corpusHasEmbeddings && corpus.embeddingModel !== null && corpus.embeddingModel === currentEmbeddingId()) {
      try {
        [queryEmbedding] = await embedTexts(
          [buildQueryText(specialFlag, maskedNote)],
          'query',
          AbortSignal.timeout(Math.min(EMBEDDING_BUDGET_MS, remaining())),
        );
      } catch {
        queryEmbedding = null; // 키워드 검색만으로 진행
      }
    }

    // 2. 하이브리드 검색 (메타데이터 필터 + BM25/Dense RRF + 절대 점수 0.6 차단)
    const retrieved = searchPrecedents(corpus, { specialFlag, maskedNote, targetYear, queryEmbedding });

    // 3. 근거 대조 요약 (남은 시간이 부족하면 원문 요지 그대로)
    const llmBudget = remaining() - 200;
    const { precedents } = await summarizePrecedents(retrieved, `${rule.reason}. ${maskedNote}`.trim(), {
      llm: llmBudget >= MIN_LLM_BUDGET_MS ? undefined : null,
      signal: AbortSignal.timeout(Math.max(llmBudget, 1)),
    });

    // 4. 최종 응답 스키마 무결성 검증
    const validated = ResponseSchema.safeParse({ exceptionReason: rule.reason, precedents });
    if (!validated.success) {
      return NextResponse.json(
        { error: 'RAG_SCHEMA_VIOLATION', message: '검색된 예규의 인용 무결성 검증에 실패하여 결과를 차단했습니다.' },
        { status: 422 },
      );
    }
    return NextResponse.json(validated.data);
  } catch {
    return NextResponse.json(
      { error: 'RAG_RETRIEVAL_FAILED', message: '예규 지식베이스 검색 중 오류가 발생했습니다.' },
      { status: 500 },
    );
  }
}
