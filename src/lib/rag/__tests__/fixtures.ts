import type { Corpus, CorpusDoc } from '../types';

const doc = (overrides: Partial<CorpusDoc> & Pick<CorpusDoc, 'docId' | 'flags' | 'title' | 'summary'>): CorpusDoc => ({
  source: 'TAX_TRIBUNAL',
  sourceId: overrides.docId,
  decisionDate: '2024-05-01',
  effectiveYear: 2024,
  repealedYear: null,
  statuteRefs: ['조세특례제한법 제29조의8'],
  url: null,
  ...overrides,
});

/** 테스트용 가상 지식베이스 (실제 문서 아님) */
export const fixtureCorpus: Corpus = {
  version: 1,
  builtAt: null,
  embeddingModel: null,
  embeddingDims: null,
  docs: [
    doc({
      docId: '조심2024서0001',
      flags: ['PARENTAL_LEAVE'],
      title: '육아휴직자의 상시근로자 수 포함 여부',
      summary: '육아휴직 중인 근로자도 근로계약이 유지되는 한 상시근로자 수에 포함하는 것이 타당함.',
    }),
    doc({
      docId: '조심2025서0002',
      flags: ['PARENTAL_LEAVE'],
      title: '복직자의 고용증대 판정',
      summary: '육아휴직 후 복직한 근로자는 복직일 이후 상시근로자로 보아 고용증대 여부를 판정함.',
      decisionDate: '2025-03-01',
      effectiveYear: 2025,
    }),
    doc({
      docId: '조심2019서0003',
      flags: ['PARENTAL_LEAVE'],
      title: '구법상 육아휴직자 상시근로자 산정',
      summary: '육아휴직 후 복직하지 않은 근로자를 상시근로자에서 제외한다는 구법 해석으로 현재는 적용되지 않음.',
      effectiveYear: 2019,
      repealedYear: 2023,
    }),
    doc({
      docId: '조심2024서0004',
      flags: ['PART_TIME_PRO_RATA'],
      title: '단시간근로자 0.75명 환산',
      summary: '주 소정근로시간 36시간 이상 단시간근로자는 0.75명으로 상시근로자 수에 합산함.',
    }),
    doc({
      docId: '조심2024서0005',
      flags: ['REHIRED_SAME_YEAR'],
      title: '임원 보수 손금 산입 범위',
      summary: '임원 상여금의 손금 산입 한도에 관한 해석으로 근로자 재입사와 관련된 쟁점은 다루지 않음.',
    }),
  ],
  chunks: [],
};

fixtureCorpus.chunks = fixtureCorpus.docs.map((item) => ({
  chunkId: `${item.docId}#요지-0`,
  docId: item.docId,
  section: '요지',
  text: item.summary,
}));
