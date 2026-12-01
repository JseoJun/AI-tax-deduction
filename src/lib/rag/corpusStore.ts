import precedentsSeed from '@/data/precedentsSeed.json';
import builtCorpus from './corpus/precedentsCorpus.json';
import type { Corpus, CorpusDoc, ExceptionFlag } from './types';

interface SeedPrecedent {
  docId: string;
  specialFlag: string;
  effectiveYear: number;
  title: string;
  summary: string;
  citation: string;
}

/**
 * 수집한 지식베이스가 비어 있으면(아직 scripts/rag-ingest.ts 를 실행하지 않은 경우)
 * 검증 전 샘플 시드를 대신 사용합니다. 시드 문서는 source='SEED'로 표시되어 화면 인용에 드러납니다.
 */
export function seedCorpus(): Corpus {
  const docs: CorpusDoc[] = (precedentsSeed as SeedPrecedent[]).map((seed) => ({
    docId: seed.docId,
    source: 'SEED',
    sourceId: seed.docId,
    title: seed.title,
    decisionDate: null,
    effectiveYear: seed.effectiveYear,
    repealedYear: null,
    summary: seed.summary,
    statuteRefs: [seed.citation.replace(/\s*\(.*\)\s*$/, '')],
    url: null,
    flags: [seed.specialFlag as ExceptionFlag],
  }));
  return {
    version: 1,
    builtAt: null,
    embeddingModel: null,
    embeddingDims: null,
    docs,
    chunks: docs.map((doc) => ({ chunkId: `${doc.docId}#요지-0`, docId: doc.docId, section: '요지', text: doc.summary })),
  };
}

let cached: Corpus | null = null;

export function loadCorpus(): Corpus {
  if (cached) return cached;
  const corpus = builtCorpus as Corpus;
  cached = corpus.docs.length > 0 ? corpus : seedCorpus();
  return cached;
}
