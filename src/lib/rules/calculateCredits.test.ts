import { describe, expect, it } from 'vitest';
import { defaultCompanyProfile } from '@/data/mockEmployees27';
import { edgeCaseRoster27 as mockEmployees27 } from './__tests__/edgeCaseRoster27';
import { DEFAULT_RULE } from '@/data/defaultRules';
import { buildEmployeesFromRows, toIsoDate } from '@/lib/excel';
import {
  calculateCredits,
  employedAtYearEnd,
  judgeEmployee,
  simulateCredits,
  yearsBetween,
} from './calculateCredits';

/**
 * Track A 규칙 계산 모듈의 회귀 테스트 (경계 사례 27명: __tests__/edgeCaseRoster27.ts).
 */

describe('날짜 계산', () => {
  it('만 나이를 계산한다', () => {
    expect(yearsBetween('1998-09-07', '2023-03-02')).toBe(24);
    expect(yearsBetween('2000-02-25', '2024-01-08')).toBe(23);
  });

  it('연말 재직 판정: 12/31 퇴사자는 제외, 다음 해 퇴사자는 포함 (명세 7.1-5)', () => {
    const base = mockEmployees27[0];
    expect(employedAtYearEnd({ ...base, hireDate: '2020-01-01', resignDate: '2025-12-31' }, 2025)).toBe(false);
    expect(employedAtYearEnd({ ...base, hireDate: '2020-01-01', resignDate: '2026-01-01' }, 2025)).toBe(true);
    expect(employedAtYearEnd({ ...base, hireDate: '2025-12-31', resignDate: null }, 2025)).toBe(true);
    expect(employedAtYearEnd({ ...base, hireDate: '2026-01-02', resignDate: null }, 2025)).toBe(false);
  });
});

describe('직원 1명 판정', () => {
  const find = (id: string) => {
    const employee = mockEmployees27.find((item) => item.employeeId === id);
    if (!employee) throw new Error(`${id} 없음`);
    return employee;
  };

  it('임원은 제외된다', () => {
    const judgment = judgeEmployee(find('EMP-005'), 2026);
    expect(judgment.category).toBe('EXCLUDED');
  });

  it('1년 미만 계약직은 제외된다', () => {
    expect(judgeEmployee(find('EMP-015'), 2026).category).toBe('EXCLUDED');
  });

  it('60시간 미만 단시간근로자는 제외된다', () => {
    expect(judgeEmployee(find('EMP-021'), 2026).category).toBe('EXCLUDED');
  });

  it('특수 케이스는 검토 필요로 분류된다', () => {
    expect(judgeEmployee(find('EMP-017'), 2026).category).toBe('NEEDS_REVIEW');
    expect(judgeEmployee(find('EMP-020'), 2026).category).toBe('NEEDS_REVIEW');
    expect(judgeEmployee(find('EMP-025'), 2026).category).toBe('NEEDS_REVIEW');
  });

  it('청년과 일반을 구분한다', () => {
    expect(judgeEmployee(find('EMP-002'), 2026).category).toBe('YOUTH_PREFERRED');
    expect(judgeEmployee(find('EMP-001'), 2026).category).toBe('GENERAL');
  });
});

/**
 * 상시근로자 수는 명세 7.1-5 기준(전년 말·올해 말 12/31 재직, 12/31 퇴사자 제외)으로 셉니다.
 * mock 27명은 2025-12-31 퇴사자가 있어 전년 말 17명 → 올해 말 17명(순증 0)입니다.
 * 명세 표준 시나리오(13→21명, 2억 8,600만 원)는 __tests__/standardScenario.test.ts 에서 검증합니다.
 */
describe('공제액 계산 (mock 27명)', () => {
  const result = calculateCredits(defaultCompanyProfile, mockEmployees27, DEFAULT_RULE);

  it('상시근로자 수를 연말 재직 기준으로 계산한다', () => {
    expect(result.prevCount).toBe(17);
    expect(result.currCount).toBe(17);
    expect(result.netIncrease).toBe(0);
  });

  it('순증가가 없으면 공제 대상 인원도 없다', () => {
    expect(result.youthCount).toBe(0);
    expect(result.regularCount).toBe(0);
  });

  it('순증가가 없으면 1·2·3년차 공제액은 0이다', () => {
    expect(result.yearlyCredits).toEqual([0, 0, 0]);
    expect(result.totalCredit).toBe(0);
  });

  it('검증되지 않은 규칙임을 표시한다', () => {
    expect(result.isRuleVerified).toBe(false);
  });
});

