/**
 * MVP 완료 기준 12.2 산술 무결성 테스트
 */
import { describe, expect, it } from 'vitest';
import { buildDecreaseImpacts, calculateCredits } from '../calculateCredits';
import { makeEmployee, STANDARD_COMPANY, STANDARD_EMPLOYEES, STANDARD_RULE } from './standardFixture';

describe('표준 시나리오 (13명 → 21명)', () => {
  const result = calculateCredits(STANDARD_COMPANY, STANDARD_EMPLOYEES, STANDARD_RULE);

  it('명부는 27명이다', () => {
    expect(STANDARD_EMPLOYEES).toHaveLength(27);
  });

  it('전년 말 13명, 올해 말 21명, 순증 8명', () => {
    expect(result.prevCount).toBe(13);
    expect(result.currCount).toBe(21);
    expect(result.netIncrease).toBe(8);
  });

  it('청년 6명, 일반 2명', () => {
    expect(result.youthCount).toBe(6);
    expect(result.regularCount).toBe(2);
  });

  it('1년차 5,000만 / 2년차 1억 1,400만 / 3년차 1억 2,200만 원', () => {
    expect(result.yearlyCredits).toEqual([50_000_000, 114_000_000, 122_000_000]);
  });

  it('합계 2억 8,600만 원 (1원 오차 없음)', () => {
    expect(result.totalCredit).toBe(286_000_000);
  });

  it('규칙표 미검수 상태가 결과에 전달된다', () => {
    expect(result.isRuleVerified).toBe(false);
  });
});

describe('사후관리 감소 산술', () => {
  const result = calculateCredits(STANDARD_COMPANY, STANDARD_EMPLOYEES, STANDARD_RULE);
  const impacts = buildDecreaseImpacts(result, STANDARD_RULE);

  it('1명 감소 시 2·3년차 합계 1,900만 원 감소 (900만 + 1,000만)', () => {
    const row = impacts.find((item) => item.decreasedBy === 1);
    expect(row).toBeDefined();
    expect(row!.year2Loss).toBe(9_000_000);
    expect(row!.year3Loss).toBe(10_000_000);
    expect(row!.totalLoss).toBe(19_000_000);
  });

  it('1~3명 감소 행이 모두 있다', () => {
    expect(impacts.map((item) => item.decreasedBy)).toEqual([1, 2, 3]);
  });
});

describe('병역복무기간 상한', () => {
  it('84개월을 입력해도 72개월(6년)까지만 차감한다', () => {
    // 1985-01-01생, 2026-03-02 입사 → 만 41세. 6년 차감 시 35세(청년 아님), 7년 차감 시 34세(청년)
    const soldier = makeEmployee('M001', {
      birthDate: '1985-01-01',
      hireDate: '2026-03-02',
      militaryMonths: 84,
    });
    const result = calculateCredits(STANDARD_COMPANY, [soldier], STANDARD_RULE);
    const judgment = result.employeeJudgments.find((item) => item.employeeId === 'M001');

    expect(judgment).toBeDefined();
    expect(judgment!.effectiveAgeAtHire).toBe(35);
    expect(judgment!.category).not.toBe('YOUTH_PREFERRED');
  });
});
