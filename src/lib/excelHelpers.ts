/**
 * 엑셀 파서 보조 함수 (순수 함수, 브라우저·Node 공용)
 *
 * - 날짜/주민번호 앞자리 → YYYY-MM-DD
 * - 비고 문구 → 예외구분(specialFlag) 추론
 * - 계약형태 한글 → 코드
 * - 제목 줄이 있는 시트에서 헤더 행 찾기
 * - 여러 시트 중 직원 명부 시트 고르기
 *
 * 주민번호 7번째 자리 이후는 세기 판별에만 쓰고 어디에도 저장하지 않는다.
 */
import type { ContractType, SpecialFlag } from '@/schemas';

// ─── 날짜 ──────────────────────────────────────────────────────────

export interface DateParseResult {
  value: string | null;
  warning?: string;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

function toIso(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** 엑셀 날짜 일련번호(1900 날짜 체계) → YYYY-MM-DD */
export function excelSerialToIso(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1) return null;
  const ms = Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000;
  const date = new Date(ms);
  return toIso(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

/**
 * 주민번호 앞자리 → YYYY-MM-DD
 * - "900101", 900101, 315(=000315, 엑셀이 앞 0을 지운 경우)
 * - "900101-1", "9001011", "900101-1234567" → 7번째 자리로 세기 판별
 * - 6자리만 있으면 YY ≤ (과세연도 − 15)의 끝 두 자리 → 2000년대, 아니면 1900년대
 */
export function residentFrontToIso(raw: unknown, targetYear: number): DateParseResult {
  const text = typeof raw === 'number' ? String(Math.trunc(raw)) : String(raw ?? '').trim();
  const digits = text.replace(/[^0-9]/g, '');
  if (!digits) return { value: null };

  let front: string;
  let genderDigit: number | null = null;
  if (digits.length >= 7) {
    front = digits.slice(0, 6);
    genderDigit = Number(digits[6]);
  } else if (digits.length <= 6) {
    front = digits.padStart(6, '0');
  } else {
    return { value: null, warning: `주민번호 앞자리 형식을 알 수 없음: ${digits.slice(0, 6)}` };
  }

  const yy = Number(front.slice(0, 2));
  const month = Number(front.slice(2, 4));
  const day = Number(front.slice(4, 6));

  let century: number;
  if (genderDigit !== null && [1, 2, 5, 6].includes(genderDigit)) century = 1900;
  else if (genderDigit !== null && [3, 4, 7, 8].includes(genderDigit)) century = 2000;
  else if (genderDigit !== null && [9, 0].includes(genderDigit)) century = 1800;
  else century = yy <= (targetYear - 15) % 100 ? 2000 : 1900;

  const iso = toIso(century + yy, month, day);
  return iso ? { value: iso } : { value: null, warning: `존재하지 않는 날짜(주민번호 앞자리): ${front}` };
}

/**
 * 일반 날짜 셀 → YYYY-MM-DD
 * Date 객체, 엑셀 일련번호, "2026-03-02", "2026.03.02", "2026/3/2", "20260302", "2026년 3월 2일"
 * residentHint=true 이면 6자리 숫자를 주민번호 앞자리로 해석한다.
 */
export function normalizeDateCell(
  raw: unknown,
  options: { residentHint?: boolean; targetYear?: number } = {},
): DateParseResult {
  const targetYear = options.targetYear ?? new Date().getFullYear();
  if (raw === null || raw === undefined || raw === '') return { value: null };

  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return { value: null, warning: '날짜 값을 읽을 수 없음' };
    // SheetJS cellDates 는 현지 자정 기준 Date 를 만든다
    return { value: toIso(raw.getFullYear(), raw.getMonth() + 1, raw.getDate()) };
  }

  if (options.residentHint) return residentFrontToIso(raw, targetYear);

  if (typeof raw === 'number') {
    if (raw >= 19000101 && raw <= 21001231) return normalizeDateCell(String(raw), options);
    if (raw >= 100000 && raw <= 999999) return residentFrontToIso(raw, targetYear);
    const iso = excelSerialToIso(raw);
    return iso ? { value: iso } : { value: null, warning: `날짜로 해석할 수 없는 숫자: ${raw}` };
  }

  const text = String(raw).trim();
  const ymd = text.match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*일?\.?$/);
  if (ymd) {
    const iso = toIso(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
    return iso ? { value: iso } : { value: null, warning: `존재하지 않는 날짜: ${text}` };
  }
  if (/^\d{8}$/.test(text)) {
    const iso = toIso(Number(text.slice(0, 4)), Number(text.slice(4, 6)), Number(text.slice(6, 8)));
    return iso ? { value: iso } : { value: null, warning: `존재하지 않는 날짜: ${text}` };
  }
  if (/^\d{6}(-?\d{1,7})?$/.test(text)) return residentFrontToIso(text, targetYear);

  return { value: null, warning: `날짜 형식을 알 수 없음: ${text}` };
}

// ─── 예외구분 / 계약형태 ─────────────────────────────────────────

const FLAG_CODES: SpecialFlag[] = ['NONE', 'PARENTAL_LEAVE', 'PART_TIME_PRO_RATA', 'BUSINESS_SUCCESSION', 'REHIRED_SAME_YEAR'];

/**
 * 예외구분 셀 또는 비고 문구 → specialFlag
 * 순서 중요: "육아기 근로시간 단축"이 육아휴직으로 잡히지 않도록 단축을 먼저 본다.
 */
export function inferSpecialFlag(raw: unknown): SpecialFlag {
  const text = String(raw ?? '').trim();
  if (!text) return 'NONE';
  const upper = text.toUpperCase();
  const code = FLAG_CODES.find((flag) => flag === upper);
  if (code) return code;

  const compact = text.replace(/\s+/g, '');
  if (/근로시간단축|단축근무|시간단축|단시간/.test(compact)) return 'PART_TIME_PRO_RATA';
  if (/육아휴직|출산휴가|휴직/.test(compact)) return 'PARENTAL_LEAVE';
  if (/고용승계|법인전환|합병|분할|사업양수|영업양수/.test(compact)) return 'BUSINESS_SUCCESSION';
  if (/재입사|재고용|재채용/.test(compact)) return 'REHIRED_SAME_YEAR';
  return 'NONE';
}

const CONTRACT_CODES: ContractType[] = ['regular', 'over_1y', 'under_1y', 'short_time_under_60h'];

/** 계약형태 한글/영문 → 코드. 알 수 없으면 null (호출한 쪽에서 경고) */
export function normalizeContractType(raw: unknown): ContractType | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  const code = CONTRACT_CODES.find((item) => item === lower);
  if (code) return code;

  const compact = lower.replace(/\s+/g, '');
  if (/60시간미만|단시간|초단시간|part/.test(compact)) return 'short_time_under_60h';
  if (/1년미만|단기|일용|임시|인턴|아르바이트|알바/.test(compact)) return 'under_1y';
  if (/1년이상|계약직|기간제|contract/.test(compact)) return 'over_1y';
  if (/정규|무기|상용|full|regular|permanent/.test(compact)) return 'regular';
  return null;
}

// ─── 헤더 행 / 시트 선택 ─────────────────────────────────────────

const HEADER_KEYWORDS = [
  '사번', '사원번호', '직원번호', 'empno', 'emp_no', 'employeeid',
  '성명', '이름', '성함', '직원명', 'name',
  '생년월일', '생일', '주민', 'birth',
  '입사', '채용', 'hire', 'join',
  '퇴사', '퇴직', 'resign', 'leave',
  '계약', '고용형태', '고용구분', '근로형태', 'employment', 'contract',
  '임원', 'executive', '병역', '군복무', 'military',
  '특이사항', '예외구분', '비고', '메모', 'note',
];

/** 한 행이 헤더처럼 보이는 정도 (열 이름 키워드가 들어 있는 칸 수) */
export function scoreHeaderRow(row: unknown[]): number {
  let score = 0;
  for (const cell of row) {
    const text = String(cell ?? '').replace(/\s+/g, '').toLowerCase();
    if (!text || text.length > 20) continue;
    if (HEADER_KEYWORDS.some((keyword) => text.includes(keyword))) score++;
  }
  return score;
}

/** 위에서 maxScan 행까지 보고 헤더 행 번호(0부터)를 찾는다. 없으면 0 */
export function findHeaderRowIndex(rows: unknown[][], maxScan = 10): number {
  let bestIndex = 0;
  let bestScore = 0;
  rows.slice(0, maxScan).forEach((row, index) => {
    const score = scoreHeaderRow(row ?? []);
    if (score >= 2 && score > bestScore) {
      bestIndex = index;
      bestScore = score;
    }
  });
  return bestIndex;
}

export interface SheetCandidate {
  name: string;
  rows: unknown[][];
}

export interface SheetPick {
  name: string;
  headerRowIndex: number;
  score: number;
  otherSheets: string[];
}

/** 여러 시트 중 헤더 점수가 가장 높은 시트를 고른다. 동점이면 앞쪽 시트 */
export function pickEmployeeSheet(sheets: SheetCandidate[]): SheetPick | null {
  if (sheets.length === 0) return null;
  let best: SheetPick | null = null;
  for (const sheet of sheets) {
    const headerRowIndex = findHeaderRowIndex(sheet.rows);
    const score = scoreHeaderRow(sheet.rows[headerRowIndex] ?? []);
    const dataRows = sheet.rows.length - headerRowIndex - 1;
    if (dataRows < 1 && sheets.length > 1) continue;
    if (!best || score > best.score) best = { name: sheet.name, headerRowIndex, score, otherSheets: [] };
  }
  const picked = best ?? { name: sheets[0].name, headerRowIndex: findHeaderRowIndex(sheets[0].rows), score: 0, otherSheets: [] };
  picked.otherSheets = sheets.map((sheet) => sheet.name).filter((name) => name !== picked.name);
  return picked;
}

/** 헤더 행 아래를 { 열이름: 값 } 객체 배열로 바꾼다 (빈 행 제외) */
export function rowsToRecords(rows: unknown[][], headerRowIndex: number): { headers: string[]; records: Record<string, unknown>[] } {
  const headerRow = rows[headerRowIndex] ?? [];
  const headers = headerRow.map((cell, index) => {
    const text = String(cell ?? '').trim();
    return text || `열${index + 1}`;
  });
  const records = rows
    .slice(headerRowIndex + 1)
    .filter((row) => (row ?? []).some((cell) => String(cell ?? '').trim() !== ''))
    .map((row) => Object.fromEntries(headers.map((header, index) => [header, row?.[index] ?? ''])));
  return { headers, records };
}
