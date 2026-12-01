/**
 * 지식베이스 구축 파이프라인 (수집 → 정규화 → 태깅 → 문단 분할 → 임베딩)
 * 실행은 scripts/rag-ingest.ts 에서 하며, 이 모듈은 테스트 가능한 함수만 제공합니다.
 */
import { EXCEPTION_FLAGS, FLAG_RULES, GENERAL_QUERIES, tagFlags } from './flagTaxonomy';
import {
  LawGoKrAuthError,
  LawGoKrClient,
  normalizeDocument,
  SOURCE_CONFIGS,
  type RawDocument,
  type SourceConfig,
} from './sources/lawGoKr';
import { chunkText, extractStatuteRefs } from './text';
import type { Corpus, CorpusChunk, CorpusDoc } from './types';

/** 사람이 검수한 결과를 반영하기 위한 수동 보정 (src/lib/rag/corpus/overrides.json) */
export interface DocOverride {
  exclude?: boolean; // 관련 없거나 잘못된 문서 제외
  repealedYear?: number | null; // 법 개정으로 더 이상 유효하지 않은 첫 과세연도
  effectiveYear?: number; // 이 해석이 적용되기 시작하는 과세연도 (신설 조문 해석 등)
  flags?: CorpusDoc['flags']; // 자동 태깅 보정
  /**
   * 본문 API가 없는 출처(국세청·재정경제부)의 회신 내용 보강.
   * 국세법령정보시스템 원문 페이지의 요지·회신·관련 법령을 글자 그대로 옮긴 값만 넣습니다.
   */
  content?: DocContent;
}

export interface DocContent {
  summary: string; // 원문 "요지"
  reply?: string; // 원문 "회신" 또는 "답변내용"
  statutes?: string; // 원문 "관련 법령"
  source: string; // 옮겨 온 원문 주소·일자 (검수 추적용)
}

export type Logger = (message: string) => void;

function contentSections(content: DocContent): { section: string; text: string }[] {
  return [
    { section: '요지', text: content.summary },
    ...(content.reply ? [{ section: '회신', text: content.reply }] : []),
  ];
}

/** 보강 내용(content)을 수집 원본에 덮어씀: 요지·본문·관련 조문 */
function withContent(raw: RawDocument, content?: DocContent): RawDocument {
  if (!content) return raw;
  return {
    ...raw,
    summary: content.summary,
    sections: contentSections(content),
    statuteRefs: extractStatuteRefs(`${content.statutes ?? ''}\n${content.summary}\n${content.reply ?? ''}`),
  };
}

function toChunks(docId: string, sections: { section: string; text: string }[]): CorpusChunk[] {
  const chunks: CorpusChunk[] = [];
  for (const section of sections) {
    chunkText(section.text).forEach((text, index) => {
      chunks.push({ chunkId: `${docId}#${section.section}-${index}`, docId, section: section.section, text });
    });
  }
  return chunks;
}

/** RawDocument → CorpusDoc + 문단. 고용 세액공제·예외 유형과 무관하면 null */
export function toCorpusEntry(
  original: RawDocument,
  override?: DocOverride,
): { doc: CorpusDoc; chunks: CorpusChunk[] } | null {
  if (override?.exclude) return null;
  const raw = withContent(original, override?.content);

  // 판정 기준: 제목 + 공식 요지(판시사항·재결요지·회신 요지). 판결문 본문 일부를 요지로 대신한 경우는 제외
  // (민사·형사 판결문 속 '분할', '상시근로자 30명' 같은 단어로 잘못 분류되는 것 방지)
  const focusText = raw.summaryIsExcerpt ? raw.title : `${raw.title}\n${raw.summary}`;
  // 고용 세액공제 문서인지는 쟁점(제목·요지)과 관련 조문으로 판단 (본문 어딘가에 단어만 나오는 문서 제외)
  const contextText = `${focusText}\n${raw.statuteRefs.join(' ')}`;
  const flags = override?.flags ?? tagFlags(focusText, contextText);
  if (flags.length === 0) return null;

  const docId = raw.docNo.replace(/\s+/g, '');
  // 예규·재결은 기존 법을 해석하므로 결정 연도 이전 과세연도에도 적용됩니다 (예: 2026년 재결 → 2025 과세연도 판단 근거).
  // 그래서 결정 연도를 적용 시작 연도로 쓰지 않고, 필요할 때만 overrides 의 effectiveYear 로 지정합니다.
  const year = override?.effectiveYear ?? 2000;

  const doc: CorpusDoc = {
    docId,
    source: raw.source,
    sourceId: raw.sourceId,
    title: raw.title,
    decisionDate: raw.decisionDate,
    effectiveYear: year,
    repealedYear: override?.repealedYear ?? null,
    summary: raw.summary.length > 500 ? `${raw.summary.slice(0, 500)}…` : raw.summary,
    statuteRefs: raw.statuteRefs,
    url: raw.url,
    flags,
  };

  return { doc, chunks: toChunks(docId, raw.sections) };
}

