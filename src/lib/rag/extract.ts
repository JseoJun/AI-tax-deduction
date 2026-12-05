/**
 * 근거 기반 요약 (Closed-Book QA, 명세 7.2-4~7)
 *
 * LLM에게는 검색된 문단만 주고, 문서별로 { docId, summary, evidenceQuote } 만 받습니다.
 * - docId 는 검색 결과에 있는 값이어야 함 (창작 차단)
 * - evidenceQuote 는 제공한 문단에 실제로 있는 문장이어야 함 (근거 없는 요약 차단)
 * - summary 에 최종 판정 단정 표현이 있으면 버림 (판정 대행 금지)
 * 검증에 실패한 문서는 원문 요지를 그대로 씁니다. 제목·조문·점수는 항상 원본 값을 사용합니다.
 */
import type { PrecedentItem } from '@/schemas';
import { generateJson, getAiProvider, type JsonSchemaSpec } from './ai';
import { RAG_SUMMARY_SYSTEM_PROMPT } from './prompts';
import { normalizeForMatch } from './text';
import { SOURCE_LABEL, type RetrievedDoc } from './types';

export const SUMMARY_MAX_CHARS = 300;

/** 세무사의 최종 판단을 대신하는 단정 표현 */
const ASSERTIVE_PATTERNS: RegExp[] = [
  /공제\s*대상(입니다|이다|에\s*해당합니다)/,
  /공제\s*대상이\s*아닙니다/,
  /공제받을\s*수\s*(있습니다|없습니다)/,
  /(포함|제외|산입)(하십시오|하세요|해야\s*합니다)/,
  /이\s*직원은/,
];

export const SUMMARY_JSON_SCHEMA: JsonSchemaSpec = {
  name: 'precedent_summaries',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['precedents'],
    properties: {
      precedents: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['docId', 'summary', 'evidenceQuote'],
          properties: {
            docId: { type: 'string', description: '제공된 문서의 docId 그대로' },
            summary: { type: 'string', description: '상황과 관련된 해석 요약 (~하는 것이 타당함 형태)' },
            evidenceQuote: { type: 'string', description: '요약의 근거가 된 원문 문장을 글자 그대로 복사' },
          },
        },
      },
    },
  },
};

export type LlmCall = (input: {
  system: string;
  user: string;
  signal: AbortSignal;
}) => Promise<unknown>;

/** 설정된 공급자(Gemini/OpenAI)로 요약 스키마를 강제해 호출 */
export const defaultLlmCall: LlmCall = ({ system, user, signal }) =>
  generateJson({ system, user, signal, schema: SUMMARY_JSON_SCHEMA });

export function buildCitation(result: RetrievedDoc): string {
  const { doc } = result;
  const statutes = doc.statuteRefs.length > 0 ? doc.statuteRefs.join(', ') : '관련 조문 원문 확인 필요';
  const meta = [SOURCE_LABEL[doc.source], doc.docId, doc.decisionDate].filter(Boolean).join(' ');
  return `${statutes} (${meta})`;
}

export function fallbackSummary(result: RetrievedDoc): string {
  const text = result.doc.summary.replace(/\s+/g, ' ').trim();
  return text.length > SUMMARY_MAX_CHARS ? `${text.slice(0, SUMMARY_MAX_CHARS - 1)}…` : text;
}

/** 응답 항목: 명세 6.7 PrecedentItem + 원문 링크(url, 없으면 null) */
export type PrecedentItemWithUrl = PrecedentItem & { url: string | null };

