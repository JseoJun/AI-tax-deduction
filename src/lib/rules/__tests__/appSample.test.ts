import { describe, expect, it } from 'vitest';
import { DEFAULT_RULE } from '@/data/defaultRules';
import { defaultCompanyProfile, mockEmployees27 } from '@/data/mockEmployees27';
import { calculateCredits } from '../calculateCredits';

/**
 * 앱의 "샘플 불러오기" / ?demo=1 명부가 명세 11장 1단계 표준 구성을 유지하는지 확인합니다.
 * (docs/test-data/01_demo_2026.xlsx 와 같은 데이터)
 */
describe('앱 샘플 명부 (명세 표준 구성)', () => {
  const result = calculateCredits(defaultCompanyProfile, mockEmployees27, DEFAULT_RULE);
  const count = (category: string) =>
    result.employeeJudgments.filter((judgment) => judgment.category === category).length;

  it('27명, 전년 말 13명 → 올해 말 21명 (청년 6 + 일반 2 순증가)', () => {
    expect(mockEmployees27).toHaveLength(27);
    expect(result.prevCount).toBe(13);
    expect(result.currCount).toBe(21);
    expect(result.netIncrease).toBe(8);
    expect(result.youthCount).toBe(6);
    expect(result.regularCount).toBe(2);
  });

  it('1·2·3년차 5,000만 / 1억 1,400만 / 1억 2,200만, 합계 2억 8,600만 원', () => {
    expect(result.yearlyCredits).toEqual([50_000_000, 114_000_000, 122_000_000]);
    expect(result.totalCredit).toBe(286_000_000);
  });

  it('제외 2명(임원·1년 미만), 검토 필요 4명(예규 검색 시연용)', () => {
    expect(count('EXCLUDED')).toBe(2);
    expect(count('NEEDS_REVIEW')).toBe(4);
  });
});
