/**
 * Track B 하이브리드 검색기 (명세 4.3-③)
 *
 * 1. 메타데이터 필터: 예외 유형 태그 일치 + 과세연도 유효성(effectiveYear ≤ 연도 < repealedYear)
 * 2. 문단 단위 BM25(문자 2-gram) + Dense Vector(코사인) 순위를 RRF(k=60)로 병합해 순서를 정함
 * 3. relevanceScore 는 순위가 아닌 "절대 점수"로 계산 → 0.60 미만 문서는 반환하지 않음 (명세 7.2-9)
 *    - 예외 유형 핵심어 점수(서로 다른 핵심어 2개면 만점) 70% + 비고 문자 2-gram 일치율 30%
 *    - 임베딩이 있으면 코사인 보정값과의 평균이 더 높을 때만 그 값을 사용 (점수를 낮추지 않음)
 *    - 임베딩이 있으면 코사인 유사도를 0~1로 보정해 절반씩 반영
 * 4. 문서별로 가장 관련 높은 문단 최대 3개를 근거로 함께 반환 (요약 단계의 Closed-Book 컨텍스트)
 */
import MiniSearch from 'minisearch';
import { cosineSimilarity } from './embeddings';
import { FLAG_RULES } from './flagTaxonomy';
import { bigramTokens, normalizeForMatch } from './text';
import type { Corpus, CorpusChunk, ExceptionFlag, RetrievedDoc } from './types';

export const RRF_K = 60;
export const MIN_RELEVANCE = 0.6;
export const TOP_K = 3;

const PARTICLE_SUFFIX = /(으로|에서|에게|까지|부터|이며|이고|은|는|이|가|을|를|의|에|로|와|과|도|후|중)$/;

/** 비고(이미 개인정보 마스킹된 텍스트)에서 검색 보조 단어 추출 */
export function noteTerms(maskedNote: string): string[] {
  const words = maskedNote.match(/[가-힣]{2,}/g) ?? [];
  const terms = words
    .map((word) => word.replace(PARTICLE_SUFFIX, ''))
    .filter((word) => word.length >= 2 && !/^(이름|사번|주민번호|전화번호|이메일)$/.test(word));
  return [...new Set(terms)].slice(0, 8);
}

/** 문단(+문서 제목)에 핵심어가 포함된 비율 */
export function termCoverage(text: string, terms: string[]): number {
  if (terms.length === 0) return 0;
  const haystack = normalizeForMatch(text);
  const hits = terms.filter((term) => haystack.includes(normalizeForMatch(term))).length;
  return hits / terms.length;
}

/**
 * 예외 유형 핵심어 점수. 실제 예규 제목·요지는 짧아 핵심어를 2개 정도만 담으므로
 * 서로 다른 핵심어 KEY_TERMS_FOR_FULL 개가 들어 있으면 만점으로 봅니다.
 */
export const KEY_TERMS_FOR_FULL = 2;
export function keyTermScore(text: string, terms: string[]): number {
  if (terms.length === 0) return 0;
  const haystack = normalizeForMatch(text);
  const hits = terms.filter((term) => haystack.includes(normalizeForMatch(term))).length;
  return Math.min(1, hits / Math.min(KEY_TERMS_FOR_FULL, terms.length));
}

/** 비고 단어의 문자 2-gram 중 문서에 등장하는 비율 (조사·어미가 붙어도 매칭되도록) */
export function noteSimilarity(text: string, terms: string[]): number {
  const grams = new Set(terms.flatMap((term) => bigramTokens(term)).filter((gram) => gram.length === 2));
  if (grams.size === 0) return 0;
  const haystack = normalizeForMatch(text);
  return [...grams].filter((gram) => haystack.includes(gram)).length / grams.size;
}

/**
 * 임베딩 모델마다 코사인 값의 분포가 달라 0~1 보정 구간을 따로 둡니다.
 * - gemini-embedding-2: 무관 문단 중앙값 ≈0.70, 관련 문단 상위 ≈0.80~0.89 (2026-12 실측)
 * - text-embedding-3: 관련 문서 대략 0.35~0.7
 */
const COSINE_RANGES: { pattern: RegExp; low: number; high: number }[] = [
  { pattern: /^gemini:/, low: 0.7, high: 0.88 },
  { pattern: /.*/, low: 0.2, high: 0.6 },
];

export function calibrateCosine(cosine: number, embeddingId: string | null = null): number {
  const { low, high } = COSINE_RANGES.find((range) => range.pattern.test(embeddingId ?? ''))!;
  return Math.max(0, Math.min(1, (cosine - low) / (high - low)));
}

export interface SearchParams {
  specialFlag: ExceptionFlag;
  maskedNote: string;
  targetYear: number;
  queryEmbedding?: number[] | null;
}

/**
 * 검색 질의문 (BM25·임베딩 공통). 비고에 의미 있는 단어가 2개 이상이면 비고 + 핵심어,
 * 비고가 없거나 짧으면 예외 유형 설명문 + 핵심어.
 */
export function buildQueryText(specialFlag: ExceptionFlag, maskedNote: string): string {
  const rule = FLAG_RULES[specialFlag];
  return noteTerms(maskedNote).length >= 2
    ? `${maskedNote} ${rule.keyTerms.slice(0, 2).join(' ')}`
    : `${rule.reason} ${maskedNote}`.trim();
}