/** 지식베이스의 원문 주소 중 https 공개 주소만 응답에 포함 (그 외 형식은 null) */
export function safeSourceUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return null;
    // law.go.kr/DRF/ 주소는 Open API 인증값이 있어야 열리므로 사용자에게 주지 않음
    if (parsed.pathname.startsWith('/DRF/')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function toPrecedentItem(result: RetrievedDoc, summary?: string): PrecedentItemWithUrl {
  return {
    docId: result.doc.docId,
    title: result.doc.title,
    summary: summary ?? fallbackSummary(result),
    relevanceScore: result.relevanceScore,
    citation: buildCitation(result),
    url: safeSourceUrl(result.doc.url),
  };
}

export function isGroundedSummary(
  result: RetrievedDoc,
  candidate: { summary?: unknown; evidenceQuote?: unknown },
): candidate is { summary: string; evidenceQuote: string } {
  if (typeof candidate.summary !== 'string' || typeof candidate.evidenceQuote !== 'string') return false;
  const summary = candidate.summary.trim();
  if (summary.length < 10 || summary.length > SUMMARY_MAX_CHARS) return false;
  if (ASSERTIVE_PATTERNS.some((pattern) => pattern.test(summary))) return false;

  const quote = normalizeForMatch(candidate.evidenceQuote);
  if (quote.length < 8) return false;
  // 제목은 쟁점(질문)일 뿐 판단 근거가 아니므로 근거 문장 대조 대상에서 제외
  const source = normalizeForMatch(
    [result.doc.summary, ...result.chunks.filter((chunk) => chunk.section !== '제목').map((chunk) => chunk.text)].join(
      '\n',
    ),
  );
  return source.includes(quote);
}

/** 요지·이유 등 판단 내용이 있는 문서인지 (제목만 수집된 문서는 section '제목' 하나뿐) */
export function hasBody(result: RetrievedDoc): boolean {
  return result.chunks.some((chunk) => chunk.section !== '제목');
}

export function buildUserPrompt(situation: string, results: RetrievedDoc[]): string {
  return JSON.stringify({
    situation,
    documents: results.map((result) => ({
      docId: result.doc.docId,
      title: result.doc.title,
      passages: [result.doc.summary, ...result.chunks.map((chunk) => chunk.text)].filter(
        (text, index, list) => list.indexOf(text) === index,
      ),
    })),
  });
}

/**
 * 검색 결과를 요약합니다. LLM을 쓸 수 없거나(키 없음·시간 부족·오류) 검증에 실패하면
 * 해당 문서는 원문 요지를 그대로 반환하므로, 결과는 항상 원문 근거를 갖습니다.
 */
export async function summarizePrecedents(
  results: RetrievedDoc[],
  situation: string,
  options: { llm?: LlmCall | null; signal?: AbortSignal } = {},
): Promise<{ precedents: PrecedentItemWithUrl[]; llmUsed: boolean }> {
  const llm = options.llm === undefined ? (getAiProvider() ? defaultLlmCall : null) : options.llm;
  // 제목만 있는 문서(국세청·재정경제부 해석)는 요약할 판단 내용이 없어 LLM에 보내지 않음
  // (제목을 바꿔 쓴 문장이 예규 결론처럼 보이는 것을 방지)
  const withBody = results.filter(hasBody);
  if (!llm || withBody.length === 0 || options.signal?.aborted) {
    return { precedents: results.map((result) => toPrecedentItem(result)), llmUsed: false };
  }

  const summaries = new Map<string, string>();
  try {
    const raw = (await llm({
      system: RAG_SUMMARY_SYSTEM_PROMPT,
      user: buildUserPrompt(situation, withBody),
      signal: options.signal ?? AbortSignal.timeout(5000),
    })) as { precedents?: { docId?: unknown; summary?: unknown; evidenceQuote?: unknown }[] };

    for (const candidate of Array.isArray(raw?.precedents) ? raw.precedents : []) {
      const result = withBody.find((item) => item.doc.docId === candidate.docId);
      if (!result || summaries.has(result.doc.docId)) continue; // 창작·중복 docId 무시
      if (isGroundedSummary(result, candidate)) summaries.set(result.doc.docId, candidate.summary.trim());
    }
  } catch {
    // 타임아웃·API 오류 → 원문 요지 사용
  }

  return {
    precedents: results.map((result) => toPrecedentItem(result, summaries.get(result.doc.docId))),
    llmUsed: summaries.size > 0,
  };
}
