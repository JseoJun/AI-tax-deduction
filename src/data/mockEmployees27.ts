import type { CompanyProfile, EmployeeRecord } from '@/schemas';

/**
 * ⚠ 데모용 가상 데이터 (Mock Data)
 * 실제 고객사 직원 정보가 아니며, 개인정보를 포함하지 않습니다.
 *
 * 명세 11장 1단계 표준 구성: 전년 말 13명 → 올해 말 21명 (청년 6명 + 일반 2명 순증가), 제외·검토 6명.
 * docs/test-data/01_demo_2026.xlsx 와 같은 데이터입니다. (엑셀 업로드 시연과 "샘플 불러오기" 결과가 같음)
 * 수도권 중소기업 2026 규칙표 기준 1·2·3년차 5,000만 / 1억 1,400만 / 1억 2,200만 원.
 * 판정 경계 사례(퇴사·병역·단시간 등)는 src/lib/rules/__tests__/edgeCaseRoster27.ts 에서 테스트합니다.
 */
export const defaultCompanyProfile: CompanyProfile = {
  id: 'company-demo-001',
  name: '(주)공제레이더',
  region: 'capital',
  size: 'sme',
  industry: '제조업',
  targetYear: 2026,
  calculatedTax: 120_000_000,
  smeReductionRate: 0.07,
  appliedCredits: ['sme_special'],
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export const mockEmployees27: EmployeeRecord[] = [
  // ── 전년 말부터 재직 (2024-03-04 입사, 13명) ──────────
  { employeeId: 'DEMO-001', name: '김서우', birthDate: '1998-04-15', hireDate: '2024-03-04', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-002', name: '이지안', birthDate: '1998-04-15', hireDate: '2024-03-04', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-003', name: '박현우', birthDate: '1998-04-15', hireDate: '2024-03-04', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-004', name: '최유나', birthDate: '1998-04-15', hireDate: '2024-03-04', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-005', name: '정민재', birthDate: '1998-04-15', hireDate: '2024-03-04', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-006', name: '강하린', birthDate: '1984-04-15', hireDate: '2024-03-04', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-007', name: '윤지호', birthDate: '1978-04-15', hireDate: '2024-03-04', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-008', name: '임서윤', birthDate: '1979-04-15', hireDate: '2024-03-04', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-009', name: '한도현', birthDate: '1980-04-15', hireDate: '2024-03-04', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-010', name: '오수빈', birthDate: '1981-04-15', hireDate: '2024-03-04', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-011', name: '서준호', birthDate: '1982-04-15', hireDate: '2024-03-04', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-012', name: '신예원', birthDate: '1983-04-15', hireDate: '2024-03-04', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-013', name: '권민준', birthDate: '1984-04-15', hireDate: '2024-03-04', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },

  // ── 2026년 신규 입사 (청년 6명 + 일반 2명 = 순증 8명) ─────
  { employeeId: 'DEMO-014', name: '황지민', birthDate: '1998-04-15', hireDate: '2026-01-05', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-015', name: '안서준', birthDate: '1998-04-15', hireDate: '2026-01-05', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-016', name: '송하윤', birthDate: '1998-04-15', hireDate: '2026-01-05', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-017', name: '류지우', birthDate: '1998-04-15', hireDate: '2026-01-05', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-018', name: '전민서', birthDate: '1998-04-15', hireDate: '2026-01-05', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-019', name: '홍지훈', birthDate: '1998-04-15', hireDate: '2026-01-05', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-020', name: '문서아', birthDate: '1984-04-15', hireDate: '2026-01-05', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-021', name: '양현준', birthDate: '1978-04-15', hireDate: '2026-01-05', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },

  // ── 제외 대상 (임원, 1년 미만 계약) ────────────────────
  { employeeId: 'DEMO-022', name: '배지안', birthDate: '1979-04-15', hireDate: '2026-01-05', resignDate: null, contractType: 'regular', isExecutive: true, militaryMonths: 0, specialFlag: 'NONE' },
  { employeeId: 'DEMO-023', name: '백도윤', birthDate: '1980-04-15', hireDate: '2026-01-05', resignDate: null, contractType: 'under_1y', isExecutive: false, militaryMonths: 0, specialFlag: 'NONE' },

  // ── 특수 케이스 (검토 필요 → 예규 검색 대상) ───────────────
  { employeeId: 'DEMO-024', name: '허유진', birthDate: '1981-04-15', hireDate: '2024-01-05', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'PARENTAL_LEAVE', specialNote: '2025년 육아휴직 후 2026-03-02 복직' },
  { employeeId: 'DEMO-025', name: '남시우', birthDate: '1982-04-15', hireDate: '2026-01-05', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'PART_TIME_PRO_RATA', specialNote: '육아기 근로시간 단축, 월 80시간 근무' },
  { employeeId: 'DEMO-026', name: '심하은', birthDate: '1983-04-15', hireDate: '2026-01-01', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'BUSINESS_SUCCESSION', specialNote: '2026-01-01 법인전환에 따른 고용승계' },
  { employeeId: 'DEMO-027', name: '조은우', birthDate: '1984-04-15', hireDate: '2026-07-01', resignDate: null, contractType: 'regular', isExecutive: false, militaryMonths: 0, specialFlag: 'REHIRED_SAME_YEAR', specialNote: '2026-03-01 퇴사 후 2026-07-01 재입사' },
];

export default mockEmployees27;
