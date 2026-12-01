/**
 * Track B: 엑셀 열 헤더 → 표준 키 매핑 (명세 6.8, 7.2-1~3, 7.3, 8.1)
 *
 * - LLM에는 1행 헤더 문자열만 보냄 (직원 데이터 전송 금지). 헤더도 개인정보 마스킹 후 전송
 * - 헤더 문자열 대신 번호(index)로 주고받아, LLM이 헤더를 바꿔 쓰거나 빠뜨려도 원래 헤더에 정확히 대응
 * - Structured Outputs(json_schema strict)로 출력 형식을 강제하고, 결과를 다시 검증·보정
 * - LLM 실패·타임아웃·형식 오류 시 결정론적 키워드 매핑으로 전환
 */
import { generateJson, getAiProvider, type JsonSchemaSpec } from './ai';
import { maskPii } from './pii';
import { COLUMN_MAPPING_SYSTEM_PROMPT } from './prompts';

export const STANDARD_KEYS = [
  'employeeId',
  'name',
  'birthDate',
  'hireDate',
  'resignDate',
  'contractType',
  'isExecutive',
  'militaryMonths',
  'specialFlag',
  'specialNote',
  'IGNORE',
] as const;
export type StandardKey = (typeof STANDARD_KEYS)[number];

export const MAX_HEADERS = 100;
export const MAX_HEADER_LENGTH = 100;
/** 이 값 미만이면 화면에서 사용자 확인을 유도 (명세 7.2-3) */
export const LOW_CONFIDENCE = 0.6;
/** 키워드 매핑의 고정 신뢰도 (명세 7.3) */
export const KEYWORD_CONFIDENCE = 0.85;

/** 명세 7.3 사전 + specialNote(비고) 추가. 앞에 있는 키가 우선 */
export const KEYWORD_DICTIONARY: Record<Exclude<StandardKey, 'IGNORE'>, string[]> = {
  // 영문 키워드는 공백·밑줄 제거 후 소문자 기준 (emp_no → empno)
  employeeId: ['사번', '사원번호', '직원번호', 'empno', 'employeeid', 'empid', 'staffid', 'id'],
  name: ['성명', '이름', '직원명', '성함', 'fullname', 'name'],
  birthDate: ['생년월일', '생일', '주민번호', '주민등록번호', 'birth', 'dob'],
  hireDate: ['입사일', '입사일자', '채용일', '채용일자', '근무시작일', 'hire', 'join', 'startdate'],
  resignDate: ['퇴사일', '퇴사일자', '퇴직일', '퇴직일자', 'resign', 'leave', 'enddate', 'termination'],
  contractType: ['계약형태', '고용형태', '근로형태', '직종구분', '고용구분', 'employmenttype', 'contract'],
  isExecutive: ['임원', '임원여부', '직책', '대주주', 'executive'],
  militaryMonths: ['병역', '병역기간', '군복무', '복무개월', 'military'],
  specialFlag: ['특이사항', '휴직', '예외구분'],
  specialNote: ['비고', '메모', '참고사항', 'note', 'memo', 'remark'],
};

export interface ColumnMappingResult {
  source: 'AI' | 'KEYWORD_FALLBACK';
  mapping: Record<string, StandardKey>;
  confidence: Record<string, number>;
}

/** 공백 제거·중복 제거·길이 제한된 헤더 목록 (빈 헤더는 제외) */
export function normalizeHeaders(headers: string[]): string[] {
  return [...new Set(headers.map((header) => header.trim()).filter((header) => header.length > 0))];
}

function keywordMatch(header: string): StandardKey {
  const normalized = header.replace(/[\s_\-.]+/g, '').toLowerCase();
  for (const [key, keywords] of Object.entries(KEYWORD_DICTIONARY)) {
    if (keywords.some((keyword) => normalized.includes(keyword))) return key as StandardKey;
  }
  return 'IGNORE';
}

/** 결정론적 키워드 매핑 (명세 7.3 Fallback) */
export function keywordMapping(headers: string[]): ColumnMappingResult {
  const mapping: Record<string, StandardKey> = {};
  const confidence: Record<string, number> = {};
  for (const header of headers) {
    const key = keywordMatch(header);
    mapping[header] = key;
    confidence[header] = key === 'IGNORE' ? 0 : KEYWORD_CONFIDENCE;
  }
  return { source: 'KEYWORD_FALLBACK', mapping, confidence };
}

