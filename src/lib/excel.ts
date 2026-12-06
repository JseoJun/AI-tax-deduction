import * as XLSX from 'xlsx';
import type { ContractType, EmployeeRecord, SpecialFlag } from '@/schemas';
import {
  inferSpecialFlag,
  normalizeDateCell,
  pickEmployeeSheet,
  residentFrontToIso,
  type SheetCandidate,
} from './excelHelpers';

/**
 * 엑셀 파싱 유틸 (브라우저에서만 동작)
 *
 * 개인정보 보호를 위해 파일은 서버로 업로드하지 않고 브라우저 안에서만 읽습니다.
 * 서버로는 "열 이름(headers) 배열"만 /api/map-columns 로 보내 매핑을 요청합니다.
 *
 * - 시트가 여러 개면 직원 명부처럼 보이는 시트를 자동으로 고릅니다.
 * - 상단에 "OO회사 직원명부" 같은 제목 줄이 있어도 열 이름 행을 찾아 읽습니다.
 * - 주민번호 앞자리(900101)도 생년월일로 변환합니다. 뒷자리는 저장하지 않습니다.
 */

export interface ParsedSheet {
  fileName: string;
  sheetName: string;
  headers: string[];
  rows: Record<string, unknown>[];
  /** 열 이름으로 인식한 엑셀 행 번호 (1부터) */
  headerRowNumber?: number;
  /** 선택하지 않은 다른 시트 이름 */
  otherSheets?: string[];
  /** 시트·헤더 자동 인식 안내 */
  notices?: string[];
}

export interface BuildEmployeesResult {
  employees: EmployeeRecord[];
  warnings: string[];
}

export interface BuildEmployeesOptions {
  /** 주민번호 앞자리 세기 판별 기준 연도 (기본: 올해) */
  targetYear?: number;
  /** 열 이름 행 번호 (경고 메시지의 행 번호 계산용, 기본 1) */
  headerRowNumber?: number;
}

/** 표준 필드 키 (매핑 결과로 내려오는 값들) */
export const STANDARD_FIELDS = [
  'employeeId',
  'name',
  'birthDate',
  'hireDate',
  'resignDate',
  'contractType',
  'isExecutive',
  'militaryMonths',
  'specialFlag',
  'specialNote',
] as const;

export type StandardField = (typeof STANDARD_FIELDS)[number];

export const FIELD_LABELS: Record<StandardField | 'IGNORE', string> = {
  employeeId: '사번',
  name: '성명',
  birthDate: '생년월일',
  hireDate: '입사일',
  resignDate: '퇴사일',
  contractType: '계약형태',
  isExecutive: '임원여부',
  militaryMonths: '병역개월',
  specialFlag: '특이사항 구분',
  specialNote: '비고',
  IGNORE: '사용 안 함',
};

// ─────────────────────────────────────────────────────────────
// 1. 파일 → 시트 읽기
// ─────────────────────────────────────────────────────────────

export async function parseEmployeeExcel(file: File): Promise<ParsedSheet> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(new Uint8Array(buffer), {
    type: 'array',
    cellDates: true,
  });

  if (workbook.SheetNames.length === 0) {
    throw new Error('엑셀 파일에 시트가 없습니다.');
  }

  const candidates: SheetCandidate[] = workbook.SheetNames.map((name) => ({
    name,
    rows: XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], {
      header: 1,
      raw: true,
      blankrows: false,
      defval: '',
    }),
  }));

  const picked = pickEmployeeSheet(candidates);
  const sheet = candidates.find((candidate) => candidate.name === picked?.name) ?? candidates[0];
  const matrix = sheet.rows;
  const headerRowIndex = picked?.headerRowIndex ?? 0;

  if (matrix.length === 0) {
    throw new Error('엑셀 시트가 비어 있습니다.');
  }

  const headerRow = dedupeHeaders(
    (matrix[headerRowIndex] ?? []).map((cell, index) => normalizeHeaderName(cell, index)),
  );

  const rows: Record<string, unknown>[] = [];
  for (const raw of matrix.slice(headerRowIndex + 1)) {
    if (!Array.isArray(raw) || raw.every((cell) => cell === '' || cell == null)) continue;
    const row: Record<string, unknown> = {};
    headerRow.forEach((header, index) => {
      row[header] = raw[index] ?? '';
    });
    rows.push(row);
  }

  const otherSheets = picked?.otherSheets ?? [];
  const notices: string[] = [];
  if (otherSheets.length > 0) {
    notices.push(`'${sheet.name}' 시트를 직원 명부로 읽었습니다. (다른 시트: ${otherSheets.join(', ')})`);
  }
  if (headerRowIndex > 0) {
    notices.push(`위쪽 제목 줄을 건너뛰고 ${headerRowIndex + 1}번째 줄을 열 이름으로 인식했습니다.`);
  }

  return {
    fileName: file.name,
    sheetName: sheet.name,
    headers: headerRow,
    rows,
    headerRowNumber: headerRowIndex + 1,
    otherSheets,
    notices,
  };
}

