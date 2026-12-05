import { describe, expect, it } from 'vitest';
import { hasAnyOfficialUrl, hasOfficialUrl, toSafeHttpUrl } from './precedent-url';

describe('toSafeHttpUrl', () => {
  it('http / https URL 을 허용한다', () => {
    expect(toSafeHttpUrl('https://taxlaw.nts.go.kr/qt/USEQTA002P.do?ntstDcmId=1')).toBe(
      'https://taxlaw.nts.go.kr/qt/USEQTA002P.do?ntstDcmId=1',
    );
    expect(toSafeHttpUrl('http://www.law.go.kr/DRF/lawService.do?ID=2102123')).toContain(
      'law.go.kr',
    );
  });

  it('앞뒤 공백을 정리한다', () => {
    expect(toSafeHttpUrl('  https://example.com/a  ')).toBe('https://example.com/a');
  });

  it('문자열이 아니거나 비어 있으면 null', () => {
    expect(toSafeHttpUrl(undefined)).toBeNull();
    expect(toSafeHttpUrl(null)).toBeNull();
    expect(toSafeHttpUrl('')).toBeNull();
    expect(toSafeHttpUrl('   ')).toBeNull();
    expect(toSafeHttpUrl(123)).toBeNull();
    expect(toSafeHttpUrl({ url: 'https://x.y' })).toBeNull();
  });

  it('http(s) 가 아닌 스킴은 모두 거부한다', () => {
    expect(toSafeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(toSafeHttpUrl('data:text/html,<h1>x</h1>')).toBeNull();
    expect(toSafeHttpUrl('file:///etc/passwd')).toBeNull();
    expect(toSafeHttpUrl('ftp://example.com/a')).toBeNull();
    expect(toSafeHttpUrl('//example.com/a')).toBeNull();
  });

  it('URL 로 해석되지 않는 문자열은 거부한다', () => {
    expect(toSafeHttpUrl('그냥 텍스트')).toBeNull();
    expect(toSafeHttpUrl('www.law.go.kr')).toBeNull();
    expect(toSafeHttpUrl('https://')).toBeNull();
  });
});

describe('hasOfficialUrl / hasAnyOfficialUrl', () => {
  it('유효한 url 이면 true', () => {
    expect(hasOfficialUrl({ url: 'https://a.example.com/x' })).toBe(true);
  });

  it('url 이 없거나 null 이면 false', () => {
    expect(hasOfficialUrl({})).toBe(false);
    expect(hasOfficialUrl({ url: null })).toBe(false);
    expect(hasOfficialUrl({ url: '' })).toBe(false);
    expect(hasOfficialUrl({ url: 'javascript:void(0)' })).toBe(false);
  });

  it('목록 중 하나라도 유효하면 true', () => {
    expect(hasAnyOfficialUrl([{ url: null }, { url: 'https://a.example.com' }])).toBe(true);
    expect(hasAnyOfficialUrl([{ url: null }, {}])).toBe(false);
    expect(hasAnyOfficialUrl([])).toBe(false);
  });
});