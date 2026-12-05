import { describe, expect, it } from 'vitest';
import type { TaxRuleTable } from '@/schemas';
import {
  isValidRule,
  pickRule,
  ruleKeyOf,
  sanitizeRule,
  withRuleOverride,
  withoutRuleOverride,
  type RuleOverrideMap,
} from './rule-overrides';

const baseRule: TaxRuleTable = {
  year: 2026,
  region: 'non_capital',
  companySize: 'sme',
  youthCredit: [7_000_000, 16_000_000, 17_000_000],
  regularCredit: [4_000_000, 9_000_000, 10_000_000],
  legalBasis: '조세특례제한법 제29조의8',
  requiredDocs: ['상시근로자 수 확인서'],
  isVerified: false,
  verificationNote: '임시값',
  smeReductionCapBase: 50_000_000,
  smeReductionPenaltyPerWorker: 1_000_000,
  smeReductionVerified: false,
};

const fallbackRule: TaxRuleTable = { ...baseRule, year: 2026 };

describe('ruleKeyOf', () => {
  it('연도|지역|규모 조합으로 키를 만든다', () => {
    expect(ruleKeyOf(baseRule)).toBe('2026|non_capital|sme');
    expect(ruleKeyOf({ ...baseRule, year: 2025, region: 'capital', companySize: 'middle' })).toBe(
      '2025|capital|middle',
    );
  });
});

describe('pickRule', () => {
  it('수정값이 있으면 수정값을 쓴다', () => {
    const override: TaxRuleTable = { ...baseRule, youthCredit: [1, 2, 3] };
    const overrides: RuleOverrideMap = { [ruleKeyOf(baseRule)]: override };

    const picked = pickRule({
      year: 2026,
      region: 'non_capital',
      companySize: 'sme',
      base: baseRule,
      fallback: fallbackRule,
      overrides,
    });

    expect(picked.source).toBe('override');
    expect(picked.rule.youthCredit).toEqual([1, 2, 3]);
  });

  it('수정값이 없으면 기본 데이터를 쓴다', () => {
    const picked = pickRule({
      year: 2026,
      region: 'non_capital',
      companySize: 'sme',
      base: baseRule,
      fallback: fallbackRule,
      overrides: {},
    });

    expect(picked.source).toBe('data');
    expect(picked.rule.youthCredit).toEqual([7_000_000, 16_000_000, 17_000_000]);
  });

  it('기본 데이터가 없으면 fallback 을 쓴다 (조합 키는 조회 조건 기준)', () => {
    const picked = pickRule({
      year: 2024,
      region: 'capital',
      companySize: 'middle',
      base: undefined,
      fallback: fallbackRule,
      overrides: {},
    });

    expect(picked.source).toBe('fallback');
    expect(picked.rule).toBe(fallbackRule);
    expect(picked.key).toBe('2024|capital|middle');
  });

  it('기본 데이터가 없어도 해당 조합의 수정값이 있으면 수정값을 쓴다', () => {
    const override: TaxRuleTable = { ...baseRule, year: 2024, region: 'capital', companySize: 'middle' };
    const overrides: RuleOverrideMap = { '2024|capital|middle': override };

    const picked = pickRule({
      year: 2024,
      region: 'capital',
      companySize: 'middle',
      base: undefined,
      fallback: fallbackRule,
      overrides,
    });

    expect(picked.source).toBe('override');
    expect(picked.rule.year).toBe(2024);
  });

  it('다른 조합의 수정값은 쓰지 않는다', () => {
    const overrides: RuleOverrideMap = { '2025|capital|sme': { ...baseRule, youthCredit: [1, 2, 3] } };

    const picked = pickRule({
      year: 2026,
      region: 'non_capital',
      companySize: 'sme',
      base: baseRule,
      fallback: fallbackRule,
      overrides,
    });

    expect(picked.source).toBe('data');
    expect(picked.rule.youthCredit).toEqual([7_000_000, 16_000_000, 17_000_000]);
  });
});

describe('withRuleOverride / withoutRuleOverride', () => {
  it('수정본을 조합 키로 저장한다', () => {
    const next = withRuleOverride({}, { ...baseRule, youthCredit: [11, 12, 13] });

    expect(next['2026|non_capital|sme'].youthCredit).toEqual([11, 12, 13]);
  });

  it('원본 map 을 변경하지 않는다', () => {
    const base: RuleOverrideMap = {};
    withRuleOverride(base, baseRule);
    expect(Object.keys(base)).toHaveLength(0);
  });

  it('수정값을 지우면 항목이 사라진다', () => {
    const map = withRuleOverride({}, baseRule);
    const cleared = withoutRuleOverride(map, ruleKeyOf(baseRule));

    expect(cleared).toEqual({});
    expect(withoutRuleOverride(cleared, 'nope|capital|sme')).toBe(cleared);
  });
});

describe('sanitizeRule', () => {
  it('음수·소수·NaN 을 0 이상 정수로 맞춘다', () => {
    const sanitized = sanitizeRule({
      ...baseRule,
      youthCredit: [-1, 1.6, Number.NaN],
      regularCredit: [0, 9_999.4, Number.POSITIVE_INFINITY],
      smeReductionCapBase: -5,
    });

    expect(sanitized.youthCredit).toEqual([0, 2, 0]);
    expect(sanitized.regularCredit).toEqual([0, 9_999, 0]);
    expect(sanitized.smeReductionCapBase).toBe(0);
  });

  it('isVerified 는 그대로 유지한다', () => {
    expect(sanitizeRule({ ...baseRule, isVerified: true }).isVerified).toBe(true);
    expect(sanitizeRule({ ...baseRule, isVerified: false }).isVerified).toBe(false);
  });
});

describe('isValidRule', () => {
  it('정상 규칙표를 통과시킨다', () => {
    expect(isValidRule(baseRule)).toBe(true);
  });

  it('배열 길이가 3이 아니면 거부한다', () => {
    expect(isValidRule({ ...baseRule, youthCredit: [1, 2] })).toBe(false);
    expect(isValidRule({ ...baseRule, regularCredit: [1, 2, 3, 4] })).toBe(false);
  });

  it('음수 금액이나 문자열이 섞이면 거부한다', () => {
    expect(isValidRule({ ...baseRule, youthCredit: [-1, 1, 1] })).toBe(false);
    expect(isValidRule({ ...baseRule, regularCredit: [1, '2', 3] })).toBe(false);
  });

  it('필수 필드가 빠지면 거부한다', () => {
    const { isVerified: _isVerified, ...withoutVerified } = baseRule;
    void _isVerified;

    expect(isValidRule(withoutVerified)).toBe(false);
    expect(isValidRule(null)).toBe(false);
    expect(isValidRule([])).toBe(false);
    expect(isValidRule('rule')).toBe(false);
  });
});