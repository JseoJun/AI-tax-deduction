import { describe, expect, it } from 'vitest';
import { calculateCredits } from '../calculateCredits';
import {
  buildComplianceAndPostCare,
  buildDuplicateWarnings,
  buildSmeSpecialComparison,
} from '../compliance';
import { STANDARD_COMPANY, STANDARD_EMPLOYEES, STANDARD_RULE } from './standardFixture';

const result = calculateCredits(STANDARD_COMPANY, STANDARD_EMPLOYEES, STANDARD_RULE);
const BANNED_WORDS = /확정|보장|추천|절세|공제\s*대상입니다|유리합니다/;

describe('중소기업 특별세액감면 간이 비교', () => {
  it('인원 증가 시 한도 1억, 감면액 = 산출세액 × 감면률', () => {
    const sme = buildSmeSpecialComparison(STANDARD_COMPANY, STANDARD_RULE, result);
    expect(sme.applicable).toBe(true);
    expect(sme.reducedWorkerCount).toBe(0);
    expect(sme.calculatedLimit).toBe(100_000_000);
    expect(sme.estimatedReduction).toBe(30_000_000); // 3억 × 10%
    expect(sme.isVerified).toBe(false);
  });

  it('3명 감소 시 한도 = 1억 − 3 × 500만 = 8,500만', () => {
    const decreased = { ...result, prevCount: 21, currCount: 18 };
    const company = { ...STANDARD_COMPANY, calculatedTax: 1_000_000_000 };
    const sme = buildSmeSpecialComparison(company, STANDARD_RULE, decreased);
    expect(sme.reducedWorkerCount).toBe(3);
    expect(sme.calculatedLimit).toBe(85_000_000);
    expect(sme.estimatedReduction).toBe(85_000_000); // 1억(10억 × 10%)이 한도에 걸림
  });

  it('한도는 0원 아래로 내려가지 않는다', () => {
    const decreased = { ...result, prevCount: 50, currCount: 20 };
    const sme = buildSmeSpecialComparison(STANDARD_COMPANY, STANDARD_RULE, decreased);
    expect(sme.calculatedLimit).toBe(0);
    expect(sme.estimatedReduction).toBe(0);
  });

  it('감면을 적용하지 않는 회사는 applicable=false, 감면액 0', () => {
    const company = { ...STANDARD_COMPANY, appliedCredits: [] };
    const sme = buildSmeSpecialComparison(company, STANDARD_RULE, result);
    expect(sme.applicable).toBe(false);
    expect(sme.estimatedReduction).toBe(0);
  });
});

describe('중복적용 경고', () => {
  it('적용 중인 공제·감면마다 경고가 생기고 §127을 근거로 든다', () => {
    const warnings = buildDuplicateWarnings({ ...STANDARD_COMPANY, appliedCredits: ['sme_special', 'rnd'] });
    expect(warnings.length).toBeGreaterThanOrEqual(2);
    warnings.forEach((warning) => expect(warning.statuteRef).toContain('§127'));
  });

  it('적용 중인 공제·감면이 없으면 경고도 없다', () => {
    expect(buildDuplicateWarnings({ ...STANDARD_COMPANY, appliedCredits: [] })).toEqual([]);
  });
});

describe('전체 결과 조립', () => {
  const output = buildComplianceAndPostCare({
    company: STANDARD_COMPANY,
    employees: STANDARD_EMPLOYEES,
    rule: STANDARD_RULE,
    result,
    previousRoster: null,
  });

  it('사후관리 유지 기준 인원 = 올해 말 인원', () => {
    expect(output.postCare.requiredHeadcount).toBe(21);
    expect(output.postCare.decreaseImpacts).toHaveLength(3);
  });

  it('이전 명부가 없으면 비교 결과가 비어 있다', () => {
    expect(output.rosterDiff.hasPreviousRoster).toBe(false);
    expect(output.rosterDiff.creditDifference).toBe(0);
    expect(output.rosterDiff.currentTotalCredit).toBe(286_000_000);
  });

  it('최저한세 안내가 있다', () => {
    expect(output.minimumTaxNotice).toContain('최저한세');
  });

  it('단정·권유 표현이 없다', () => {
    const text = JSON.stringify({
      duplicateWarnings: output.duplicateWarnings,
      minimumTaxNotice: output.minimumTaxNotice,
    });
    expect(text).not.toMatch(BANNED_WORDS);
  });

  it('이전 명부에서 청년 1명이 빠져 있었다면 차액은 청년 1명분', () => {
    const previous = STANDARD_EMPLOYEES.filter((employee) => employee.employeeId !== 'Y006');
    const withPrev = buildComplianceAndPostCare({
      company: STANDARD_COMPANY,
      employees: STANDARD_EMPLOYEES,
      rule: STANDARD_RULE,
      result,
      previousRoster: previous,
    });
    expect(withPrev.rosterDiff.hasPreviousRoster).toBe(true);
    expect(withPrev.rosterDiff.creditDifference).toBe(7_000_000 + 16_000_000 + 17_000_000);
  });
});
