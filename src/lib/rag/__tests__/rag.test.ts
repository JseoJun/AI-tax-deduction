import { describe, expect, it } from 'vitest';
import { seedCorpus } from '../corpusStore';
import { buildCitation, isGroundedSummary, safeSourceUrl, summarizePrecedents, type LlmCall } from '../extract';
import { tagFlags } from '../flagTaxonomy';
import { calibrateCosine, keyTermScore, MIN_RELEVANCE, noteSimilarity, searchPrecedents } from '../hybridSearch';
import { buildCorpus, collectFromLawGoKr } from '../ingest';
import { maskPii } from '../pii';
import {
  findDetailObject,
  findListItems,
  LawGoKrAuthError,
  LawGoKrClient,
  normalizeDocument,
  publicUrl,
  SOURCE_CONFIGS,
  type FetchLike,
} from '../sources/lawGoKr';
import { chunkText, extractStatuteRefs, toIsoDate } from '../text';
import { fixtureCorpus } from './fixtures';

const TT = SOURCE_CONFIGS.TAX_TRIBUNAL;

describe('개인정보 마스킹', () => {
  it('주민번호·전화·이메일·사번·이름을 가리고 상황 정보는 남긴다', () => {
    const masked = maskPii(
      '홍길동 대리 900101-1234567, 010-1234-5678, a@b.com, EMP-027 / 2025.07~2026.06 육아휴직 후 복직',
    );
    expect(masked).not.toMatch(/홍길동|900101|1234567|5678|a@b\.com|EMP-027/);
    expect(masked).toContain('2025.07~2026.06 육아휴직 후 복직');
  });

  it('"성명: 김철수" 형태도 가린다', () => {
    expect(maskPii('성명: 김철수 재입사')).toBe('성명 [이름] 재입사');
  });
});

describe('텍스트 유틸', () => {
  it('날짜를 ISO로 바꾼다', () => {
    expect(toIsoDate('20240912')).toBe('2024-09-12');
    expect(toIsoDate('2024.09.12')).toBe('2024-09-12');
    expect(toIsoDate('2024')).toBeNull();
  });

  it('조문 인용을 추출하고 조특법을 정식 명칭으로 바꾼다', () => {
    expect(extractStatuteRefs('조특법 제29조의8 제1항 및 조세특례제한법 시행령 제26조의8')).toEqual([
      '조세특례제한법 제29조의8 제1항',
      '조세특례제한법 시행령 제26조의8',
    ]);
  });

  it('긴 본문을 600자 이하 문단으로 나눈다', () => {
    const chunks = chunkText('가나다라마바사 상시근로자에 해당함. '.repeat(80));
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= 600)).toBe(true);
  });
});

