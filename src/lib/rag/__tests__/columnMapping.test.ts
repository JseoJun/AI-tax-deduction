import { describe, expect, it } from 'vitest';
import { ColumnMappingResponseSchema } from '@/schemas';
import {
  buildMappingUserPrompt,
  keywordMapping,
  LOW_CONFIDENCE,
  mapColumns,
  normalizeHeaders,
  resolveAiMapping,
  type MappingLlmCall,
} from '../columnMapping';

const SPEC_HEADERS = ['사원번호', '성함', '주민번호앞자리', '채용일자', '퇴직일', '고용구분', '임원여부', '군복무개월'];
const signal = () => AbortSignal.timeout(1000);

describe('열 매핑', () => {
  it('키워드 매핑: 명세 예시 헤더와 비고 열', () => {
    const result = keywordMapping([...SPEC_HEADERS, '비고', '부서코드']);
    expect(result.mapping).toEqual({
      사원번호: 'employeeId',
      성함: 'name',
      주민번호앞자리: 'birthDate',
      채용일자: 'hireDate',
      퇴직일: 'resignDate',
      고용구분: 'contractType',
      임원여부: 'isExecutive',
      군복무개월: 'militaryMonths',
      비고: 'specialNote',
      부서코드: 'IGNORE',
    });
    expect(result.confidence['부서코드']).toBe(0);
    expect(ColumnMappingResponseSchema.safeParse(result).success).toBe(true);
  });

  it('키워드 매핑: 영문 헤더 (AI 한도 초과 시 대체 경로)', () => {
    const result = keywordMapping(['emp_no', 'full_name', 'date_of_birth', 'join_date', 'leave_date', 'employment_type', 'is_executive', 'military_months', 'note']);
    expect(Object.values(result.mapping)).toEqual([
      'employeeId', 'name', 'birthDate', 'hireDate', 'resignDate', 'contractType', 'isExecutive', 'militaryMonths', 'specialNote',
    ]);
  });

  it('헤더 정규화: 공백·빈 값·중복 제거', () => {
    expect(normalizeHeaders([' 성명 ', '', '성명', '입사일'])).toEqual(['성명', '입사일']);
  });

  it('LLM에는 번호와 마스킹된 헤더만 보낸다', () => {
    const prompt = JSON.parse(buildMappingUserPrompt(['성명', '010-1234-5678']));
    expect(prompt.headers[0]).toEqual({ index: 0, header: '성명' });
    expect(prompt.headers[1].header).not.toContain('1234');
  });

  it('AI 응답 보정: 누락 헤더 채움, IGNORE 신뢰도 제한, 중복 표준 키 정리, 범위 밖 번호 무시', () => {
    const headers = ['사번', '성명', '이름(영문)', '부서코드', '입사일'];
    const result = resolveAiMapping(headers, {
      columns: [
        { index: 0, key: 'employeeId', confidence: 0.99 },
        { index: 1, key: 'name', confidence: 0.98 },
        { index: 2, key: 'name', confidence: 0.7 },
        { index: 3, key: 'IGNORE', confidence: 0.95 },
        { index: 9, key: 'hireDate', confidence: 0.9 },
      ],
    })!;
    expect(result.source).toBe('AI');
    expect(result.mapping).toEqual({
      사번: 'employeeId',
      성명: 'name',
      '이름(영문)': 'IGNORE',
      부서코드: 'IGNORE',
      입사일: 'hireDate', // AI가 빠뜨려 키워드로 채움
    });
    expect(result.confidence['부서코드']).toBeLessThan(LOW_CONFIDENCE);
    expect(result.confidence['입사일']).toBeLessThan(LOW_CONFIDENCE);
    expect(ColumnMappingResponseSchema.safeParse(result).success).toBe(true);
  });

  it('형식이 깨진 AI 응답은 null', () => {
    expect(resolveAiMapping(['사번'], { mapping: { 사번: 'employeeId' } })).toBeNull();
    expect(resolveAiMapping(['사번'], { columns: [{ index: 0, key: 'salary', confidence: 1 }] })).toBeNull();
  });

  it('LLM 실패·타임아웃이면 키워드 매핑으로 전환', async () => {
    const failing: MappingLlmCall = async () => {
      throw new Error('timeout');
    };
    const result = await mapColumns(SPEC_HEADERS, { llm: failing, signal: signal() });
    expect(result.source).toBe('KEYWORD_FALLBACK');
    expect(result.mapping['채용일자']).toBe('hireDate');
  });

  it('LLM 성공이면 source=AI', async () => {
    const llm: MappingLlmCall = async () => ({
      columns: SPEC_HEADERS.map((_, index) => ({ index, key: 'IGNORE', confidence: 0.3 })),
    });
    const result = await mapColumns(SPEC_HEADERS, { llm, signal: signal() });
    expect(result.source).toBe('AI');
  });
});