function normalizeHeaderName(cell: unknown, index: number): string {
  const text = cell instanceof Date ? cell.toISOString().slice(0, 10) : String(cell ?? '').trim();
  return text === '' ? `열${index + 1}` : text;
}

function dedupeHeaders(headers: string[]): string[] {
  const seen = new Map<string, number>();
  return headers.map((header) => {
    const count = seen.get(header) ?? 0;
    seen.set(header, count + 1);
    return count === 0 ? header : `${header} (${count + 1})`;
  });
}

// ─────────────────────────────────────────────────────────────
// 2. 값 정규화
// ─────────────────────────────────────────────────────────────

/** 엑셀 셀 값을 'YYYY-MM-DD' 문자열로 변환합니다. */
export function toIsoDate(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatUtcDate(value);
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    // 엑셀 시리얼 날짜 (1900-01-01 기준)
    if (value > 20_000 && value < 80_000) {
      const ms = Math.round((value - 25_569) * 86_400_000);
      const date = new Date(ms);
      if (!Number.isNaN(date.getTime())) return formatUtcDate(date);
    }
    // 19880418 같은 8자리 표기
    if (value >= 10_000_101 && value <= 99_991_231) {
      return toIsoDate(String(Math.trunc(value)));
    }
    return null;
  }

  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '') return null;

  // 2024-01-08 / 2024.01.08 / 2024/01/08 / 2024년 1월 8일 / 1988.04.18.
  // 20240108 — 없는 날짜(2월 30일 등)는 null
  const strict = normalizeDateCell(text);
  if (strict.value) return strict.value;
  if (/^\d{4}[-./년]/.test(text) || /^\d{6,8}$/.test(text)) return null;

  // 그 외에는 Date 파싱 시도
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) return formatUtcDate(parsed);
  return null;
}

/**
 * 생년월일 열 전용 변환
 * - 열 이름에 '주민'이 있거나 값이 6자리(또는 6자리-뒷자리)면 주민번호 앞자리로 해석
 * - 그 외는 일반 날짜로 해석
 */
export function toBirthDate(
  value: unknown,
  header: string | undefined,
  targetYear: number,
): { value: string | null; warning?: string } {
  const text = String(value ?? '').trim();
  if (text === '') return { value: null };

  const residentHeader = /주민/.test(header ?? '');
  const looksResident = /^\d{6}(\s*-?\s*\d{1,7})?$/.test(text) && !/^(19|20)\d{6}$/.test(text);
  if (residentHeader || looksResident) {
    return residentFrontToIso(value, targetYear);
  }

  const iso = toIsoDate(value);
  return iso ? { value: iso } : { value: null };
}

function formatUtcDate(date: Date): string {
  return new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()),
  )
    .toISOString()
    .slice(0, 10);
}

const CONTRACT_TYPE_MAP: Array<[RegExp, ContractType]> = [
  [/단시간|파트|초단시간|60\s*시간\s*미만/, 'short_time_under_60h'],
  [/1년\s*미만|단기|기간제/, 'under_1y'],
  [/1년\s*이상|계약직|기간의\s*정함/, 'over_1y'],
  [/정규|무기|상용|regular/i, 'regular'],
];

const CONTRACT_CODES: ContractType[] = ['regular', 'over_1y', 'under_1y', 'short_time_under_60h'];

/** 계약형태 값을 코드로. 알 수 없으면 null */
export function matchContractType(value: unknown): ContractType | null {
  const text = String(value ?? '').trim();
  if (text === '') return null;
  const code = CONTRACT_CODES.find((item) => item === text.toLowerCase());
  if (code) return code;
  for (const [pattern, contractType] of CONTRACT_TYPE_MAP) {
    if (pattern.test(text)) return contractType;
  }
  return null;
}

export function toContractType(value: unknown): ContractType {
  return matchContractType(value) ?? 'regular';
}