describe('law.go.kr 응답 파싱', () => {
  const listResponse = {
    Decc: {
      totalCnt: '2',
      decc: [
        {
          '특별행정심판재결례 일련번호': '1018160',
          사건명: '통합고용세액공제 상시근로자 수 산정 시 육아휴직자 포함 여부',
          청구번호: '조심 2024서 1234',
          의결일자: '20240912',
          행정심판재결례상세링크: '/DRF/lawService.do?target=ttSpecialDecc&ID=1018160',
        },
        { 사건명: '일련번호 없는 항목' },
      ],
    },
  };

  it('목록 배열을 찾아낸다 (키의 공백 차이 무시)', () => {
    const items = findListItems(listResponse, TT);
    expect(items).toHaveLength(2);
  });

  it('결과가 1건일 때 객체로 와도 찾는다', () => {
    const single = { Decc: { decc: listResponse.Decc.decc[0] } };
    expect(findListItems(single, TT)).toHaveLength(1);
  });

  it('목록 + 본문을 정규화한다', () => {
    const [item] = findListItems(listResponse, TT);
    const detail = findDetailObject(
      {
        SpecialDeccService: {
          사건번호: '조심 2024서 1234',
          재결요지: '육아휴직 중인 근로자도<br/>상시근로자 수에 포함하는 것이 타당함.',
          이유: '조세특례제한법 제29조의8 제1항에 따라 ...',
          관련법령: '조세특례제한법 시행령 제26조의8',
        },
      },
      TT,
    );
    const raw = normalizeDocument(item, detail, TT)!;
    expect(raw.sourceId).toBe('1018160');
    expect(raw.docNo).toBe('조심 2024서 1234');
    expect(raw.decisionDate).toBe('2024-09-12');
    expect(raw.summary).toBe('육아휴직 중인 근로자도\n상시근로자 수에 포함하는 것이 타당함.');
    expect(raw.statuteRefs).toContain('조세특례제한법 시행령 제26조의8');
    expect(raw.url).toBe('https://www.law.go.kr/LSW/specialDeccInfoP.do?specialDeccSeq=1018160&trbClsCd=360101');
  });

  it('본문 응답의 빈 값이 목록의 청구번호를 덮어쓰지 않는다 (실제 조세심판원 응답 형태)', () => {
    const raw = normalizeDocument(
      { 특별행정심판재결례일련번호: '2102123', 청구번호: '조심 2026소1019', 사건명: '육아휴직 복직자', 의결일자: '2026.09.08' },
      { 특별행정심판재결례일련번호: '2102123', 사건번호: '', 청구번호: '', 사건명: '육아휴직 복직자', 재결요지: '요지' },
      TT,
    )!;
    expect(raw.docNo).toBe('조심 2026소1019');
  });

  it('상세링크의 인증값(OC)은 저장하지 않는다', () => {
    const raw = normalizeDocument(
      {
        특별행정심판재결례일련번호: '2102123',
        사건명: '육아휴직 복직자',
        행정심판재결례상세링크: '/DRF/lawService.do?OC=secret&target=ttSpecialDecc&ID=2102123&type=HTML&mobileYn=',
      },
      null,
      TT,
    )!;
    // 인증값(OC)이 필요한 DRF 링크 대신 누구나 열 수 있는 공개 페이지 주소를 저장
    expect(raw.url).toBe('https://www.law.go.kr/LSW/specialDeccInfoP.do?specialDeccSeq=2102123&trbClsCd=360101');
    expect(raw.url).not.toContain('OC=');
  });

  it('국세청 해석은 목록만으로 문서를 만들고 원문 링크를 쓴다', () => {
    const raw = normalizeDocument(
      {
        id: '1',
        안건명: '4대보험을 납입유예한 육아휴직 복직자가 상시근로자에 포함되는지 여부',
        법령해석상세링크: 'https://taxlaw.nts.go.kr/qt/USEQTA002P.do?ntstDcmId=200000000000014881',
        안건번호: '서면-2025-소득-0680[소득세과-1721]',
        법령해석일련번호: '2210473',
        해석일자: '2025.08.27',
      },
      null,
      SOURCE_CONFIGS.NTS_INTERPRETATION,
    )!;
    expect(raw.sourceId).toBe('2210473');
    expect(raw.docNo).toBe('서면-2025-소득-0680[소득세과-1721]');
    expect(raw.url).toContain('taxlaw.nts.go.kr');
    expect(raw.summary).toBe(`질의 쟁점: ${raw.title} (회신 본문은 원문 확인 필요)`);
  });

  it('인증 실패 응답이면 재시도 없이 즉시 중단한다', async () => {
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls++;
      return { ok: true, status: 200, text: async () => JSON.stringify({ result: '사용자 정보 검증에 실패하였습니다.' }) };
    };
    const client = new LawGoKrClient({ oc: 'x', fetchImpl, delayMs: 0 });
    await expect(client.search(TT, '육아휴직')).rejects.toBeInstanceOf(LawGoKrAuthError);
    expect(calls).toBe(1);
  });

  it('미신청 API 안내 페이지(HTML)는 빈 결과가 아니라 권한 오류로 즉시 중단한다', async () => {
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls++;
      return {
        ok: true,
        status: 200,
        text: async () => '<!DOCTYPE html><html><body>국가법령정보 공동활용 미신청된 목록/본문에 대한 접근입니다.</body></html>',
      };
    };
    const client = new LawGoKrClient({ oc: 'x', fetchImpl, delayMs: 0 });
    await expect(client.search(TT, '육아휴직')).rejects.toThrow(/ttSpecialDecc API가 신청되어 있지 않습니다/);
    await expect(collectFromLawGoKr(client, { sources: ['TAX_TRIBUNAL'] })).rejects.toBeInstanceOf(LawGoKrAuthError);
    expect(calls).toBe(2);
  });

  it('판결문 본문 속 단어로는 예외 유형을 판정하지 않는다 (민사·형사 판례 오분류 방지)', () => {
    const raw = {
      source: 'COURT' as const,
      sourceId: '1',
      docNo: '2011가합1',
      title: '약정금',
      decisionDate: '2013-12-13',
      summary: '【원 고】 … 회사로부터 분할되면서 보증채무를 승계하였고 상시근로자 30명을 사용하여',
      summaryIsExcerpt: true,
      sections: [{ section: '판례내용', text: '회사로부터 분할되면서 보증채무를 승계하였고 상시근로자 30명을 사용하여' }],
      statuteRefs: [],
      url: null,
    };
    expect(buildCorpus([raw]).docs).toHaveLength(0);
  });

  it('수집 → 지식베이스 구축 전체 흐름 (가짜 API)', async () => {
    const fetchImpl: FetchLike = async (url) => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify(
          url.includes('lawSearch')
            ? listResponse
            : { 사건번호: '조심 2024서 1234', 재결요지: '육아휴직자는 상시근로자 수에 포함하는 것이 타당함.' },
        ),
    });
    const client = new LawGoKrClient({ oc: 'x', fetchImpl, delayMs: 0 });
    const raws = await collectFromLawGoKr(client, { sources: ['TAX_TRIBUNAL'] });
    const corpus = buildCorpus(raws);
    expect(corpus.docs.map((doc) => doc.docId)).toEqual(['조심2024서1234']); // 질의어 중복 제거
    expect(corpus.docs[0].flags).toEqual(['PARENTAL_LEAVE']);
    expect(corpus.chunks.length).toBeGreaterThan(0);
  });
});