function rankMap<T>(items: T[], score: (item: T) => number, key: (item: T) => string): Map<string, number> {
  const ranks = new Map<string, number>();
  [...items]
    .filter((item) => score(item) > 0)
    .sort((a, b) => score(b) - score(a))
    .forEach((item, index) => ranks.set(key(item), index + 1));
  return ranks;
}

export function searchPrecedents(corpus: Corpus, params: SearchParams): RetrievedDoc[] {
  const { specialFlag, maskedNote, targetYear, queryEmbedding } = params;
  const rule = FLAG_RULES[specialFlag];

  // 1. 메타데이터 사전 필터링
  const docs = new Map(
    corpus.docs
      .filter(
        (doc) =>
          doc.flags.includes(specialFlag) &&
          doc.effectiveYear <= targetYear &&
          (doc.repealedYear === null || doc.repealedYear > targetYear),
      )
      .map((doc) => [doc.docId, doc]),
  );
  const chunks = corpus.chunks.filter((chunk) => docs.has(chunk.docId));
  if (chunks.length === 0) return [];

  const extraTerms = noteTerms(maskedNote);
  // 후보는 이미 같은 예외 유형으로 걸러졌으므로, 비고가 있으면 유형 설명문(reason) 대신 비고로 순위를 정함
  // (설명문의 '법인전환' 등이 비고의 '합병'보다 앞서는 쏠림 방지)
  const queryText = buildQueryText(specialFlag, maskedNote);

  // 2-a. BM25 (문자 2-gram 토큰)
  const miniSearch = new MiniSearch<CorpusChunk & { title: string }>({
    idField: 'chunkId',
    fields: ['text', 'title'],
    tokenize: bigramTokens,
    processTerm: (term) => term,
    searchOptions: { boost: { title: 1.5 }, tokenize: bigramTokens, processTerm: (term) => term },
  });
  miniSearch.addAll(chunks.map((chunk) => ({ ...chunk, title: docs.get(chunk.docId)!.title })));
  const bm25Scores = new Map(miniSearch.search(queryText).map((hit) => [String(hit.id), hit.score]));

  // 2-b. 문단별 절대 점수 구성 요소
  const scored = chunks.map((chunk) => {
    const context = `${docs.get(chunk.docId)!.title}\n${chunk.text}`;
    const keyScore = keyTermScore(context, rule.keyTerms);
    const lexical =
      extraTerms.length > 0 ? 0.7 * keyScore + 0.3 * noteSimilarity(context, extraTerms) : keyScore;
    const cosine =
      queryEmbedding && chunk.embedding ? cosineSimilarity(queryEmbedding, chunk.embedding) : null;
    // 임베딩은 순위(RRF)에 반영하고, 절대 점수에서는 키워드로 놓친 의미상 일치를 끌어올리는 용도로만 사용
    // (애매한 코사인 값이 키워드로 확실한 예규를 0.6 아래로 떨어뜨리지 않도록)
    const relevance =
      cosine === null
        ? lexical
        : Math.max(lexical, 0.5 * lexical + 0.5 * calibrateCosine(cosine, corpus.embeddingModel));
    return { chunk, bm25: bm25Scores.get(chunk.chunkId) ?? 0, cosine, lexical, relevance };
  });

  // 3. RRF 병합 (BM25 순위 + Dense 순위; 임베딩이 없으면 핵심어 포함률 순위로 대체)
  const key = (item: (typeof scored)[number]) => item.chunk.chunkId;
  const bm25Ranks = rankMap(scored, (item) => item.bm25, key);
  const secondRanks = scored.some((item) => item.cosine !== null)
    ? rankMap(scored, (item) => item.cosine ?? 0, key)
    : rankMap(scored, (item) => item.lexical, key);
  const miss = scored.length + RRF_K;
  const fused = scored.map((item) => ({
    ...item,
    rrf: 1 / (RRF_K + (bm25Ranks.get(key(item)) ?? miss)) + 1 / (RRF_K + (secondRanks.get(key(item)) ?? miss)),
  }));

  // 4. 문서 단위 집계
  const byDoc = new Map<string, typeof fused>();
  for (const item of fused) {
    const list = byDoc.get(item.chunk.docId) ?? [];
    list.push(item);
    byDoc.set(item.chunk.docId, list);
  }

  return [...byDoc.entries()]
    .map(([docId, items]) => {
      const ranked = items.sort((a, b) => b.rrf - a.rrf);
      return {
        doc: docs.get(docId)!,
        chunks: ranked.slice(0, 3).map((item) => item.chunk),
        relevanceScore: Number(Math.max(...items.map((item) => item.relevance)).toFixed(2)),
        rrf: ranked[0].rrf,
      };
    })
    .filter((result) => result.relevanceScore >= MIN_RELEVANCE)
    .sort((a, b) => b.rrf - a.rrf || b.relevanceScore - a.relevanceScore)
    .slice(0, TOP_K)
    .map(({ doc, chunks: evidence, relevanceScore }) => ({ doc, chunks: evidence, relevanceScore }));
}