/**
 * 특이사항 값을 예외구분 코드로.
 * "육아기 근로시간 단축"이 육아휴직으로 잡히지 않도록 단축 근무를 먼저 확인합니다.
 */
export function toSpecialFlag(value: unknown): SpecialFlag {
  return inferSpecialFlag(value);
}

export function toBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  const text = String(value ?? '').trim().toLowerCase();
  return ['y', 'yes', 'true', '1', '임원', '대표', '이사', '네', '예', 'o'].includes(text);
}

export function toNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const text = String(value ?? '').replace(/[^\d.-]/g, '');
  if (text === '') return fallback;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : fallback;
}

// ─────────────────────────────────────────────────────────────
// 3. 행 → EmployeeRecord
// ─────────────────────────────────────────────────────────────

/** 매핑(mapping: 엑셀열 → 표준필드)을 표준필드 → 엑셀열 로 뒤집습니다. */
export function invertMapping(mapping: Record<string, string>): Partial<Record<StandardField, string>> {
  const inverted: Partial<Record<StandardField, string>> = {};
  for (const [header, field] of Object.entries(mapping)) {
    if (field === 'IGNORE') continue;
    if (!STANDARD_FIELDS.includes(field as StandardField)) continue;
    inverted[field as StandardField] = header;
  }
  return inverted;
}

export function buildEmployeesFromRows(
  rows: Record<string, unknown>[],
  mapping: Record<string, string>,
  options: BuildEmployeesOptions = {},
): BuildEmployeesResult {
  const column = invertMapping(mapping);
  const employees: EmployeeRecord[] = [];
  const warnings: string[] = [];
  const targetYear = options.targetYear ?? new Date().getFullYear();
  const headerRowNumber = options.headerRowNumber ?? 1;

  rows.forEach((row, index) => {
    const rowLabel = `${index + headerRowNumber + 1}행`;
    const get = (field: StandardField): unknown => (column[field] ? row[column[field]!] : '');

    const rawName = String(get('name') ?? '').trim();
    const rawId = String(get('employeeId') ?? '').trim();
    const who = `${rowLabel}(${rawName || rawId})`;

    if (rawName === '' && rawId === '') {
      warnings.push(`${rowLabel}: 사번과 성명이 모두 비어 있어 건너뛰었습니다.`);
      return;
    }

    const birth = toBirthDate(get('birthDate'), column.birthDate, targetYear);
    const hireDate = toIsoDate(get('hireDate'));

    if (!hireDate) {
      warnings.push(`${who}: 입사일을 해석할 수 없어 건너뛰었습니다.`);
      return;
    }
    if (!birth.value) {
      warnings.push(`${who}: 생년월일을 해석할 수 없어 건너뛰었습니다.${birth.warning ? ` (${birth.warning})` : ''}`);
      return;
    }

    const rawResign = get('resignDate');
    const resignDate = toIsoDate(rawResign);
    if (!resignDate && String(rawResign ?? '').trim() !== '') {
      warnings.push(`${who}: 퇴사일 '${String(rawResign).trim()}'을 해석할 수 없어 재직 중으로 처리했습니다.`);
    }

    const rawContract = get('contractType');
    const contractType = matchContractType(rawContract);
    if (!contractType && String(rawContract ?? '').trim() !== '') {
      warnings.push(`${who}: 계약형태 '${String(rawContract).trim()}'을 알 수 없어 정규직으로 처리했습니다. 확인이 필요합니다.`);
    }

    const specialNoteValue = column.specialNote ? String(get('specialNote') ?? '').trim() : '';

    // 예외구분 열이 없거나 비어 있으면 비고 문구로 추론
    let specialFlag = toSpecialFlag(get('specialFlag'));
    if (specialFlag === 'NONE' && specialNoteValue) {
      specialFlag = inferSpecialFlag(specialNoteValue);
    }

    employees.push({
      employeeId: rawId || `ROW-${index + headerRowNumber + 1}`,
      name: rawName || rawId,
      birthDate: birth.value,
      hireDate,
      resignDate,
      contractType: contractType ?? 'regular',
      isExecutive: toBoolean(get('isExecutive')),
      militaryMonths: Math.max(0, Math.round(toNumber(get('militaryMonths')))),
      specialFlag,
      ...(specialNoteValue ? { specialNote: specialNoteValue } : {}),
    });
  });

  return { employees, warnings };
}
