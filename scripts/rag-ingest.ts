/**
 * 예규·판례 지식베이스 구축 스크립트
 *
 *   npm run rag:ingest                         # 조세심판원 + 국세청 + 재정경제부 수집, 임베딩 생성
 *   npm run rag:ingest -- --sources=tt,nts,moef,prec --pages=2
 *   npm run rag:ingest -- --no-embed           # 임베딩 없이 (키워드 검색만)
 *   npm run rag:ingest -- --query="육아휴직 복직"  # 질의어 추가
 *   npm run rag:ingest -- --sources=prec --queries=고용증대세액공제,통합고용세액공제 --merge
 *                                              # 지정한 질의어로만 수집해 기존 지식베이스에 추가
 *   npm run rag:ingest -- --embed-only        # 수집 없이 overrides.json 재적용 + 빠진 임베딩만 생성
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
import {
  applyOverrides,
  buildCorpus,
  collectFromLawGoKr,
  embedCorpus,
  EmbeddingIncompleteError,
  type DocOverride,
} from '../src/lib/rag/ingest';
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

/**
 * 이미 수집한 지식베이스에 overrides.json(검수·회신 보강)을 다시 적용하고,
 * 임베딩이 없는 문단만 새로 생성합니다 (law.go.kr 호출 없음).
 */
async function embedOnly() {
  const overrides = JSON.parse(readFileSync(OVERRIDES_PATH, 'utf8')) as Record<string, DocOverride>;
  let corpus = applyOverrides(JSON.parse(readFileSync(CORPUS_PATH, 'utf8')) as Corpus, overrides);
  const curated = corpus.docs.filter((doc) => overrides[doc.docId]?.content).length;
  console.log(`검수 반영: 문서 ${corpus.docs.length}건 (회신 보강 ${curated}건), 문단 ${corpus.chunks.length}개`);
  if (process.argv.includes('--no-embed') || !currentEmbeddingId()) {
    console.log('임베딩 생략 (키 없음 또는 --no-embed). 새로 만든 문단은 키워드 검색만 사용됩니다.');
  } else {
    try {
      corpus = await embedCorpus(corpus, (texts) => embedTexts(texts, 'document'), currentEmbeddingId()!, EMBEDDING_DIMS, 32, console.log);
    } catch (error) {
      if (!(error instanceof EmbeddingIncompleteError)) throw error;
      // 한도 초과 등으로 중단돼도 진행분은 저장 → 같은 명령을 다시 실행하면 남은 문단만 이어서 생성
      writeFileSync(CORPUS_PATH, `${JSON.stringify(error.partial, null, 1)}\n`, 'utf8');
      console.error(`${error.message}\n진행분을 저장했습니다. 잠시 후 같은 명령(--embed-only)을 다시 실행하면 남은 ${error.remaining}개만 이어서 만듭니다.`);
      process.exitCode = 1;
      return;
    }
  }
  writeFileSync(CORPUS_PATH, `${JSON.stringify(corpus, null, 1)}\n`, 'utf8');
  console.log(`저장 완료: ${CORPUS_PATH}`);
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
  const onlyQueries = arg('queries')?.split(',').map((query) => query.trim()).filter(Boolean);
  const rawDocs = await collectFromLawGoKr(client, {
    sources,
    maxPagesPerQuery: pages,
    extraQueries,
    queries: onlyQueries,
    log: console.log,
  });

  let corpus = buildCorpus(rawDocs, overrides);
  console.log(`수집 ${rawDocs.length}건 → 관련 문서 ${corpus.docs.length}건, 문단 ${corpus.chunks.length}개`);

  if (process.argv.includes('--merge')) {
    // 기존 지식베이스를 유지하고 새 문서만 추가 (기존 문서·임베딩은 그대로)
    const existing = JSON.parse(readFileSync(CORPUS_PATH, 'utf8')) as Corpus;
    const known = new Set(existing.docs.map((doc) => doc.docId));
    const added = corpus.docs.filter((doc) => !known.has(doc.docId));
    const addedIds = new Set(added.map((doc) => doc.docId));
    console.log(`병합: 기존 ${existing.docs.length}건 + 새 문서 ${added.length}건 (${added.map((doc) => doc.docId).join(', ') || '없음'})`);
    corpus = {
      ...existing,
      builtAt: new Date().toISOString(),
      docs: [...existing.docs, ...added].sort((a, b) => (b.decisionDate ?? '').localeCompare(a.decisionDate ?? '')),
      chunks: [...existing.chunks, ...corpus.chunks.filter((chunk) => addedIds.has(chunk.docId))],
    };
  }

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

  if (corpus.docs.length === 0 && !process.argv.includes('--allow-empty')) {
    // 권한·네트워크 문제로 아무것도 못 받았을 때 기존 지식베이스를 빈 파일로 덮어쓰지 않음
    console.error('관련 문서가 0건이라 기존 지식베이스를 덮어쓰지 않았습니다. (의도한 경우 --allow-empty)');
    process.exit(1);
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
    const hint = /신청되어 있지 않/.test(error.message)
      ? ''
      : '\n→ open.law.go.kr 마이페이지에서 이 PC의 공인 IP가 등록되어 있는지 확인하세요.';
    console.error(`인증 실패: ${error.message}${hint}`);
  } else {
    console.error(error);
  }
  // process.exit() 대신 exitCode: 진행 중인 요청 핸들을 정리한 뒤 종료 (Windows Node 종료 오류 방지)
  process.exitCode = 1;
});
