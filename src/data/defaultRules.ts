import type { TaxRuleTable } from '@/schemas';

/**
 * 통합고용세액공제 기본 단가표 — 2026-12-07 국가법령정보센터 대조.
 * 금액 단위: 원(KRW). 단가는 확인했으나 계산 엔진·신고 요건 검수는 미완료.
 * 2024/2025: 최초 증가연도 및 조건부 후속 2개 과세연도의 종전 단가.
 * 2026: 직전/전전/전전전 과세연도 대비 각각의 법정 단가(자동 지급 3년차 아님).
 * 2026 중견기업의 최소 증가인원 5명 초과 및 차감식은 현 스키마로 구현 불가.
 * 모든 isVerified 및 smeReductionVerified는 false로 유지. 실신고용 아님.
 * 상세 법적 근거·경과조치·엔진 제한: docs/tax-rule-verification-ko.md.
 */
const requiredDocs = [
  '세액공제신청서',
  '통합고용세액공제 공제세액계산서',
  '통합고용세액공제 상시근로자 명세서',
  '근로계약서 사본',
  '근로소득원천징수부 및 원천징수이행상황신고서',
  '국민연금·건강보험 등 가입·납부 증빙',
  '주민등록등본 등 연령 확인 증빙',
  '병적증명서(해당자)',
];

function makeRule(
  year: number,
  region: TaxRuleTable['region'],
  companySize: TaxRuleTable['companySize'],
  youthCredit: TaxRuleTable['youthCredit'],
  regularCredit: TaxRuleTable['regularCredit'],
): TaxRuleTable {
  const isNew = year === 2026;
  const isSme = companySize === 'sme';
  return {
    year, region, companySize, youthCredit, regularCredit,
    legalBasis: isNew
      ? '조특법 제29조의8 제1항(2025.12.23. 개정), 시행령 제26조의8, 시행규칙 별지 제10호의9서식(2); 제7조 제1항 제3호'
      : '종전 조특법 제29조의8 제1·2항, 시행령 제26조의8, 시행규칙 별지 제10호의9서식; 법률 제21223호 부칙 제34조; 제7조 제1항 제3호',
    requiredDocs: [...requiredDocs],
    isVerified: false,
    verificationNote: isNew
      ? (isSme
        ? '▲ 법정 단가 대조 완료. 직전 3개 과세연도 비교·월별 상시근로자 산정 미구현; 3년 합계는 조건부 시뮬레이션이며 신고 금액 아님.'
        : '▲ 법정 단가 대조 완료. 중견기업은 최소 고용증가 5명 초과 및 법정 차감식 적용 필수(현 엔진 미구현); 표시액은 차감 전 참고액이며 신고 금액 아님. 특별감면 해당 없음.')
      : '▲ 종전 법정 단가 대조 완료. 최초 증가·고용 유지·감소 시 추징 및 경과조치 확인 필요; 현 엔진의 연간 명부 단순 계산은 신고 금액 아님.' + (isSme ? '' : ' 중소기업 특별감면 해당 없음.'),
    // 제7조 특별세액감면: 중소기업에만 적용. 중견기업의 0은 N/A용 스키마 값.
    smeReductionCapBase: isSme ? 100_000_000 : 0,
    smeReductionPenaltyPerWorker: isSme ? 5_000_000 : 0,
    smeReductionVerified: false,
  };
}

export const DEFAULT_TAX_RULES: TaxRuleTable[] = [
  // 기존 DEFAULT_RULE의 2026 수도권 중소기업 위치와 수치를 보존.
  makeRule(2026, 'capital', 'sme', [7_000_000, 16_000_000, 17_000_000], [4_000_000, 9_000_000, 10_000_000]),
  makeRule(2026, 'non_capital', 'sme', [10_000_000, 19_000_000, 20_000_000], [7_000_000, 12_000_000, 13_000_000]),
  makeRule(2026, 'capital', 'middle', [5_000_000, 9_000_000, 9_000_000], [3_000_000, 5_000_000, 5_000_000]),
  makeRule(2026, 'non_capital', 'middle', [5_000_000, 9_000_000, 9_000_000], [3_000_000, 5_000_000, 5_000_000]),
  makeRule(2025, 'capital', 'sme', [14_500_000, 14_500_000, 14_500_000], [8_500_000, 8_500_000, 8_500_000]),
  makeRule(2025, 'non_capital', 'sme', [15_500_000, 15_500_000, 15_500_000], [9_500_000, 9_500_000, 9_500_000]),
  makeRule(2025, 'capital', 'middle', [8_000_000, 8_000_000, 8_000_000], [4_500_000, 4_500_000, 4_500_000]),
  makeRule(2025, 'non_capital', 'middle', [8_000_000, 8_000_000, 8_000_000], [4_500_000, 4_500_000, 4_500_000]),
  makeRule(2024, 'capital', 'sme', [14_500_000, 14_500_000, 14_500_000], [8_500_000, 8_500_000, 8_500_000]),
  makeRule(2024, 'non_capital', 'sme', [15_500_000, 15_500_000, 15_500_000], [9_500_000, 9_500_000, 9_500_000]),
  makeRule(2024, 'capital', 'middle', [8_000_000, 8_000_000, 8_000_000], [4_500_000, 4_500_000, 4_500_000]),
  makeRule(2024, 'non_capital', 'middle', [8_000_000, 8_000_000, 8_000_000], [4_500_000, 4_500_000, 4_500_000]),
];

export const DEFAULT_RULE: TaxRuleTable = DEFAULT_TAX_RULES[0];

export function findRule(
  year: number,
  region: TaxRuleTable['region'],
  companySize: TaxRuleTable['companySize'],
): TaxRuleTable | undefined {
  return DEFAULT_TAX_RULES.find(
    (rule) => rule.year === year && rule.region === region && rule.companySize === companySize,
  );
}

export default DEFAULT_TAX_RULES;