/**
 * 이미 만든 지식베이스에 overrides 를 다시 적용합니다 (law.go.kr 재수집 없이).
 * 보강 내용이 바뀐 문서는 문단을 새로 만들며, 그 문단은 임베딩이 없으므로 이후 임베딩을 다시 생성해야 합니다.
 */
export function applyOverrides(corpus: Corpus, overrides: Record<string, DocOverride>): Corpus {
  const docs: CorpusDoc[] = [];
  const replaced = new Map<string, CorpusChunk[]>();
  for (const doc of corpus.docs) {
    const override = overrides[doc.docId];
    if (!override) {
      docs.push(doc);
      continue;
    }
    if (override.exclude) continue;
    const content = override.content;
    docs.push({
      ...doc,
      effectiveYear: override.effectiveYear ?? doc.effectiveYear,
      repealedYear: override.repealedYear !== undefined ? override.repealedYear : doc.repealedYear,
      flags: override.flags ?? doc.flags,
      ...(content
        ? {
            summary: content.summary,
            statuteRefs: extractStatuteRefs(`${content.statutes ?? ''}\n${content.summary}\n${content.reply ?? ''}`),
          }
        : {}),
    });
    if (content) replaced.set(doc.docId, toChunks(doc.docId, contentSections(content)));
  }
  const kept = new Set(docs.map((doc) => doc.docId));
  const chunks = [
    ...corpus.chunks.filter((chunk) => kept.has(chunk.docId) && !replaced.has(chunk.docId)),
    ...[...replaced.values()].flat(),
  ];
  return { ...corpus, docs, chunks };
}

export function buildCorpus(
  rawDocs: RawDocument[],
  overrides: Record<string, DocOverride> = {},
): Corpus {
  const docs = new Map<string, CorpusDoc>();
  const chunks: CorpusChunk[] = [];

  for (const raw of rawDocs) {
    const docId = raw.docNo.replace(/\s+/g, '');
    if (docs.has(docId)) continue; // 여러 질의어에 중복으로 걸린 문서
    const entry = toCorpusEntry(raw, overrides[docId]);
    if (!entry) continue;
    docs.set(docId, entry.doc);
    chunks.push(...entry.chunks);
  }

  return {
    version: 1,
    builtAt: new Date().toISOString(),
    embeddingModel: null,
    embeddingDims: null,
    docs: [...docs.values()].sort((a, b) => (b.decisionDate ?? '').localeCompare(a.decisionDate ?? '')),
    chunks,
  };
}

export interface CollectOptions {
  sources: SourceConfig['source'][];
  maxPagesPerQuery?: number;
  extraQueries?: string[];
  /** 지정하면 기본 질의어 대신 이 목록만 사용 (예: 판례는 세액공제 이름으로 좁혀 수집) */
  queries?: string[];
  log?: Logger;
}

