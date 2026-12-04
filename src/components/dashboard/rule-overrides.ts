import type { TaxRuleTable } from '@/schemas';

/**
 * 세무사가 화면에서 수정한 규칙 테이블(Rule Table)을 저장하는 모듈.
 *
 * ⚠️ 여기서 세액을 계산하지 않습니다. "수정된 규칙표"만 보관하고,
 *    금액은 기존 엔진(calculateCredits)이 이 규칙표를 받아 계산합니다.
 * ⚠️ 기본 규칙 데이터(src/data/defaultRules.ts)는 건드리지 않고,
 *    같은 과세연도·지역·규모 조합에 대한 "덮어쓰기 값"만 localStorage 에 저장합니다.
 */

export type RuleOverrideMap = Record<string, TaxRuleTable>;

export const RULE_OVERRIDES_KEY = 'gongje-radar:rule-overrides:v1';

const EMPTY: RuleOverrideMap = {};

/** 과세연도|지역|기업규모 → 규칙표 1개 */
export function ruleKeyOf(rule: Pick<TaxRuleTable, 'year' | 'region' | 'companySize'>): string {
  return `${rule.year}|${rule.region}|${rule.companySize}`;
}

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function isCreditTuple(value: unknown): value is [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((item) => typeof item === 'number' && Number.isFinite(item) && item >= 0)
  );
}

/** 저장된 값이 화면에서 그대로 쓸 수 있는 규칙표인지 검사합니다. */
export function isValidRule(value: unknown): value is TaxRuleTable {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;

  return (
    typeof record.year === 'number' &&
    Number.isInteger(record.year) &&
    (record.region === 'capital' || record.region === 'non_capital') &&
    (record.companySize === 'sme' || record.companySize === 'middle') &&
    isCreditTuple(record.youthCredit) &&
    isCreditTuple(record.regularCredit) &&
    typeof record.legalBasis === 'string' &&
    Array.isArray(record.requiredDocs) &&
    record.requiredDocs.every((doc) => typeof doc === 'string') &&
    typeof record.isVerified === 'boolean' &&
    typeof record.smeReductionCapBase === 'number' &&
    Number.isFinite(record.smeReductionCapBase) &&
    typeof record.smeReductionPenaltyPerWorker === 'number' &&
    Number.isFinite(record.smeReductionPenaltyPerWorker) &&
    typeof record.smeReductionVerified === 'boolean'
  );
}

export function loadRuleOverrides(): RuleOverrideMap {
  if (!isBrowser()) return EMPTY;
  try {
    const raw = window.localStorage.getItem(RULE_OVERRIDES_KEY);
    if (!raw) return EMPTY;

    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return EMPTY;

    const result: RuleOverrideMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (isValidRule(value)) result[key] = value;
    }
    return result;
  } catch {
    return EMPTY;
  }
}

export function saveRuleOverrides(map: RuleOverrideMap): void {
  if (!isBrowser()) return;
  try {
    if (Object.keys(map).length === 0) {
      window.localStorage.removeItem(RULE_OVERRIDES_KEY);
      return;
    }
    window.localStorage.setItem(RULE_OVERRIDES_KEY, JSON.stringify(map));
  } catch {
    /* noop */
  }
}

export function clearRuleOverrides(): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.removeItem(RULE_OVERRIDES_KEY);
  } catch {
    /* noop */
  }
}

export type RuleSource = 'override' | 'data' | 'fallback';

export interface PickedRule {
  rule: TaxRuleTable;
  source: RuleSource;
  /** 저장/삭제에 쓰는 키 (과세연도|지역|규모) */
  key: string;
}

/**
 * 적용할 규칙표를 고릅니다.
 *
 * 1순위: 세무사가 저장한 수정값 (과세연도·지역·규모 조합이 같을 때)
 * 2순위: 기본 규칙 데이터 (findRule 결과)
 * 3순위: 최후 기본값 (DEFAULT_RULE) — 이때는 화면에 안내 배너를 띄웁니다.
 */
export function pickRule(args: {
  year: number;
  region: TaxRuleTable['region'];
  companySize: TaxRuleTable['companySize'];
  base?: TaxRuleTable;
  fallback: TaxRuleTable;
  overrides: RuleOverrideMap;
}): PickedRule {
  const key = `${args.year}|${args.region}|${args.companySize}`;

  const override = args.overrides[key];
  if (override) return { rule: override, source: 'override', key };

  if (args.base) return { rule: args.base, source: 'data', key };

  return { rule: args.fallback, source: 'fallback', key };
}

/** 저장 전 값 정리: 음수/소수/NaN 을 0 이상 정수로 맞춥니다. */
export function sanitizeRule(rule: TaxRuleTable): TaxRuleTable {
  const toAmount = (value: number): number =>
    Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;

  return {
    ...rule,
    youthCredit: [
      toAmount(rule.youthCredit[0]),
      toAmount(rule.youthCredit[1]),
      toAmount(rule.youthCredit[2]),
    ],
    regularCredit: [
      toAmount(rule.regularCredit[0]),
      toAmount(rule.regularCredit[1]),
      toAmount(rule.regularCredit[2]),
    ],
    smeReductionCapBase: toAmount(rule.smeReductionCapBase),
    smeReductionPenaltyPerWorker: toAmount(rule.smeReductionPenaltyPerWorker),
  };
}

/** 수정본을 저장할 map 을 만듭니다. (기존 map 은 변경하지 않음) */
export function withRuleOverride(
  map: RuleOverrideMap,
  rule: TaxRuleTable,
): RuleOverrideMap {
  const sanitized = sanitizeRule(rule);
  return { ...map, [ruleKeyOf(sanitized)]: sanitized };
}

/** 특정 키의 수정값을 지운 새 map 을 돌려줍니다. */
export function withoutRuleOverride(map: RuleOverrideMap, key: string): RuleOverrideMap {
  if (!(key in map)) return map;
  const next = { ...map };
  delete next[key];
  return next;
}