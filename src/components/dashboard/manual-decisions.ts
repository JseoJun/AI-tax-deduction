import type { EmployeeRecord } from '@/schemas';

/**
 * 세무사가 직접 내린 "포함 / 제외" 판단을 저장하는 모듈.
 *
 * ⚠️ 이 판단은 AI/RAG 가 대신 내리지 않습니다. 화면에서 세무사가 버튼을 눌러야만 기록됩니다.
 * ⚠️ 세액 계산은 여기서 하지 않습니다. 판단이 반영된 "직원 목록"만 만들어 주고,
 *    실제 금액은 기존 Rule Engine(calculateCredits)이 그대로 계산합니다.
 */

export type ManualDecision = 'INCLUDE' | 'EXCLUDE';

export interface ManualDecisionEntry {
  decision: ManualDecision;
  /** 판단 시각 (ISO 문자열) — 감사 대응용 */
  decidedAt: string;
  /** 판단할 때 참고한 예규 docId (최대 3건) — 감사 대응용 */
  precedentDocIds: string[];
}

export type ManualDecisionMap = Record<string, ManualDecisionEntry>;

export const MANUAL_DECISIONS_KEY = 'gongje-radar:manual-decisions:v1';

const EMPTY: ManualDecisionMap = {};

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function parseEntry(value: unknown): ManualDecisionEntry | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const decision = record.decision;
  if (decision !== 'INCLUDE' && decision !== 'EXCLUDE') return null;

  return {
    decision,
    decidedAt: typeof record.decidedAt === 'string' ? record.decidedAt : '',
    precedentDocIds: Array.isArray(record.precedentDocIds)
      ? record.precedentDocIds.filter((docId): docId is string => typeof docId === 'string')
      : [],
  };
}

export function loadManualDecisions(): ManualDecisionMap {
  if (!isBrowser()) return EMPTY;
  try {
    const raw = window.localStorage.getItem(MANUAL_DECISIONS_KEY);
    if (!raw) return EMPTY;

    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return EMPTY;

    const result: ManualDecisionMap = {};
    for (const [employeeId, value] of Object.entries(parsed as Record<string, unknown>)) {
      const entry = parseEntry(value);
      if (entry) result[employeeId] = entry;
    }
    return result;
  } catch {
    return EMPTY;
  }
}

export function saveManualDecisions(map: ManualDecisionMap): void {
  if (!isBrowser()) return;
  try {
    if (Object.keys(map).length === 0) {
      window.localStorage.removeItem(MANUAL_DECISIONS_KEY);
      return;
    }
    window.localStorage.setItem(MANUAL_DECISIONS_KEY, JSON.stringify(map));
  } catch {
    // 용량 초과/사생활 보호 모드에서는 조용히 무시합니다.
  }
}

export function clearManualDecisions(): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.removeItem(MANUAL_DECISIONS_KEY);
  } catch {
    /* noop */
  }
}

export function decisionOf(
  map: ManualDecisionMap,
  employeeId: string,
): ManualDecisionEntry | undefined {
  return map[employeeId];
}

/** 판단을 기록한 새 map 을 돌려줍니다. (기존 map 은 변경하지 않음) */
export function withDecision(
  map: ManualDecisionMap,
  employeeId: string,
  decision: ManualDecision,
  precedentDocIds: string[] = [],
): ManualDecisionMap {
  return {
    ...map,
    [employeeId]: {
      decision,
      decidedAt: new Date().toISOString(),
      precedentDocIds,
    },
  };
}

/** 판단을 취소한 새 map 을 돌려줍니다. */
export function withoutDecision(
  map: ManualDecisionMap,
  employeeId: string,
): ManualDecisionMap {
  if (!(employeeId in map)) return map;
  const next = { ...map };
  delete next[employeeId];
  return next;
}

export interface AppliedManualDecisions {
  /** 엔진에 넘길 직원 목록 (제외된 직원은 빠지고, 포함된 직원은 일반 직원으로 전환됨) */
  employees: EmployeeRecord[];
  includedCount: number;
  excludedCount: number;
}

/**
 * 세무사 판단을 직원 목록에 반영합니다.
 *
 * - `EXCLUDE` → 목록에서 제외 (엔진이 집계하지 않음)
 * - `INCLUDE` → `specialFlag` 를 'NONE' 으로 바꿔 "특수 케이스" 표시만 해제하고 그대로 둠
 *   → 청년/일반 판정, 임원·계약형태 제외 같은 규칙은 **기존 엔진이 그대로** 수행합니다.
 * - 판단이 없는 직원은 그대로 유지 (특수 케이스는 지금처럼 NEEDS_REVIEW 로 남음)
 */
export function applyManualDecisions(
  employees: EmployeeRecord[],
  map: ManualDecisionMap,
): AppliedManualDecisions {
  const nextEmployees: EmployeeRecord[] = [];
  let includedCount = 0;
  let excludedCount = 0;

  for (const employee of employees) {
    const entry = map[employee.employeeId];

    if (!entry) {
      nextEmployees.push(employee);
      continue;
    }

    if (entry.decision === 'EXCLUDE') {
      excludedCount += 1;
      continue;
    }

    includedCount += 1;
    nextEmployees.push({ ...employee, specialFlag: 'NONE' });
  }

  return { employees: nextEmployees, includedCount, excludedCount };
}