describe('시뮬레이션', () => {
  it('청년 2명 추가 시 공제액이 증가한다', () => {
    const simulation = simulateCredits(defaultCompanyProfile, mockEmployees27, DEFAULT_RULE, {
      addYouth: 2,
      addRegular: 0,
      removeYouth: 0,
      removeRegular: 0,
    });

    // 청년 1명당 7백만 + 1,600만 + 1,700만 = 4,000만 원
    expect(simulation.simulated.currCount).toBe(19);
    expect(simulation.deltaTotalCredit).toBe(80_000_000);
    expect(simulation.baseline.totalCredit).toBe(0);
  });

  it('청년 3명·일반 1명 추가 시 청년 우선으로 배분한다', () => {
    const simulation = simulateCredits(defaultCompanyProfile, mockEmployees27, DEFAULT_RULE, {
      addYouth: 3,
      addRegular: 1,
      removeYouth: 0,
      removeRegular: 0,
    });

    // 청년 3 × 4,000만 + 일반 1 × (400만 + 900만 + 1,000만) = 1억 4,300만 원
    expect(simulation.simulated.currCount).toBe(21);
    expect(simulation.simulated.totalCredit).toBe(143_000_000);
  });

  it('인원이 줄면 공제액은 0 아래로 내려가지 않는다', () => {
    const simulation = simulateCredits(defaultCompanyProfile, mockEmployees27, DEFAULT_RULE, {
      addYouth: 0,
      addRegular: 0,
      removeYouth: 1,
      removeRegular: 0,
    });

    expect(simulation.simulated.totalCredit).toBe(0);
    expect(simulation.deltaTotalCredit).toBe(0);
  });
});

describe('엑셀 값 정규화', () => {
  it('다양한 날짜 표기를 YYYY-MM-DD 로 바꾼다', () => {
    expect(toIsoDate('2024-01-08')).toBe('2024-01-08');
    expect(toIsoDate('2024.1.8')).toBe('2024-01-08');
    expect(toIsoDate('2024/01/08')).toBe('2024-01-08');
    expect(toIsoDate('20240108')).toBe('2024-01-08');
    expect(toIsoDate('')).toBeNull();
  });

  it('매핑된 엑셀 행을 직원 레코드로 변환한다', () => {
    const rows = [
      {
        사원번호: 'EMP-999',
        성함: '테스트',
        생년월일: '1995.01.01',
        채용일자: '2025.03.01',
        퇴사일자: '',
        고용형태: '정규직',
        임원여부: 'N',
        병역기간: '0',
      },
    ];
    const mapping = {
      사원번호: 'employeeId',
      성함: 'name',
      생년월일: 'birthDate',
      채용일자: 'hireDate',
      퇴사일자: 'resignDate',
      고용형태: 'contractType',
      임원여부: 'isExecutive',
      병역기간: 'militaryMonths',
    };

    const { employees, warnings } = buildEmployeesFromRows(rows, mapping);

    expect(warnings).toHaveLength(0);
    expect(employees).toHaveLength(1);
    expect(employees[0]).toMatchObject({
      employeeId: 'EMP-999',
      name: '테스트',
      birthDate: '1995-01-01',
      hireDate: '2025-03-01',
      resignDate: null,
      contractType: 'regular',
      isExecutive: false,
      militaryMonths: 0,
      specialFlag: 'NONE',
    });
  });

  it('입사일이 없으면 경고를 남기고 건너뛴다', () => {
    const { employees, warnings } = buildEmployeesFromRows(
      [{ 성함: '홍길동', 생년월일: '1990-01-01', 입사일: '알수없음' }],
      { 성함: 'name', 생년월일: 'birthDate', 입사일: 'hireDate' },
    );

    expect(employees).toHaveLength(0);
    expect(warnings).toHaveLength(1);
  });
});