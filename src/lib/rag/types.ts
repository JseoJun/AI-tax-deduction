import type { SpecialFlag } from '@/schemas';

export type ExceptionFlag = Exclude<SpecialFlag, 'NONE'>;

/** 지식베이스 문서 출처 */
export type CorpusSource =
  | 'TAX_TRIBUNAL' // 조세심판원 재결례 (law.go.kr target=ttSpecialDecc)
  | 'NTS_INTERPRETATION' // 국세청 법령해석 (law.go.kr target=ntsCgmExpc)
  | 'MOEF_INTERPRETATION' // 기획재정부 법령해석 (law.go.kr target=moefCgmExpc)
  | 'COURT' // 법원 판례 (law.go.kr target=prec)
  | 'SEED'; // 검증 전 샘플 시드 (src/data/precedentsSeed.json)

export const SOURCE_LABEL: Record<CorpusSource, string> = {
  TAX_TRIBUNAL: '조세심판원',
  NTS_INTERPRETATION: '국세청',
  MOEF_INTERPRETATION: '재정경제부',
  COURT: '법원',
  SEED: '검증 전 샘플 데이터',
};

/** 정규화된 예규·판례 문서 1건 */
export interface CorpusDoc {
  docId: string; // 공식 문서번호 (예: 조심2023서1234, 서면-2024-법규소득-1892)
  source: CorpusSource;
  sourceId: string; // 원천 시스템 일련번호
  title: string;
  decisionDate: string | null; // YYYY-MM-DD
  effectiveYear: number; // 이 연도 이후 과세연도에 참고 가능
  repealedYear: number | null; // 근거 법령 개정·폐지로 더 이상 유효하지 않은 첫 연도
  summary: string; // 요지 (원문 발췌)
  statuteRefs: string[];
  url: string | null;
  flags: ExceptionFlag[]; // 수집 시 결정론적 키워드 규칙으로 태깅
}

/** 검색 단위 문단 */
export interface CorpusChunk {
  chunkId: string;
  docId: string;
  section: string; // 요지, 이유, 질의, 회신 등
  text: string;
  embedding?: number[];
}

export interface Corpus {
  version: 1;
  builtAt: string | null;
  embeddingModel: string | null;
  embeddingDims: number | null;
  docs: CorpusDoc[];
  chunks: CorpusChunk[];
}

/** 검색 결과 (문서 단위) */
export interface RetrievedDoc {
  doc: CorpusDoc;
  chunks: CorpusChunk[]; // 관련도 높은 순, 최대 3개
  relevanceScore: number; // 0~1 절대 점수 (0.6 미만은 반환하지 않음)
}
