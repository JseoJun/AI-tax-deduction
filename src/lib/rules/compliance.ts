/**
 * 법령·중복 점검 + 사후관리 + 명부 비교 결과 생성 (Track A, 순수 함수)
 *
 * - 네트워크 호출(fetch, AI API) 금지
 * - 금액은 원 단위 정수 (소수점 이하 버림)
 * - 문구는 객관적 안내만 사용 (확정·추천·보장 등 단정 표현 금지)
 */
import type {
  CalculationResult,
  CompanyProfile,
  ComplianceAndPostCare,
  EmployeeRecord,
  TaxRuleTable,
} from '@/schemas';
import { buildCheckTimeline, buildDecreaseImpacts, calculateCredits } from './calculateCredits';
import { buildRosterDiff } from './postCare';

export interface ComplianceInput {
  company: CompanyProfile;
  employees: EmployeeRecord[];
  rule: TaxRuleTable;
  result: CalculationResult;
  /** 직전에 업로드한 명부. 없으면 null */
  previousRoster?: EmployeeRecord[] | null;
}

const DUPLICATE_STATUTE = '조세특례제한법 §127④';
const MINIMUM_TAX_STATUTE = '조세특례제한법 §132';

const CREDIT_LABELS: Record<CompanyProfile['appliedCredits'][number], { name: string; statute: string }> = {
  sme_special: { name: '중소기업 특별세액감면', statute: '조세특례제한법 §7' },
  investment: { name: '통합투자세액공제', statute: '조세특례제한법 §24' },
  rnd: { name: '연구·인력개발비 세액공제', statute: '조세특례제한법 §10' },
};

/** 상시근로자 감소 인원 (증가했으면 0) */
export function getReducedWorkerCount(result: CalculationResult): number {
  return Math.max(0, result.prevCount - result.currCount);
}

/** 중소기업 특별세액감면 간이 비교 */
export function buildSmeSpecialComparison(
  company: CompanyProfile,
  rule: TaxRuleTable,
  result: CalculationResult,
): ComplianceAndPostCare['smeSpecialComparison'] {
  const applicable = company.size === 'sme' && company.appliedCredits.includes('sme_special');
  const reducedWorkerCount = getReducedWorkerCount(result);
  const calculatedLimit = Math.max(
    0,
    rule.smeReductionCapBase - reducedWorkerCount * rule.smeReductionPenaltyPerWorker,
  );
  const rawReduction = Math.floor(Math.max(0, company.calculatedTax) * Math.max(0, company.smeReductionRate));
  const estimatedReduction = applicable ? Math.min(rawReduction, calculatedLimit) : 0;

  return {
    applicable,
    reducedWorkerCount,
    calculatedLimit,
    estimatedReduction,
    isVerified: rule.smeReductionVerified,
  };
}

/** 함께 적용 중인 공제·감면별 중복지원 배제 검토 안내 */
export function buildDuplicateWarnings(company: CompanyProfile): ComplianceAndPostCare['duplicateWarnings'] {
  const warnings: ComplianceAndPostCare['duplicateWarnings'] = company.appliedCredits.map((credit) => {
    const label = CREDIT_LABELS[credit];
    return {
      creditType: label.name,
      statuteRef: `${DUPLICATE_STATUTE} / ${label.statute}`,
      message: `통합고용세액공제와 ${label.name}을(를) 같은 과세연도에 적용하는 경우, 중복지원 배제(택1) 대상인지 법령 원문으로 검토가 필요함.`,
    };
  });

  if (company.appliedCredits.includes('sme_special') && company.appliedCredits.includes('investment')) {
    warnings.push({
      creditType: '중소기업 특별세액감면 + 통합투자세액공제',
      statuteRef: DUPLICATE_STATUTE,
      message: '세액감면과 투자 관련 세액공제를 함께 입력함. 두 제도 간 중복지원 배제 해당 여부를 별도로 검토해야 함.',
    });
  }

  return warnings;
}

/** 최저한세 안내 문구 */
export function buildMinimumTaxNotice(company: CompanyProfile, result: CalculationResult): string {
  const targets = ['통합고용세액공제'];
  if (company.appliedCredits.includes('sme_special')) targets.push('중소기업 특별세액감면');

  const base = `${targets.join('과 ')}은(는) 최저한세(${MINIMUM_TAX_STATUTE}) 적용 대상이 될 수 있음. 최저한세 계산 결과에 따라 해당 과세연도에 실제 공제·감면되는 금액이 산출액보다 적을 수 있으며, 공제받지 못한 금액의 이월공제 가능 여부를 함께 검토해야 함.`;

  if (company.calculatedTax > 0 && result.yearlyCredits[0] > company.calculatedTax) {
    return `${base} (입력된 산출세액보다 1차연도 공제 후보액이 큼)`;
  }
  return base;
}

/** 화면의 법령·중복 점검 / 사후관리 / 명부 비교 탭에 넘길 전체 결과 */
export function buildComplianceAndPostCare(input: ComplianceInput): ComplianceAndPostCare {
  const { company, employees, rule, result } = input;
  const previousRoster = input.previousRoster ?? null;

  const previousTotalCredit = previousRoster ? calculateCredits(company, previousRoster, rule).totalCredit : 0;
  const currentTotalCredit = result.totalCredit;

  return {
    duplicateWarnings: buildDuplicateWarnings(company),
    smeSpecialComparison: buildSmeSpecialComparison(company, rule, result),
    minimumTaxNotice: buildMinimumTaxNotice(company, result),
    postCare: {
      requiredHeadcount: result.currCount,
      decreaseImpacts: buildDecreaseImpacts(result, rule),
      timeline: buildCheckTimeline(employees, company.targetYear),
    },
    rosterDiff: {
      hasPreviousRoster: previousRoster !== null,
      changes: buildRosterDiff(previousRoster, employees),
      previousTotalCredit,
      currentTotalCredit,
      creditDifference: previousRoster ? currentTotalCredit - previousTotalCredit : 0,
    },
  };
}
