/**
 * 예규(사례) 원문 링크 처리 유틸.
 *
 * ⚠️ URL 은 **반드시 RAG API 가 내려준 실제 값**만 사용합니다. (프론트에서 만들지 않음)
 * ⚠️ http / https 만 허용하고, 그 외(javascript:, data: 등)는 모두 버립니다.
 * ⚠️ 현재 RAG API 응답에는 url 필드가 아직 없어서(스키마·toPrecedentItem 미반영)
 *    값이 오지 않으면 링크를 표시하지 않습니다.
 */

export interface PrecedentLike {
  url?: string | null;
}

/** 안전한 http(s) URL 이면 정규화된 문자열을, 아니면 null 을 돌려줍니다. */
export function toSafeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (trimmed === '') return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.hostname === '') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** 해당 사례에 표시 가능한 원문 링크가 있는지 */
export function hasOfficialUrl(precedent: PrecedentLike): boolean {
  return toSafeHttpUrl(precedent.url) !== null;
}

/** 링크가 하나라도 있는지 (없으면 "미연동" 안내를 띄울 때 사용) */
export function hasAnyOfficialUrl(precedents: PrecedentLike[]): boolean {
  return precedents.some(hasOfficialUrl);
}