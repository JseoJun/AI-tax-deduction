/** RAG 공용 텍스트 유틸리티 (순수 함수) */

/** HTML 태그·엔티티 제거 및 공백 정리 */
export function cleanText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const text = Array.isArray(raw) ? raw.map((item) => cleanText(item)).join('\n') : String(raw);
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t ]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** 비교용 정규화: 공백·문장부호 차이를 무시 */
export function normalizeForMatch(text: string): string {
  return text.replace(/[\s"'“”‘’「」『』.,·:;()\[\]{}<>-]/g, '').toLowerCase();
}

/** 한국어는 조사가 붙어 단어 단위 검색이 약하므로 문자 2-gram으로 토큰화합니다. */
export function bigramTokens(text: string): string[] {
  const tokens: string[] = [];
  for (const word of text.toLowerCase().split(/[^0-9a-z가-힣.]+/)) {
    if (word.length === 0) continue;
    if (word.length === 1) {
      tokens.push(word);
      continue;
    }
    for (let i = 0; i < word.length - 1; i++) tokens.push(word.slice(i, i + 2));
  }
  return tokens;
}

/** 'YYYYMMDD' | 'YYYY.MM.DD' | 'YYYY-MM-DD' → 'YYYY-MM-DD' */
export function toIsoDate(raw: unknown): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length < 8) return null;
  const iso = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  return /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(iso) ? iso : null;
}

/** 법령 조문 인용 추출 (예: 조세특례제한법 제29조의8 제1항) */
export function extractStatuteRefs(text: string): string[] {
  const pattern =
    /(조세특례제한법|조특법|법인세법|소득세법|국세기본법)(\s*시행령|\s*시행규칙)?\s*제\s*\d+\s*조(의\s*\d+)?(\s*제\s*\d+\s*항)?/g;
  const refs = new Set<string>();
  for (const match of text.matchAll(pattern)) {
    refs.add(match[0].replace(/\s+/g, ' ').replace(/조특법/, '조세특례제한법').trim());
  }
  return [...refs].slice(0, 5);
}

/**
 * 문단 분할: 문장 경계를 유지하며 maxChars 이하로 자르고, 앞 문단 끝 일부를 겹쳐 문맥을 보존합니다.
 */
export function chunkText(text: string, maxChars = 600, overlapChars = 100): string[] {
  const clean = text.trim();
  if (clean.length === 0) return [];
  if (clean.length <= maxChars) return [clean];

  const sentences = clean.split(/(?<=[.다음함됨임]\s)|(?<=\n)/).filter((s) => s.trim().length > 0);
  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (current.length + sentence.length > maxChars && current.length > 0) {
      chunks.push(current.trim());
      current = current.slice(-overlapChars);
    }
    if (sentence.length > maxChars) {
      for (let i = 0; i < sentence.length; i += maxChars - overlapChars) {
        chunks.push(sentence.slice(i, i + maxChars).trim());
      }
      current = '';
      continue;
    }
    current += sentence;
  }
  if (current.trim().length > overlapChars || chunks.length === 0) chunks.push(current.trim());
  return chunks;
}