describe('예규 원문 링크 (url)', () => {
  it('출처별로 로그인 없이 열리는 공개 주소를 만든다', () => {
    expect(publicUrl('COURT', '618289', '/DRF/lawService.do?OC=x&target=prec&ID=618289')).toBe(
      'https://www.law.go.kr/LSW/precInfoP.do?precSeq=618289',
    );
    expect(
      publicUrl('NTS_INTERPRETATION', '2210473', 'https://taxlaw.nts.go.kr/qt/USEQTA002P.do?ntstDcmId=200000000000014881'),
    ).toBe('https://taxlaw.nts.go.kr/qt/USEQTA002P.do?ntstDcmId=200000000000014881');
    // 인증이 필요한 DRF 주소만 있으면 링크를 주지 않음
    expect(publicUrl('NTS_INTERPRETATION', '1', '/DRF/lawService.do?target=ntsCgmExpc&ID=1')).toBeNull();
  });

  it('응답 항목에는 https 공개 주소만 담고, 그 외는 null', () => {
    expect(safeSourceUrl('https://taxlaw.nts.go.kr/qt/USEQTA002P.do?ntstDcmId=1')).toBe(
      'https://taxlaw.nts.go.kr/qt/USEQTA002P.do?ntstDcmId=1',
    );
    expect(safeSourceUrl('https://www.law.go.kr/DRF/lawService.do?target=prec&ID=1')).toBeNull();
    expect(safeSourceUrl('javascript:alert(1)')).toBeNull();
    expect(safeSourceUrl('http://example.com')).toBeNull();
    expect(safeSourceUrl(null)).toBeNull();
  });

  it('검색 결과 항목에 url 이 포함된다 (요약 실패·LLM 미사용 경로 포함)', async () => {
    const [first] = searchPrecedents(
      { ...fixtureCorpus, docs: fixtureCorpus.docs.map((doc) => ({ ...doc, url: `https://taxlaw.nts.go.kr/x?id=${doc.docId}` })) },
      { specialFlag: 'PARENTAL_LEAVE', maskedNote: '', targetYear: 2026 },
    );
    const { precedents } = await summarizePrecedents([first], '육아휴직', { llm: null });
    expect(precedents[0].url).toBe(`https://taxlaw.nts.go.kr/x?id=${encodeURIComponent(first.doc.docId)}`);
  });
});

describe('제목만 있는 문서의 요약', () => {
  it('본문이 없는 문서는 LLM에 보내지 않고 "질의 쟁점" 요지를 그대로 쓴다', async () => {
    const titleOnly = {
      doc: {
        ...fixtureCorpus.docs[0],
        docId: '서면-2025-소득-0680',
        source: 'NTS_INTERPRETATION' as const,
        summary: '질의 쟁점: 육아휴직 복직자가 상시근로자에 포함되는지 여부 (회신 본문은 원문 확인 필요)',
      },
      chunks: [{ chunkId: 'x#제목-0', docId: '서면-2025-소득-0680', section: '제목', text: '육아휴직 복직자' }],
      relevanceScore: 0.9,
    };
    let called = false;
    const llm: LlmCall = async () => {
      called = true;
      return { precedents: [] };
    };
    const { precedents, llmUsed } = await summarizePrecedents([titleOnly], '육아휴직', { llm });
    expect(called).toBe(false);
    expect(llmUsed).toBe(false);
    expect(precedents[0].summary).toContain('회신 본문은 원문 확인 필요');
  });
});

