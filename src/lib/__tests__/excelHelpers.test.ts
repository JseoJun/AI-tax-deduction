import { describe, expect, it } from 'vitest';
import {
  findHeaderRowIndex,
  inferSpecialFlag,
  normalizeContractType,
  normalizeDateCell,
  pickEmployeeSheet,
  residentFrontToIso,
  rowsToRecords,
} from '../excelHelpers';

describe('주민번호 앞자리 → 생년월일', () => {
  it.each([
    ['900101', '1990-01-01'],
    ['050301', '2005-03-01'],
    ['150301-3', '2015-03-01'],
    ['9001011234567', '1990-01-01'],
  ])('%s → %s', (input, expected) => {
    expect(residentFrontToIso(input, 2026).value).toBe(expected);
  });

  it('엑셀이 앞 0을 지운 숫자(315)는 000315로 본다', () => {
    expect(residentFrontToIso(315, 2026).value).toBe('2000-03-15');
  });

  it('없는 날짜는 null + 경고', () => {
    const result = residentFrontToIso('900231', 2026);
    expect(result.value).toBeNull();
    expect(result.warning).toBeDefined();
  });
});

describe('날짜 셀 변환', () => {
  it.each<[unknown, string]>([
    ['2026-03-02', '2026-03-02'],
    ['2026.03.02', '2026-03-02'],
    ['2026/3/2', '2026-03-02'],
    ['20260302', '2026-03-02'],
    [20260302, '2026-03-02'],
    ['2026년 3월 2일', '2026-03-02'],
    [46083, '2026-03-02'], // 엑셀 날짜 일련번호
    [new Date(2026, 2, 2), '2026-03-02'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeDateCell(input).value).toBe(expected);
  });

  it('주민번호 열이면 숫자를 주민번호 앞자리로 해석한다', () => {
    expect(normalizeDateCell(315, { residentHint: true, targetYear: 2026 }).value).toBe('2000-03-15');
  });

  it('빈 칸은 null, 경고 없음', () => {
    expect(normalizeDateCell('')).toEqual({ value: null });
  });
});

describe('비고 → 예외구분', () => {
  it.each([
    ['2025.3~12 육아휴직 후 복직, 4대보험 납부유예', 'PARENTAL_LEAVE'],
    ['육아기 근로시간 단축 근무', 'PART_TIME_PRO_RATA'],
    ['법인전환에 따른 고용승계', 'BUSINESS_SUCCESSION'],
    ['같은 해 퇴사 후 재입사', 'REHIRED_SAME_YEAR'],
    ['PARENTAL_LEAVE', 'PARENTAL_LEAVE'],
    ['', 'NONE'],
    ['우수사원 표창', 'NONE'],
  ])('%s → %s', (input, expected) => {
    expect(inferSpecialFlag(input)).toBe(expected);
  });
});

describe('계약형태 변환', () => {
  it.each([
    ['정규직', 'regular'],
    ['계약직(1년 이상)', 'over_1y'],
    ['1년 미만 계약', 'under_1y'],
    ['단시간(월 60시간 미만)', 'short_time_under_60h'],
    ['regular', 'regular'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeContractType(input)).toBe(expected);
  });

  it('알 수 없는 값은 null', () => {
    expect(normalizeContractType('기타')).toBeNull();
  });
});

describe('제목 줄·여러 시트', () => {
  const rows = [
    ['(주)가나다 직원명부'],
    [],
    ['사번', '성명', '입사일', '비고'],
    ['E1', '김가상', '2026-03-02', ''],
  ];

  it('제목 줄을 건너뛰고 헤더 행을 찾는다', () => {
    expect(findHeaderRowIndex(rows)).toBe(2);
  });

  it('헤더가 1행이면 0', () => {
    expect(findHeaderRowIndex(rows.slice(2))).toBe(0);
  });

  it('명부가 있는 시트를 고른다', () => {
    const pick = pickEmployeeSheet([
      { name: '요약', rows: [['합계', 21]] },
      { name: '명부', rows },
    ]);
    expect(pick?.name).toBe('명부');
    expect(pick?.headerRowIndex).toBe(2);
    expect(pick?.otherSheets).toEqual(['요약']);
  });

  it('헤더 아래 빈 행은 버리고 레코드로 만든다', () => {
    const { headers, records } = rowsToRecords([...rows, ['', '', '', '']], 2);
    expect(headers).toEqual(['사번', '성명', '입사일', '비고']);
    expect(records).toHaveLength(1);
    expect(records[0]['성명']).toBe('김가상');
  });
});
