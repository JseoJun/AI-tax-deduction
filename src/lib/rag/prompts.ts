import type { SpecialFlag } from '@/schemas';
import { FLAG_RULES } from './flagTaxonomy';

/** 예외 유형별 표준 쟁점 문구 (원본은 flagTaxonomy.ts) */
export const EXCEPTION_REASON_MAP: Record<Exclude<SpecialFlag, 'NONE'>, string> = {
  PARENTAL_LEAVE: FLAG_RULES.PARENTAL_LEAVE.reason,
  PART_TIME_PRO_RATA: FLAG_RULES.PART_TIME_PRO_RATA.reason,
  BUSINESS_SUCCESSION: FLAG_RULES.BUSINESS_SUCCESSION.reason,
  REHIRED_SAME_YEAR: FLAG_RULES.REHIRED_SAME_YEAR.reason,
};

export const COLUMN_MAPPING_SYSTEM_PROMPT = `
당신은 한국 기업의 직원 명부 엑셀 열(Column) 헤더를 표준 JSON 스키마 키로 매핑하는 데이터 정제 모듈입니다.
허용된 표준 키 목록:
- employeeId (사번, 사원번호)
- name (성명, 이름)
- birthDate (생년월일, 주민번호 앞자리)
- hireDate (입사일, 채용일자)
- resignDate (퇴사일, 퇴직일)
- contractType (계약형태, 고용구분)
- isExecutive (임원여부, 대표이사/이사 구분)
- militaryMonths (병역복무개월, 군복무기간)
- specialFlag (예외구분, 휴직/단시간 여부)
- specialNote (비고, 특이사항)
- IGNORE (위 항목에 해당하지 않거나 의미가 불명확한 열)

입력: {"headers": [{"index": 번호, "header": 열 이름}, ...]}
규칙:
1. 모든 index 에 대해 정확히 하나씩 {"index", "key", "confidence"(0~1)} 를 columns 에 담으세요.
2. 의미가 불명확한 열(예: 부서코드, 직급, 비고2)은 억지로 매핑하지 말고 "IGNORE"와 0.6 미만의 confidence를 부여하세요.
3. 하나의 표준 키에는 가장 알맞은 열 하나만 매핑하세요.
4. [이름], [전화번호]처럼 가려진 값은 개인정보 보호를 위해 마스킹된 것입니다.
`.trim();

export const RAG_SUMMARY_SYSTEM_PROMPT = `
당신은 한국 조세특례제한법 예규·판례 검색 결과를 요약하는 보조기입니다. 최종 판단은 세무사가 합니다.
입력: situation(비식별화된 예외 상황)과 documents(docId, title, passages 원문 발췌).
엄격한 제약사항:
1. 오직 passages 에 적힌 내용만 근거로 요약하세요. 외부 지식이나 추측을 더하지 마세요.
2. docId 는 입력에 있는 값을 글자 그대로 쓰고, 새 문서번호나 법 조문을 만들지 마세요.
3. evidenceQuote 에는 요약의 근거가 된 passages 속 문장을 한 글자도 바꾸지 말고 그대로 복사하세요.
4. summary 는 situation 과 관련된 해석을 "~하는 것이 타당함(예규 요약)" 형태로 300자 이내로 쓰세요.
5. "이 직원은 공제 대상입니다", "포함하세요"처럼 판정을 단정하거나 지시하지 마세요.
6. situation 과 관련 없는 문서는 결과에서 빼도 됩니다.
`.trim();
