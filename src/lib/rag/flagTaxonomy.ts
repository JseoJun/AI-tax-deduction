import type { ExceptionFlag } from './types';

/**
 * 예외 유형별 검색·태깅 규칙 (결정론적).
 * - reason: 응답의 exceptionReason (LLM이 생성하지 않음)
 * - keyTerms: 관련도 점수 계산용 핵심어 (문단에 포함된 비율이 점수가 됨)
 * - tagPatterns: 수집 문서를 이 유형으로 분류하는 패턴 (하나라도 맞으면 태깅)
 * - searchQueries: law.go.kr 본문검색 질의어
 */
export interface FlagRule {
  reason: string;
  keyTerms: string[];
  tagPatterns: RegExp[];
  searchQueries: string[];
}

export const FLAG_RULES: Record<ExceptionFlag, FlagRule> = {
  PARENTAL_LEAVE: {
    reason: '육아휴직 중인 근로자 및 복직자의 과세연도 말 상시근로자 수 산입 여부',
    keyTerms: ['육아휴직', '상시근로자', '복직', '근로계약'],
    tagPatterns: [/육아\s*휴직/, /휴직\s*중인\s*근로자/, /휴직자/],
    searchQueries: ['육아휴직', '휴직자'],
  },
  PART_TIME_PRO_RATA: {
    reason: '소정근로시간 60시간 이상 단시간근로자의 0.5명·0.75명 상시근로자 합산 기준',
    keyTerms: ['단시간근로자', '상시근로자', '소정근로시간', '근로시간 단축', '0.5명', '0.75명'],
    tagPatterns: [/단시간\s*근로자/, /0\.5\s*명/, /0\.75\s*명/],
    searchQueries: ['단시간근로자'],
  },
  BUSINESS_SUCCESSION: {
    reason: '법인전환 및 사업 포괄양수도로 고용승계된 종업원의 상시근로자 증가 판정',
    keyTerms: ['승계', '상시근로자', '양수', '법인전환', '합병', '분할', '직전 과세연도'],
    tagPatterns: [/고용\s*승계/, /포괄\s*양수/, /법인\s*전환/, /합병|분할/, /사업\s*양수/],
    // '포괄양수'·'법인전환'은 고용과 무관한 문서가 수백 건이라 제외 (일반 질의어 '상시근로자'로 포착)
    searchQueries: ['고용승계'],
  },
  REHIRED_SAME_YEAR: {
    reason: '동일 과세연도 내 퇴사 후 재입사한 근로자의 상시근로자 수 산정 기준',
    keyTerms: ['재입사', '상시근로자', '퇴사', '재고용'],
    tagPatterns: [/재\s*입사/, /재\s*고용/, /재\s*채용/, /퇴사\s*후\s*다시/],
    searchQueries: ['재입사', '재고용', '재채용'],
  },
};

/**
 * 예외 유형과 무관하게 고용 세액공제 문서 전반을 모으는 질의어.
 * law.go.kr 본문검색은 여러 단어를 넣으면 결과가 급격히 줄어 단일 키워드를 씁니다.
 */
export const GENERAL_QUERIES = ['상시근로자', '고용증대', '통합고용', '고용창출'];

/** 고용 관련 세액공제와 무관한 문서를 수집 단계에서 제외하기 위한 필수 패턴 */
export const EMPLOYMENT_CREDIT_PATTERNS: RegExp[] = [
  /상시\s*근로자/,
  /통합\s*고용\s*세액\s*공제/,
  /고용\s*증대/,
  /제\s*29\s*조의\s*[5-8]/,
  /§\s*29의\s*[5-8]/,
];

export const EXCEPTION_FLAGS = Object.keys(FLAG_RULES) as ExceptionFlag[];

/**
 * 해당하는 예외 유형을 모두 찾습니다. 고용 세액공제와 무관하면 빈 배열.
 * - focusText: 제목·요지 (쟁점이 드러나는 부분) → 예외 유형 판정
 * - contextText: 쟁점과 관련 조문 → 고용 세액공제 문서인지 판정 (본문 전체는 단어만 스치는 문서가 많아 쓰지 않음)
 * 판단 이유(이유)에는 법 조문 인용 등으로 여러 유형의 단어가 섞여 있어 유형 판정에는 쓰지 않습니다.
 */
export function tagFlags(focusText: string, contextText: string = focusText): ExceptionFlag[] {
  const context = `${focusText}\n${contextText}`;
  if (!EMPLOYMENT_CREDIT_PATTERNS.some((pattern) => pattern.test(context))) return [];
  return EXCEPTION_FLAGS.filter((flag) =>
    FLAG_RULES[flag].tagPatterns.some((pattern) => pattern.test(focusText)),
  );
}
