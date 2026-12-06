/**
 * 테스트 전용 표준 시나리오 (기획안 기준)
 * 전년 말 13명 → 올해 말 21명 (청년 6 + 일반 2 순증), 제외 대상 6명 포함 총 27명
 *
 * 화면용 데이터(src/data/*)는 팀원1 담당이므로, 엔진 검증용으로만 여기에 둔다.
 */
import type { CompanyProfile, EmployeeRecord, TaxRuleTable } from '@/schemas';

export const STANDARD_COMPANY: CompanyProfile = {
  id: 'test-standard',
  name: '표준시나리오(주)',
  region: 'capital',
  size: 'sme',
  industry: '제조업',
  targetYear: 2026,
  calculatedTax: 300_000_000,
  smeReductionRate: 0.1,
  appliedCredits: ['sme_special'],
  updatedAt: '2026-12-01T00:00:00.000Z',
};

/** 기획안 2026 개정안 단가 (수도권 중소기업) */
export const STANDARD_RULE: TaxRuleTable = {
  year: 2026,
  region: 'capital',
  companySize: 'sme',
  youthCredit: [7_000_000, 16_000_000, 17_000_000],
  regularCredit: [4_000_000, 9_000_000, 10_000_000],
  legalBasis: '조세특례제한법 §29의8',
  requiredDocs: [],
  isVerified: false,
  smeReductionCapBase: 100_000_000,
  smeReductionPenaltyPerWorker: 5_000_000,
  smeReductionVerified: false,
};

export function makeEmployee(employeeId: string, overrides: Partial<EmployeeRecord> = {}): EmployeeRecord {
  return {
    employeeId,
    name: `직원${employeeId}`,
    birthDate: '1980-05-15',
    hireDate: '2020-03-02',
    resignDate: null,
    contractType: 'regular',
    isExecutive: false,
    militaryMonths: 0,
    specialFlag: 'NONE',
    ...overrides,
  };
}

const pad = (n: number) => String(n).padStart(3, '0');

/** 기존 재직자 13명 (40대, 2020년 입사) */
const existing = Array.from({ length: 13 }, (_, i) => makeEmployee(`E${pad(i + 1)}`));

/** 올해 입사 청년 6명 (만 26세) */
const youthHires = Array.from({ length: 6 }, (_, i) =>
  makeEmployee(`Y${pad(i + 1)}`, { birthDate: '2000-05-15', hireDate: `2026-0${i + 2}-02` }),
);

/** 올해 입사 일반 2명 (만 40세) */
const generalHires = Array.from({ length: 2 }, (_, i) =>
  makeEmployee(`G${pad(i + 1)}`, { birthDate: '1985-05-15', hireDate: '2026-04-01' }),
);

/** 상시근로자에서 빠져야 하는 6명 */
const excluded = [
  makeEmployee('X001', { isExecutive: true }),
  makeEmployee('X002', { isExecutive: true }),
  makeEmployee('X003', { hireDate: '2026-06-01', contractType: 'under_1y' }),
  makeEmployee('X004', { hireDate: '2026-06-01', contractType: 'under_1y' }),
  makeEmployee('X005', { hireDate: '2026-02-01', contractType: 'short_time_under_60h' }),
  makeEmployee('X006', { hireDate: '2019-03-04', resignDate: '2025-06-30' }),
];

export const STANDARD_EMPLOYEES: EmployeeRecord[] = [...existing, ...youthHires, ...generalHires, ...excluded];