describe('관련도 점수', () => {
  it('임베딩 모델별로 코사인 보정 구간이 다르다', () => {
    // Gemini 무관 문단(≈0.70)은 0점, OpenAI 기준으로는 만점이 되어버리는 값
    expect(calibrateCosine(0.7, 'gemini:gemini-embedding-2')).toBe(0);
    expect(calibrateCosine(0.88, 'gemini:gemini-embedding-2')).toBe(1);
    expect(calibrateCosine(0.7, 'openai:text-embedding-3-small')).toBe(1);
  });

  it('짧은 예규 제목도 핵심어 2개면 만점, 1개면 기준 미달', () => {
    const terms = ['단시간근로자', '상시근로자', '소정근로시간', '근로시간 단축', '0.5명', '0.75명'];
    expect(keyTermScore('육아기 근로시간 단축근무자가 상시근로자 수 계산시 단시간근로자에 해당하는지', terms)).toBe(1);
    expect(keyTermScore('단시간근로자의 퇴직소득', terms)).toBe(0.5);
  });

  it('비고는 조사가 붙어도 문자 2-gram으로 매칭된다', () => {
    expect(noteSimilarity('개인사업자의 법인전환 시 상시근로자 수', ['법인전환하며'])).toBeGreaterThanOrEqual(0.6);
    expect(noteSimilarity('합병법인의 상시근로자 수', ['법인전환하며'])).toBeLessThan(0.4);
  });
});

describe('예외 유형 태깅', () => {
  it('고용 세액공제 문맥의 문서만 태깅한다', () => {
    expect(tagFlags('육아휴직 근로자의 상시근로자 수 산정')).toEqual(['PARENTAL_LEAVE']);
    expect(tagFlags('육아휴직 급여의 소득세 비과세 여부')).toEqual([]);
    expect(tagFlags('포괄양수도로 승계한 근로자와 단시간근로자의 상시근로자 수')).toEqual([
      'PART_TIME_PRO_RATA',
      'BUSINESS_SUCCESSION',
    ]);
  });

  it('예외 유형은 제목·요지 기준으로 판정하고, 판단 이유 속 단어로는 태깅하지 않는다', () => {
    const focus = '고용증대세액공제 적용 시 근로자를 합병법인에게 승계시킨 경우 근로자 수 조정 범위';
    const reasoning = '청구법인은 재고용 인원을 포함하여야 한다고 주장하나, 상시근로자 수는 …';
    expect(tagFlags(focus, reasoning)).toEqual(['BUSINESS_SUCCESSION']);
    // 고용 세액공제 문맥은 본문 전체에서 찾는다
    expect(tagFlags('육아휴직 복직자 관련 질의', '조세특례제한법 제29조의8 통합고용세액공제')).toEqual([
      'PARENTAL_LEAVE',
    ]);
  });

  it('overrides 로 제외한 문서는 지식베이스에서 빠진다', () => {
    const raw = {
      source: 'TAX_TRIBUNAL' as const,
      sourceId: '1',
      docNo: '조심2024서9',
      title: '육아휴직 상시근로자',
      decisionDate: '2024-01-01',
      summary: '육아휴직 상시근로자',
      sections: [{ section: '요지', text: '육아휴직 상시근로자' }],
      statuteRefs: [],
      url: null,
    };
    expect(buildCorpus([raw]).docs).toHaveLength(1);
    expect(buildCorpus([raw], { 조심2024서9: { exclude: true } }).docs).toHaveLength(0);
  });
});

