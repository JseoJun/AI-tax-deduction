import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentEmbeddingId, getAiProvider, toGeminiSchema } from '../ai';
import { COLUMN_MAPPING_JSON_SCHEMA } from '../columnMapping';
import { SUMMARY_JSON_SCHEMA } from '../extract';

// 테스트에서 중첩 스키마를 따라가기 위한 느슨한 타입
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Schema = Record<string, any>;

afterEach(() => vi.unstubAllEnvs());

function stubKeys(env: Record<string, string>) {
  for (const name of ['GEMINI_API_KEY', 'OPENAI_API_KEY', 'AI_PROVIDER', 'GEMINI_EMBEDDING_MODEL']) {
    vi.stubEnv(name, env[name] ?? '');
  }
}

describe('AI 공급자 선택', () => {
  it('Gemini 키가 있으면 Gemini 우선, 예시값(your_...)은 키 없음', () => {
    stubKeys({ GEMINI_API_KEY: 'AIza-test', OPENAI_API_KEY: 'sk-test' });
    expect(getAiProvider()).toBe('gemini');
    stubKeys({ GEMINI_API_KEY: 'your_gemini_api_key_here', OPENAI_API_KEY: 'sk-test' });
    expect(getAiProvider()).toBe('openai');
    stubKeys({ GEMINI_API_KEY: 'your_gemini_api_key_here', OPENAI_API_KEY: 'your_openai_api_key_here' });
    expect(getAiProvider()).toBeNull();
  });

  it('AI_PROVIDER 로 지정 가능 (키가 있을 때만)', () => {
    stubKeys({ GEMINI_API_KEY: 'AIza-test', OPENAI_API_KEY: 'sk-test', AI_PROVIDER: 'openai' });
    expect(getAiProvider()).toBe('openai');
    stubKeys({ GEMINI_API_KEY: 'AIza-test', AI_PROVIDER: 'openai' });
    expect(getAiProvider()).toBe('gemini');
  });

  it('임베딩 모델 식별자에 공급자가 포함되어, 다른 모델로 만든 지식베이스와 섞이지 않는다', () => {
    stubKeys({ GEMINI_API_KEY: 'AIza-test' });
    expect(currentEmbeddingId()).toBe('gemini:gemini-embedding-2');
    stubKeys({ GEMINI_API_KEY: 'AIza-test', GEMINI_EMBEDDING_MODEL: 'gemini-embedding-001' });
    expect(currentEmbeddingId()).toBe('gemini:gemini-embedding-001');
  });
});

describe('Gemini 응답 스키마 변환', () => {
  it('additionalProperties 를 빼고 type 을 대문자로, 속성 순서를 지정한다', () => {
    const converted = toGeminiSchema(COLUMN_MAPPING_JSON_SCHEMA.schema) as Schema;
    expect(JSON.stringify(converted)).not.toContain('additionalProperties');
    expect(converted.type).toBe('OBJECT');
    const item = converted.properties.columns.items;
    expect(item.propertyOrdering).toEqual(['index', 'key', 'confidence']);
    expect(item.properties.index.type).toBe('INTEGER');
    expect(item.properties.key.enum).toContain('specialNote');
    expect(item.required).toEqual(['index', 'key', 'confidence']);
  });

  it('요약 스키마의 설명(description)은 유지한다', () => {
    const converted = toGeminiSchema(SUMMARY_JSON_SCHEMA.schema) as Schema;
    expect(converted.properties.precedents.items.properties.docId.description).toContain('docId');
  });
});