/** law.go.kr 에서 예외 유형별 질의어로 목록을 모으고 본문을 조회합니다. */
export async function collectFromLawGoKr(
  client: LawGoKrClient,
  options: CollectOptions,
): Promise<RawDocument[]> {
  const log = options.log ?? (() => {});
  const queries = [
    ...new Set([
      ...(options.queries ?? [
        ...GENERAL_QUERIES,
        ...EXCEPTION_FLAGS.flatMap((flag) => FLAG_RULES[flag].searchQueries),
      ]),
      ...(options.extraQueries ?? []),
    ]),
  ];
  const results: RawDocument[] = [];

  for (const sourceKey of options.sources) {
    const config = SOURCE_CONFIGS[sourceKey];
    const seen = new Set<string>();

    for (const query of queries) {
      for (let page = 1; page <= (options.maxPagesPerQuery ?? 1); page++) {
        let items;
        try {
          items = await client.search(config, query, page);
        } catch (error) {
          if (error instanceof LawGoKrAuthError) throw error;
          log(`  ! ${config.target} "${query}" p${page} 목록 실패: ${(error as Error).message}`);
          break;
        }
        log(`  ${config.target} "${query}" p${page}: ${items.length}건`);

        for (const item of items) {
          const preview = normalizeDocument(item, null, config);
          if (!preview || seen.has(preview.sourceId)) continue;
          seen.add(preview.sourceId);

          let detail = null;
          if (config.hasDetail) {
            try {
              detail = await client.detail(config, preview.sourceId);
            } catch (error) {
              if (error instanceof LawGoKrAuthError) throw error;
              log(`  ! 본문 조회 실패 (${preview.docNo}): ${(error as Error).message}`);
            }
          }
          const raw = normalizeDocument(item, detail, config);
          if (raw) results.push(raw);
        }
        if (items.length < 100) break; // 마지막 페이지
      }
    }
  }
  return results;
}

export type Embedder = (texts: string[]) => Promise<number[][]>;

/** 임베딩 도중 실패: 그때까지 만든 임베딩을 담은 지식베이스(partial)를 함께 전달해 이어서 진행할 수 있게 함 */
export class EmbeddingIncompleteError extends Error {
  constructor(
    readonly partial: Corpus,
    readonly remaining: number,
    readonly cause: unknown,
  ) {
    super(`임베딩 ${remaining}개 문단 미완료: ${(cause as Error)?.message ?? cause}`);
    this.name = 'EmbeddingIncompleteError';
  }
}

/**
 * 문단 임베딩 (배치). 같은 모델로 이미 만든 임베딩은 재사용하고 없는 문단만 생성합니다.
 * 중간에 실패하면 EmbeddingIncompleteError(진행분 포함)를 던져, 다음 실행에서 남은 문단만 이어서 만들 수 있습니다.
 */
export async function embedCorpus(
  corpus: Corpus,
  embedder: Embedder,
  model: string,
  dims: number,
  batchSize = 64,
  log: Logger = () => {},
): Promise<Corpus> {
  // 같은 모델로 이미 임베딩된 문단은 재사용하고, 없는 문단만 새로 생성 (무료 등급 한도 절약)
  const reuse = corpus.embeddingModel === model && corpus.embeddingDims === dims;
  const chunks = corpus.chunks.map((chunk) => (reuse ? { ...chunk } : { ...chunk, embedding: undefined }));
  const pending = chunks.filter((chunk) => !chunk.embedding || chunk.embedding.length === 0);
  log(`  임베딩 대상 ${pending.length}/${chunks.length}개 문단`);
  const result = (): Corpus => ({ ...corpus, chunks, embeddingModel: model, embeddingDims: dims });
  for (let i = 0; i < pending.length; i += batchSize) {
    const batch = pending.slice(i, i + batchSize);
    try {
      const vectors = await embedder(batch.map((chunk) => `${chunk.section}: ${chunk.text}`));
      batch.forEach((chunk, index) => {
        chunk.embedding = vectors[index].map((value) => Number(value.toFixed(5)));
      });
    } catch (error) {
      throw new EmbeddingIncompleteError(result(), pending.length - i, error);
    }
    log(`  임베딩 ${Math.min(i + batchSize, pending.length)}/${pending.length}`);
  }
  return result();
}
