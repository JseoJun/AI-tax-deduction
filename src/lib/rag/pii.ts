/**
 * 외부 AI API로 보내기 전 비고(specialNote) 텍스트의 개인정보를 가립니다. (명세 1.4, 7.2-2)
 * 기간·사유 같은 상황 정보는 남기고, 사람을 특정할 수 있는 값만 치환합니다.
 */
const MAX_NOTE_LENGTH = 300;

const RULES: [RegExp, string][] = [
  [/\d{6}\s*-\s*[1-8]\d{6}/g, '[주민번호]'],
  [/\d{6}\s*-\s*[1-8]\*{6}/g, '[주민번호]'],
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[이메일]'],
  [/01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/g, '[전화번호]'],
  [/\b(?:EMP|emp)[-_]?\d+\b/g, '[사번]'],
  [/사번\s*[:：]?\s*[\w-]+/g, '[사번]'],
  [/(성명|이름|직원명|성함)\s*[:：]?\s*[가-힣]{2,4}/g, '$1 [이름]'],
  // "홍길동 대리", "김철수씨" 처럼 호칭·직급이 붙은 이름
  [
    /[가-힣]{2,4}(?=\s?(?:씨|님|사원|주임|대리|과장|차장|부장|팀장|실장|이사|대표)(?![가-힣]))/g,
    '[이름]',
  ],
];

export function maskPii(text: string | undefined | null): string {
  if (!text) return '';
  let masked = text.slice(0, MAX_NOTE_LENGTH);
  for (const [pattern, replacement] of RULES) {
    masked = masked.replace(pattern, replacement);
  }
  return masked.trim();
}
