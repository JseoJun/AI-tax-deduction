/**
 * 예규·판례 지식베이스 구축 스크립트
 *
 *   npm run rag:ingest                         # 조세심판원 + 국세청 + 재정경제부 수집, 임베딩 생성
 *   npm run rag:ingest -- --sources=tt,nts,moef,prec --pages=2
 *   npm run rag:ingest -- --no-embed           # 임베딩 없이 (키워드 검색만)
 *   npm run rag:ingest -- --query="육아휴직 복직"  # 질의어 추가
 *   npm run rag:ingest -- --embed-only         # 수집 없이 기존 지식베이스에 임베딩만 생성
 *
 * 필요 환경변수 (.env.local):
 *   LAW_OC=...            국가법령정보 공동활용(open.law.go.kr) 인증값. 호출 PC의 IP 등록 필요
 *   GEMINI_API_KEY=...    임베딩 생성용 (또는 OPENAI_API_KEY. 둘 다 없으면 --no-embed 와 동일)
 *
 * 결과: src/lib/rag/corpus/precedentsCorpus.json
 * 검수: 잘못 수집된 문서는 src/lib/rag/corpus/overrides.json 에 { "문서번호": { "exclude": true } } 로 제외
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { currentEmbeddingId, EMBEDDING_DIMS, embedTexts } from '../src/lib/rag/embeddings';
import { buildCorpus, collectFromLawGoKr, embedCorpus, type DocOverride } from '../src/lib/rag/ingest';
import { LawGoKrAuthError, LawGoKrClient, type SourceConfig } from '../src/lib/rag/sources/lawGoKr';
import type { Corpus } from '../src/lib/rag/types';

const ROOT = process.cwd(); // npm run 으로 실행하면 프로젝트 루트
const CORPUS_PATH = resolve(ROOT, 'src/lib/rag/corpus/precedentsCorpus.json');
const OVERRIDES_PATH = resolve(ROOT, 'src/lib/rag/corpus/overrides.json');

const SOURCE_ALIASES: Record<string, SourceConfig['source']> = {
  tt: 'TAX_TRIBUNAL',
  nts: 'NTS_INTERPRETATION',
  moef: 'MOEF_INTERPRETATION',
  prec: 'COURT',
};

function loadEnvFile() {
  try {
    for (const line of readFileSync(resolve(ROOT, '.env.local'), 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (match && process.env[match[1]] === undefined) {
        process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
      }
    }
  } catch {
    // .env.local 이 없으면 셸 환경변수만 사용
  }
}

function arg(name: string): string | undefined {
  const hit = process.argv.find((item) => item.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

/** 이미 수집한 지식베이스에 임베딩만 다시 생성 (law.go.kr 호출 없음) */
async function embedOnly() {
  if (!currentEmbeddingId()) {
    console.error('GEMINI_API_KEY(또는 OPENAI_API_KEY)가 없습니다. .env.local 에 실제 키를 넣으세요.');
    process.exit(1);
  }
  const existing = JSON.parse(readFileSync(CORPUS_PATH, 'utf8')) as Corpus;
  const stripped = {
    ...existing,
    chunks: existing.chunks.map((chunk) => ({ ...chunk, embedding: undefined })),
  };
  const corpus = await embedCorpus(stripped, (texts) => embedTexts(texts, 'document'), currentEmbeddingId()!, EMBEDDING_DIMS, 32, console.log);
  writeFileSync(CORPUS_PATH, `${JSON.stringify(corpus, null, 1)}\n`, 'utf8');
  console.log(`임베딩 완료: 문서 ${corpus.docs.length}건, 문단 ${corpus.chunks.length}개 → ${CORPUS_PATH}`);
}

async function main() {
  loadEnvFile();
  if (process.argv.includes('--embed-only')) return embedOnly();
  const oc = process.env.LAW_OC;
  if (!oc) {
    console.error('LAW_OC 가 없습니다. open.law.go.kr 에서 Open API 사용 신청 후 .env.local 에 LAW_OC=인증값 을 추가하세요.');
    process.exit(1);
  }

  const sources = (arg('sources') ?? 'tt,nts,moef')
    .split(',')
    .map((alias) => SOURCE_ALIASES[alias.trim()])
    .filter(Boolean);
  const pages = Number(arg('pages') ?? '3'); // 결과가 100건 미만이면 자동으로 다음 페이지를 건너뜀
  const extraQueries = process.argv
    .filter((item) => item.startsWith('--query='))
    .map((item) => item.slice('--query='.length));
  const overrides = JSON.parse(readFileSync(OVERRIDES_PATH, 'utf8')) as Record<string, DocOverride>;

  console.log(`수집 대상: ${sources.join(', ')} / 질의어당 최대 ${pages}페이지`);
  const client = new LawGoKrClient({ oc });
  const rawDocs = await collectFromLawGoKr(client, {
    sources,
    maxPagesPerQuery: pages,
    extraQueries,
    log: console.log,
  });

  let corpus = buildCorpus(rawDocs, overrides);
  console.log(`수집 ${rawDocs.length}건 → 관련 문서 ${corpus.docs.length}건, 문단 ${corpus.chunks.length}개`);

  if (!process.argv.includes('--no-embed') && currentEmbeddingId() && corpus.chunks.length > 0) {
    corpus = await embedCorpus(
      corpus,
      (texts) => embedTexts(texts, 'document'),
      currentEmbeddingId()!,
      EMBEDDING_DIMS,
      32, // 무료 등급 분당 한도를 넘지 않도록 작은 배치 (429 시 retryDelay 만큼 대기 후 재시도)
      console.log,
    );
  } else {
    console.log('임베딩 생략 (키워드 검색만 사용)');
  }

  writeFileSync(CORPUS_PATH, `${JSON.stringify(corpus, null, 1)}\n`, 'utf8');
  const byFlag = corpus.docs.reduce<Record<string, number>>((acc, doc) => {
    for (const flag of doc.flags) acc[flag] = (acc[flag] ?? 0) + 1;
    return acc;
  }, {});
  console.log('예외 유형별 문서 수:', byFlag);
  console.log(`저장 완료: ${CORPUS_PATH}`);
}

main().catch((error) => {
  if (error instanceof LawGoKrAuthError) {
    console.error(`인증 실패: ${error.message}\n→ open.law.go.kr 마이페이지에서 이 PC의 IP가 등록되어 있는지 확인하세요.`);
  } else {
    console.error(error);
  }
  process.exit(1);
});
