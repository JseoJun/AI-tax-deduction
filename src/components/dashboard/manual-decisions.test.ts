import { describe, expect, it } from 'vitest';
import type { EmployeeRecord } from '@/schemas';
import {
  applyManualDecisions,
  decisionOf,
  withDecision,
  withoutDecision,
  type ManualDecisionMap,
} from './manual-decisions';

const employee = (overrides: Partial<EmployeeRecord> = {}): EmployeeRecord => ({
  employeeId: 'EMP-001',
  name: '테스트',
  birthDate: '1990-01-01',
  hireDate: '2026-01-02',
  resignDate: null,
  contractType: 'regular',
  isExecutive: false,
  militaryMonths: 0,
  specialFlag: 'NONE',
  ...overrides,
});

describe('applyManualDecisions', () => {
  it('판단이 없으면 직원 목록을 그대로 둔다', () => {
    const employees = [employee(), employee({ employeeId: 'EMP-002', specialFlag: 'PARENTAL_LEAVE' })];
    const result = applyManualDecisions(employees, {});

    expect(result.employees).toHaveLength(2);
    expect(result.includedCount).toBe(0);
    expect(result.excludedCount).toBe(0);
    expect(result.employees[1].specialFlag).toBe('PARENTAL_LEAVE');
  });

  it('포함 판단 시 specialFlag 만 NONE 으로 바꾼다 (다른 값은 유지)', () => {
    const target = employee({ employeeId: 'EMP-017', specialFlag: 'PARENTAL_LEAVE', specialNote: '육아휴직' });
    const map: ManualDecisionMap = {
      'EMP-017': { decision: 'INCLUDE', decidedAt: '2026-01-01T00:00:00.000Z', precedentDocIds: ['서면-2024-1'] },
    };

    const result = applyManualDecisions([target], map);

    expect(result.employees).toHaveLength(1);
    expect(result.employees[0].specialFlag).toBe('NONE');
    expect(result.employees[0].specialNote).toBe('육아휴직');
    expect(result.employees[0].employeeId).toBe('EMP-017');
    expect(result.includedCount).toBe(1);
    expect(result.excludedCount).toBe(0);
  });

  it('제외 판단 시 직원 목록에서 빠진다', () => {
    const map: ManualDecisionMap = {
      'EMP-020': { decision: 'EXCLUDE', decidedAt: '2026-01-01T00:00:00.000Z', precedentDocIds: [] },
    };

    const result = applyManualDecisions(
      [employee({ employeeId: 'EMP-020', specialFlag: 'BUSINESS_SUCCESSION' }), employee({ employeeId: 'EMP-001' })],
      map,
    );

    expect(result.employees.map((item) => item.employeeId)).toEqual(['EMP-001']);
    expect(result.excludedCount).toBe(1);
    expect(result.includedCount).toBe(0);
  });

  it('포함/제외를 섞어도 각각 정확히 집계한다', () => {
    const map: ManualDecisionMap = {
      'EMP-017': { decision: 'INCLUDE', decidedAt: '', precedentDocIds: [] },
      'EMP-020': { decision: 'EXCLUDE', decidedAt: '', precedentDocIds: [] },
      'EMP-025': { decision: 'INCLUDE', decidedAt: '', precedentDocIds: [] },
    };
    const employees = ['EMP-001', 'EMP-017', 'EMP-020', 'EMP-025'].map((employeeId) =>
      employee({ employeeId, specialFlag: 'REHIRED_SAME_YEAR' }),
    );

    const result = applyManualDecisions(employees, map);

    expect(result.employees.map((item) => item.employeeId)).toEqual(['EMP-001', 'EMP-017', 'EMP-025']);
    expect(result.includedCount).toBe(2);
    expect(result.excludedCount).toBe(1);
    expect(result.employees.filter((item) => item.specialFlag === 'NONE')).toHaveLength(2);
  });
});

describe('withDecision / withoutDecision', () => {
  it('판단을 기록하고 시각·근거 docId 를 남긴다', () => {
    const next = withDecision({}, 'EMP-017', 'INCLUDE', ['서면-2024-법규소득-1892']);

    expect(next['EMP-017'].decision).toBe('INCLUDE');
    expect(next['EMP-017'].precedentDocIds).toEqual(['서면-2024-법규소득-1892']);
    expect(next['EMP-017'].decidedAt).not.toBe('');
    expect(decisionOf(next, 'EMP-017')?.decision).toBe('INCLUDE');
  });

  it('원본 map 을 변경하지 않는다', () => {
    const base: ManualDecisionMap = {};
    withDecision(base, 'EMP-017', 'INCLUDE');
    expect(Object.keys(base)).toHaveLength(0);
  });

  it('같은 직원의 판단을 바꾸면 덮어쓴다', () => {
    const included = withDecision({}, 'EMP-017', 'INCLUDE');
    const excluded = withDecision(included, 'EMP-017', 'EXCLUDE');

    expect(Object.keys(excluded)).toHaveLength(1);
    expect(excluded['EMP-017'].decision).toBe('EXCLUDE');
  });

  it('판단을 취소하면 항목이 사라진다', () => {
    const map = withDecision({}, 'EMP-017', 'INCLUDE');
    const cleared = withoutDecision(map, 'EMP-017');

    expect(cleared).toEqual({});
    expect(decisionOf(cleared, 'EMP-017')).toBeUndefined();
    // 없는 키를 지워도 안전
    expect(withoutDecision(cleared, 'EMP-999')).toBe(cleared);
  });
});