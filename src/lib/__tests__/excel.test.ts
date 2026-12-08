import { describe, expect, it } from 'vitest';
import { buildEmployeesFromRows, toIsoDate, toSpecialFlag } from '../excel';

const mapping = {
  사원번호: 'employeeId',
  성함: 'name',
  주민번호앞자리: 'birthDate',
  채용일자: 'hireDate',
  고용구분: 'contractType',
  비고: 'specialNote',
};

describe('buildEmployeesFromRows', () => {
  const { employees, warnings } = buildEmployeesFromRows(
    [
      { 사원번호: 'E1', 성함: '김가상', 주민번호앞자리: '000315', 채용일자: '2026.03.02', 고용구분: '정규직', 비고: '육아기 근로시간 단축 근무' },
      { 사원번호: 'E2', 성함: '이가상', 주민번호앞자리: 900101, 채용일자: 46083, 고용구분: '계약직(1년 이상)', 비고: '2025.3~12 육아휴직 후 복직, 4대보험 납부유예' },
      { 사원번호: 'E3', 성함: '박가상', 주민번호앞자리: 315, 채용일자: '2026년 3월 2일', 고용구분: '이상한값', 비고: '법인전환에 따른 고용승계' },
      { 사원번호: 'E4', 성함: '최가상', 주민번호앞자리: '950231', 채용일자: '2026-03-02', 고용구분: '', 비고: '' },
    ],
    mapping,
    { targetYear: 2026, headerRowNumber: 3 },
  );

  it('주민번호 앞자리를 생년월일로 바꾼다 (앞 0이 빠진 숫자 포함)', () => {
    expect(employees.map((employee) => employee.birthDate)).toEqual(['2000-03-15', '1990-01-01', '2000-03-15']);
  });

  it('여러 형식의 입사일을 읽는다', () => {
    expect(employees.every((employee) => employee.hireDate === '2026-03-02')).toBe(true);
  });

  it('비고 문구로 예외구분을 추론한다', () => {
    expect(employees.map((employee) => employee.specialFlag)).toEqual([
      'PART_TIME_PRO_RATA',
      'PARENTAL_LEAVE',
      'BUSINESS_SUCCESSION',
    ]);
  });

  it('알 수 없는 계약형태와 없는 날짜는 경고를 남긴다 (행 번호는 헤더 위치 반영)', () => {
    expect(warnings.some((warning) => warning.startsWith('6행') && warning.includes('계약형태'))).toBe(true);
    expect(warnings.some((warning) => warning.startsWith('7행') && warning.includes('생년월일'))).toBe(true);
  });

  it('8자리 생년월일은 일반 날짜로 읽는다', () => {
    const result = buildEmployeesFromRows(
      [{ 생년월일: '19900101', 입사일: '2026-01-02', 성명: '정가상' }],
      { 생년월일: 'birthDate', 입사일: 'hireDate', 성명: 'name' },
    );
    expect(result.employees[0].birthDate).toBe('1990-01-01');
  });
});

describe('값 변환', () => {
  it('없는 날짜는 null', () => {
    expect(toIsoDate('2024-02-30')).toBeNull();
  });

  it('뒤에 점이 남은 날짜도 읽는다', () => {
    expect(toIsoDate('1988.04.18.')).toBe('1988-04-18');
  });

  it('재입사는 REHIRED_SAME_YEAR', () => {
    expect(toSpecialFlag('같은 해 퇴사 후 재입사')).toBe('REHIRED_SAME_YEAR');
  });
});