describe('하이브리드 검색', () => {
  const search = (specialFlag: 'PARENTAL_LEAVE' | 'PART_TIME_PRO_RATA' | 'REHIRED_SAME_YEAR', targetYear = 2026) =>
    searchPrecedents(fixtureCorpus, { specialFlag, maskedNote: '', targetYear });

  it('같은 예외 유형 문서만 반환한다', () => {
    const results = search('PARENTAL_LEAVE');
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((result) => result.doc.flags.includes('PARENTAL_LEAVE'))).toBe(true);
  });

  it('폐지된 구법 해석과 미래 문서는 제외한다', () => {
    expect(search('PARENTAL_LEAVE').map((r) => r.doc.docId)).not.toContain('조심2019서0003');
    expect(search('PARENTAL_LEAVE', 2022).map((r) => r.doc.docId)).toContain('조심2019서0003');
    expect(search('PARENTAL_LEAVE', 2024).map((r) => r.doc.docId)).not.toContain('조심2025서0002');
  });

  it('관련도가 0.6 미만이면 억지로 반환하지 않는다', () => {
    // REHIRED 태그가 있지만 내용은 무관한 문서
    expect(search('REHIRED_SAME_YEAR')).toEqual([]);
  });

  it('반환 점수는 모두 0.6 이상 1 이하의 절대 점수다', () => {
    for (const result of search('PART_TIME_PRO_RATA')) {
      expect(result.relevanceScore).toBeGreaterThanOrEqual(MIN_RELEVANCE);
      expect(result.relevanceScore).toBeLessThanOrEqual(1);
    }
  });

  it('임베딩이 있으면 코사인 유사도가 점수에 반영된다', () => {
    const withEmbedding = {
      ...fixtureCorpus,
      chunks: fixtureCorpus.chunks.map((chunk, index) => ({ ...chunk, embedding: index === 0 ? [1, 0] : [0, 1] })),
    };
    const results = searchPrecedents(withEmbedding, {
      specialFlag: 'PARENTAL_LEAVE',
      maskedNote: '',
      targetYear: 2026,
      queryEmbedding: [1, 0],
    });
    expect(results[0].doc.docId).toBe('조심2024서0001');
  });

  it('지식베이스가 비어 있으면 샘플 시드로 동작하고 출처를 밝힌다', () => {
    const results = searchPrecedents(seedCorpus(), {
      specialFlag: 'PARENTAL_LEAVE',
      maskedNote: '',
      targetYear: 2026,
    });
    expect(results).toHaveLength(1);
    expect(buildCitation(results[0])).toContain('검증 전 샘플 데이터');
  });
});

describe('근거 대조 요약', () => {
  const results = searchPrecedents(fixtureCorpus, {
    specialFlag: 'PARENTAL_LEAVE',
    maskedNote: '',
    targetYear: 2026,
  });
  const first = results[0];

  it('원문에 있는 근거 문장과 함께 온 요약만 채택한다', async () => {
    const llm: LlmCall = async () => ({
      precedents: [
        {
          docId: first.doc.docId,
          summary: '근로관계가 유지되는 육아휴직자는 상시근로자 수에 포함하는 것이 타당함(예규 요약).',
          evidenceQuote: first.doc.summary.slice(0, 30),
        },
      ],
    });
    const { precedents, llmUsed } = await summarizePrecedents(results, '육아휴직', { llm });
    expect(llmUsed).toBe(true);
    expect(precedents[0].summary).toContain('(예규 요약)');
    expect(precedents[0].title).toBe(first.doc.title); // 제목은 항상 원본
  });

  it('창작된 docId, 원문에 없는 인용, 단정 표현은 버리고 원문 요지를 쓴다', async () => {
    const llm: LlmCall = async () => ({
      precedents: [
        { docId: '서면-2099-가짜-0001', summary: '가짜 문서 요약입니다. 아주 그럴듯함.', evidenceQuote: '없는 문장입니다만 길게' },
        { docId: first.doc.docId, summary: '이 직원은 공제 대상입니다. 반드시 포함하세요.', evidenceQuote: first.doc.summary },
      ],
    });
    const { precedents, llmUsed } = await summarizePrecedents(results, '육아휴직', { llm });
    expect(llmUsed).toBe(false);
    expect(precedents.map((p) => p.docId)).not.toContain('서면-2099-가짜-0001');
    expect(precedents[0].summary).toBe(first.doc.summary);
  });

  it('LLM 오류·타임아웃이면 원문 요지로 응답한다', async () => {
    const llm: LlmCall = async () => {
      throw new Error('timeout');
    };
    const { precedents } = await summarizePrecedents(results, '육아휴직', { llm });
    expect(precedents.map((p) => p.summary)).toEqual(results.map((r) => r.doc.summary));
  });

  it('근거 문장이 원문에 없으면 거부한다', () => {
    expect(
      isGroundedSummary(first, { summary: '상시근로자 수에 포함하는 것이 타당함.', evidenceQuote: '원문에 없는 임의의 문장입니다' }),
    ).toBe(false);
  });
});