export const COLUMN_MAPPING_JSON_SCHEMA: JsonSchemaSpec = {
  name: 'column_mapping',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['columns'],
    properties: {
      columns: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['index', 'key', 'confidence'],
          properties: {
            index: { type: 'integer' },
            key: { type: 'string', enum: [...STANDARD_KEYS] },
            confidence: { type: 'number' },
          },
        },
      },
    },
  },
};

export function buildMappingUserPrompt(headers: string[]): string {
  // 헤더가 실제 데이터(예: 이름)로 채워진 엑셀도 있어 마스킹 후 전송
  return JSON.stringify({
    headers: headers.map((header, index) => ({ index, header: maskPii(header).slice(0, MAX_HEADER_LENGTH) })),
  });
}

/**
 * LLM 응답을 검증·보정해 최종 매핑을 만듭니다. 형식이 깨졌으면 null (→ 키워드 매핑).
 * - 누락된 헤더: 키워드 매핑으로 채우되 신뢰도를 LOW_CONFIDENCE 미만으로 낮춰 사용자 확인 유도
 * - IGNORE: 신뢰도를 LOW_CONFIDENCE 미만으로 제한 (명세 7.2-3)
 * - 같은 표준 키에 여러 열이 매핑되면 신뢰도가 가장 높은 열만 남기고 나머지는 IGNORE
 */
export function resolveAiMapping(headers: string[], raw: unknown): ColumnMappingResult | null {
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as { columns?: unknown }).columns)) {
    return null;
  }
  const byIndex = new Map<number, { key: StandardKey; confidence: number }>();
  for (const item of (raw as { columns: unknown[] }).columns) {
    if (typeof item !== 'object' || item === null) continue;
    const { index, key, confidence } = item as Record<string, unknown>;
    if (
      typeof index !== 'number' ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= headers.length ||
      byIndex.has(index) ||
      !STANDARD_KEYS.includes(key as StandardKey) ||
      typeof confidence !== 'number' ||
      !Number.isFinite(confidence)
    ) {
      continue;
    }
    byIndex.set(index, { key: key as StandardKey, confidence: Math.max(0, Math.min(1, confidence)) });
  }
  if (byIndex.size === 0) return null;

  const entries = headers.map((header, index) => {
    const ai = byIndex.get(index);
    if (!ai) {
      const key = keywordMatch(header);
      return { header, key, confidence: key === 'IGNORE' ? 0 : LOW_CONFIDENCE - 0.1 };
    }
    return {
      header,
      key: ai.key,
      confidence: ai.key === 'IGNORE' ? Math.min(ai.confidence, LOW_CONFIDENCE - 0.1) : ai.confidence,
    };
  });

  const best = new Map<StandardKey, number>(); // key → entries index
  entries.forEach((entry, index) => {
    if (entry.key === 'IGNORE') return;
    const current = best.get(entry.key);
    if (current === undefined || entries[current].confidence < entry.confidence) best.set(entry.key, index);
  });
  entries.forEach((entry, index) => {
    if (entry.key !== 'IGNORE' && best.get(entry.key) !== index) {
      entry.key = 'IGNORE';
      entry.confidence = Math.min(entry.confidence, LOW_CONFIDENCE - 0.1);
    }
  });

  const mapping: Record<string, StandardKey> = {};
  const confidence: Record<string, number> = {};
  for (const entry of entries) {
    mapping[entry.header] = entry.key;
    confidence[entry.header] = Number(entry.confidence.toFixed(2));
  }
  return { source: 'AI', mapping, confidence };
}

export type MappingLlmCall = (input: { system: string; user: string; signal: AbortSignal }) => Promise<unknown>;

/** 설정된 공급자(Gemini/OpenAI)로 매핑 스키마를 강제해 호출 */
export const defaultMappingCall: MappingLlmCall = ({ system, user, signal }) =>
  generateJson({ system, user, signal, schema: COLUMN_MAPPING_JSON_SCHEMA });

/** AI 매핑을 시도하고, 키가 없거나 실패하면 키워드 매핑을 반환합니다. */
export async function mapColumns(
  headers: string[],
  options: { llm?: MappingLlmCall | null; signal: AbortSignal },
): Promise<ColumnMappingResult> {
  const llm = options.llm === undefined ? (getAiProvider() ? defaultMappingCall : null) : options.llm;
  if (llm) {
    try {
      const raw = await llm({
        system: COLUMN_MAPPING_SYSTEM_PROMPT,
        user: buildMappingUserPrompt(headers),
        signal: options.signal,
      });
      const resolved = resolveAiMapping(headers, raw);
      if (resolved) return resolved;
    } catch {
      // 타임아웃·네트워크·형식 오류 → 키워드 매핑
    }
  }
  return keywordMapping(headers);
}
