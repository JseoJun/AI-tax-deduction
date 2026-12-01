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
import { chunkText } from './text';
import type { Corpus, CorpusChunk, CorpusDoc } from './types';

/** 사람이 검수한 결과를 반영하기 위한 수동 보정 (src/lib/rag/corpus/overrides.json) */
export interface DocOverride {
  exclude?: boolean; // 관련 없거나 잘못된 문서 제외
  repealedYear?: number | null; // 법 개정으로 더 이상 유효하지 않은 첫 과세연도
  effectiveYear?: number; // 이 해석이 적용되기 시작하는 과세연도 (신설 조문 해석 등)
  flags?: CorpusDoc['flags']; // 자동 태깅 보정
}

export type Logger = (message: string) => void;

/** RawDocument → CorpusDoc + 문단. 고용 세액공제·예외 유형과 무관하면 null */
export function toCorpusEntry(
  raw: RawDocument,
  override?: DocOverride,
): { doc: CorpusDoc; chunks: CorpusChunk[] } | null {
  if (override?.exclude) return null;

  const focusText = `${raw.title}\n${raw.summary}`;
  const fullText = raw.sections.map((section) => section.text).join('\n');
  const flags = override?.flags ?? tagFlags(focusText, fullText);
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

  const chunks: CorpusChunk[] = [];
  for (const section of raw.sections) {
    chunkText(section.text).forEach((text, index) => {
      chunks.push({ chunkId: `${docId}#${section.section}-${index}`, docId, section: section.section, text });
    });
  }
  return { doc, chunks };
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
      ...GENERAL_QUERIES,
      ...EXCEPTION_FLAGS.flatMap((flag) => FLAG_RULES[flag].searchQueries),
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

/** 문단 임베딩 (배치). 실패하면 임베딩 없이 저장되어 키워드 검색만 사용합니다. */
export async function embedCorpus(
  corpus: Corpus,
  embedder: Embedder,
  model: string,
  dims: number,
  batchSize = 64,
  log: Logger = () => {},
): Promise<Corpus> {
  const chunks = corpus.chunks.map((chunk) => ({ ...chunk }));
  for (let i = 0; i < chunks.length; i += batchSize) {
    const batch = chunks.slice(i, i + batchSize);
    const vectors = await embedder(batch.map((chunk) => `${chunk.section}: ${chunk.text}`));
    batch.forEach((chunk, index) => {
      chunk.embedding = vectors[index].map((value) => Number(value.toFixed(5)));
    });
    log(`  임베딩 ${Math.min(i + batchSize, chunks.length)}/${chunks.length}`);
  }
  return { ...corpus, chunks, embeddingModel: model, embeddingDims: dims };
}
