/**
 * Track B 성능 검증 스크립트
 *
 *   npm run rag:eval                                  # 검색 품질 (키워드 / 하이브리드)
 *   npm run rag:eval -- --api=http://localhost:3000   # + 실행 중인 서버의 두 API 종단 검증
 *   npm run rag:eval -- --api=... --repeat=5          # 케이스당 반복 횟수 (지연시간 분포용)
 *
 * 결과는 콘솔과 src/lib/rag/eval/results.md 에 기록됩니다.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildQueryText, searchPrecedents } from '../src/lib/rag/hybridSearch';
import { currentEmbeddingId, embedTexts } from '../src/lib/rag/embeddings';
import { EVAL_CASES, type EvalCase } from '../src/lib/rag/eval/evalSet';
import { maskPii } from '../src/lib/rag/pii';
import type { Corpus } from '../src/lib/rag/types';

const ROOT = process.cwd();
const CORPUS_PATH = resolve(ROOT, 'src/lib/rag/corpus/precedentsCorpus.json');
const RESULTS_PATH = resolve(ROOT, 'src/lib/rag/eval/results.md');
const TARGET_YEAR = 2025;

function loadEnvFile() {
  try {
    for (const line of readFileSync(resolve(ROOT, '.env.local'), 'utf8').replace(/^﻿/, '').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
    }
  } catch {
    // 셸 환경변수만 사용
  }
}

const arg = (name: string) => process.argv.find((item) => item.startsWith(`--${name}=`))?.slice(name.length + 3);
const pct = (values: number[], p: number) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((sorted.length * p) / 100) - 1)];
};
const fmt = (value: number) => `${(value * 100).toFixed(0)}%`;

// ─── 1. 검색 품질 ────────────────────────────────────────────────

interface RetrievalRow {
  id: string;
  returned: string[];
  hit1: boolean;
  hit3: boolean;
  rr: number;
  emptyOk: boolean | null;
}

function scoreCase(testCase: EvalCase, returned: string[]): RetrievalRow {
  if (testCase.expectEmpty) {
    return { id: testCase.id, returned, hit1: false, hit3: false, rr: 0, emptyOk: returned.length === 0 };
  }
  const rank = returned.findIndex((docId) => testCase.expected.includes(docId));
  return { id: testCase.id, returned, hit1: rank === 0, hit3: rank >= 0 && rank < 3, rr: rank >= 0 ? 1 / (rank + 1) : 0, emptyOk: null };
}

function summarizeRetrieval(rows: RetrievalRow[]) {
  const answerable = rows.filter((row) => row.emptyOk === null);
  const empties = rows.filter((row) => row.emptyOk !== null);
  return {
    hit1: answerable.filter((row) => row.hit1).length / answerable.length,
    hit3: answerable.filter((row) => row.hit3).length / answerable.length,
    mrr: answerable.reduce((sum, row) => sum + row.rr, 0) / answerable.length,
    emptyAccuracy: empties.length ? empties.filter((row) => row.emptyOk).length / empties.length : 1,
    answerable: answerable.length,
    empties: empties.length,
  };
}

async function evaluateRetrieval(corpus: Corpus) {
  const lexical: RetrievalRow[] = [];
  const hybrid: RetrievalRow[] = [];
  const canEmbed = corpus.embeddingModel !== null && corpus.embeddingModel === currentEmbeddingId();
  const queries = EVAL_CASES.map((testCase) => buildQueryText(testCase.specialFlag, maskPii(testCase.specialNote)));
  let vectors: number[][] | null = null;
  if (canEmbed) {
    try {
      vectors = await embedTexts(queries, 'query');
    } catch (error) {
      // 무료 등급 일일 한도 등으로 실패하면 키워드 검색 결과만 측정
      console.warn(`검색어 임베딩 실패 → 하이브리드 측정 생략: ${(error as Error).message.slice(0, 120)}`);
    }
  }

  EVAL_CASES.forEach((testCase, index) => {
    const params = { specialFlag: testCase.specialFlag, maskedNote: maskPii(testCase.specialNote), targetYear: TARGET_YEAR };
    lexical.push(scoreCase(testCase, searchPrecedents(corpus, params).map((r) => r.doc.docId)));
    if (vectors) {
      hybrid.push(scoreCase(testCase, searchPrecedents(corpus, { ...params, queryEmbedding: vectors[index] }).map((r) => r.doc.docId)));
    }
  });
  return { lexical, hybrid: vectors ? hybrid : null };
}

// ─── 2. API 종단 검증 ─────────────────────────────────────────────

const ASSERTIVE = /공제\s*대상(입니다|이다)|공제받을\s*수\s*(있습니다|없습니다)|(포함|제외)(하십시오|하세요)|이\s*직원은/;
const PII_TOKENS = ['김민수', '010-2345-6789'];

interface ApiStats {
  latencies: number[];
  errors: string[];
  results: number;
  llmSummaries: number;
  bodyDocs: number;
  assertive: number;
  piiLeaks: number;
  unknownDocIds: number;
  emptyOk: number;
  emptyCases: number;
  hit3: number;
  answerable: number;
}

async function postJson(base: string, path: string, body: unknown) {
  const started = performance.now();
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await response.json()) as Record<string, unknown>;
  return { status: response.status, json, ms: performance.now() - started };
}

async function evaluatePrecedentsApi(base: string, corpus: Corpus, repeat: number): Promise<ApiStats> {
  const docs = new Map(corpus.docs.map((doc) => [doc.docId, doc]));
  const withBody = new Set(corpus.chunks.filter((chunk) => chunk.section !== '제목').map((chunk) => chunk.docId));
  const stats: ApiStats = {
    latencies: [], errors: [], results: 0, llmSummaries: 0, bodyDocs: 0, assertive: 0, piiLeaks: 0,
    unknownDocIds: 0, emptyOk: 0, emptyCases: 0, hit3: 0, answerable: 0,
  };
  // 첫 요청(서버 준비)은 측정에서 제외
  await postJson(base, '/api/rag/precedents', { specialFlag: 'PARENTAL_LEAVE', targetYear: TARGET_YEAR, companySize: 'sme' });

  for (let round = 0; round < repeat; round++) {
    for (const testCase of EVAL_CASES) {
      const { status, json, ms } = await postJson(base, '/api/rag/precedents', {
        specialFlag: testCase.specialFlag,
        specialNote: testCase.specialNote,
        targetYear: TARGET_YEAR,
        companySize: 'sme',
      });
      stats.latencies.push(ms);
      if (status !== 200) {
        stats.errors.push(`${testCase.id}: HTTP ${status}`);
        continue;
      }
      const raw = JSON.stringify(json);
      if (PII_TOKENS.some((token) => raw.includes(token))) stats.piiLeaks++;
      const precedents = (json.precedents ?? []) as { docId: string; summary: string }[];
      if (testCase.expectEmpty) {
        stats.emptyCases++;
        if (precedents.length === 0) stats.emptyOk++;
      } else {
        stats.answerable++;
        if (precedents.slice(0, 3).some((item) => testCase.expected.includes(item.docId))) stats.hit3++;
      }
      for (const item of precedents) {
        stats.results++;
        const doc = docs.get(item.docId);
        if (!doc) stats.unknownDocIds++;
        if (ASSERTIVE.test(item.summary)) stats.assertive++;
        if (withBody.has(item.docId)) {
          stats.bodyDocs++;
          if (doc && item.summary !== doc.summary.replace(/\s+/g, ' ').trim()) stats.llmSummaries++;
        }
      }
    }
  }
  return stats;
}

interface MappingCase {
  id: string;
  expected: Record<string, string | null>; // null = 정답이 모호해 채점 제외
}

const MAPPING_CASES: MappingCase[] = [
  {
    id: '명세 예시',
    expected: {
      사원번호: 'employeeId', 성함: 'name', 주민번호앞자리: 'birthDate', 채용일자: 'hireDate',
      퇴직일: 'resignDate', 고용구분: 'contractType', 임원여부: 'isExecutive', 군복무개월: 'militaryMonths',
    },
  },
  {
    id: '유사 표현',
    expected: {
      직원번호: 'employeeId', 이름: 'name', 생일: 'birthDate', 입사일자: 'hireDate', 퇴직일자: 'resignDate',
      근로형태: 'contractType', 병역기간: 'militaryMonths', 예외구분: 'specialFlag', 메모: 'specialNote', 직책: null,
    },
  },
  {
    id: '영문 헤더',
    expected: {
      emp_no: 'employeeId', full_name: 'name', date_of_birth: 'birthDate', join_date: 'hireDate',
      leave_date: 'resignDate', employment_type: 'contractType', is_executive: 'isExecutive',
      military_months: 'militaryMonths', note: 'specialNote',
    },
  },
  {
    id: '불명확한 열',
    expected: { 사번: 'employeeId', 성명: 'name', 입사일: 'hireDate', 비고2: null, 부서코드: 'IGNORE', 직급: 'IGNORE' },
  },
];

async function evaluateMappingApi(base: string, repeat: number) {
  const latencies: number[] = [];
  let correct = 0;
  let scored = 0;
  let aiResponses = 0;
  let requests = 0;
  const misses: string[] = [];
  for (let round = 0; round < repeat; round++) {
    for (const testCase of MAPPING_CASES) {
      const { status, json, ms } = await postJson(base, '/api/map-columns', { headers: Object.keys(testCase.expected) });
      latencies.push(ms);
      requests++;
      if (status !== 200) continue;
      if (json.source === 'AI') aiResponses++;
      const mapping = json.mapping as Record<string, string>;
      for (const [header, expected] of Object.entries(testCase.expected)) {
        if (expected === null) continue;
        scored++;
        if (mapping[header] === expected) correct++;
        else if (round === 0) misses.push(`${testCase.id} ${header}: ${mapping[header]} (정답 ${expected})`);
      }
    }
  }
  return { latencies, accuracy: correct / scored, aiRate: aiResponses / requests, misses };
}

// ─── 실행 ──────────────────────────────────────────────────────────

async function main() {
  loadEnvFile();
  const corpus = JSON.parse(readFileSync(CORPUS_PATH, 'utf8')) as Corpus;
  const lines: string[] = [];
  const out = (line = '') => {
    console.log(line);
    lines.push(line);
  };
  const withBody = new Set(corpus.chunks.filter((chunk) => chunk.section !== '제목').map((chunk) => chunk.docId));

  out(`# Track B 성능 검증 결과`);
  out();
  out(`- 측정일: ${new Date().toISOString().slice(0, 10)}, 과세연도 ${TARGET_YEAR}`);
  out(`- 지식베이스: 문서 ${corpus.docs.length}건 (본문 있음 ${withBody.size}건), 문단 ${corpus.chunks.length}개, 임베딩 ${corpus.embeddingModel ?? '없음'}`);
  out(`- 평가 세트: ${EVAL_CASES.length}개 상황 (src/lib/rag/eval/evalSet.ts)`);
  out();

  const { lexical, hybrid } = await evaluateRetrieval(corpus);
  out(`## 1. 검색 품질`);
  out();
  out(`| 방식 | Top-1 정답 | Top-3 적중 | MRR | 빈 결과 정답 (관련 예규 없음) |`);
  out(`|---|---|---|---|---|`);
  for (const [name, rows] of [['키워드(BM25)만', lexical], ['하이브리드(BM25+벡터 RRF)', hybrid]] as const) {
    if (!rows) continue;
    const s = summarizeRetrieval(rows);
    out(`| ${name} | ${fmt(s.hit1)} | ${fmt(s.hit3)} | ${s.mrr.toFixed(2)} | ${fmt(s.emptyAccuracy)} (${s.empties}건) |`);
  }
  out();
  const rows = hybrid ?? lexical;
  const missed = rows.filter((row) => (row.emptyOk === null ? !row.hit3 : !row.emptyOk));
  out(missed.length ? `Top-3 미적중: ${missed.map((row) => `${row.id} → [${row.returned.join(', ')}]`).join(' / ')}` : 'Top-3 미적중 없음');
  out();

  const base = arg('api');
  if (base) {
    const repeat = Number(arg('repeat') ?? '3');
    const api = await evaluatePrecedentsApi(base, corpus, repeat);
    out(`## 2. 예규 검색 API 종단 검증 (${base}, 케이스 ${EVAL_CASES.length}개 × ${repeat}회)`);
    out();
    out(`| 항목 | 결과 |`);
    out(`|---|---|`);
    out(`| 응답 시간 p50 / p95 / 최대 | ${pct(api.latencies, 50).toFixed(0)} / ${pct(api.latencies, 95).toFixed(0)} / ${Math.max(...api.latencies).toFixed(0)} ms (명세 상한 5,000ms) |`);
    out(`| 5초 초과 | ${api.latencies.filter((ms) => ms > 5000).length}건 |`);
    out(`| 오류 응답 | ${api.errors.length}건 ${api.errors.slice(0, 3).join(', ')} |`);
    out(`| Top-3 적중 | ${fmt(api.hit3 / Math.max(1, api.answerable))} |`);
    out(`| 빈 결과 정답 | ${api.emptyOk}/${api.emptyCases} |`);
    out(`| 본문 있는 예규 중 LLM 요약 채택 (근거 대조 통과) | ${api.llmSummaries}/${api.bodyDocs} (${fmt(api.llmSummaries / Math.max(1, api.bodyDocs))}) |`);
    out(`| 지식베이스에 없는 docId | ${api.unknownDocIds}건 |`);
    out(`| 단정 표현 ("공제 대상입니다" 등) | ${api.assertive}건 |`);
    out(`| 응답에 개인정보(이름·전화) 노출 | ${api.piiLeaks}건 |`);
    out();

    const mapping = await evaluateMappingApi(base, repeat);
    out(`## 3. 열 매핑 API 종단 검증 (헤더 묶음 ${MAPPING_CASES.length}개 × ${repeat}회)`);
    out();
    out(`| 항목 | 결과 |`);
    out(`|---|---|`);
    out(`| 매핑 정확도 (모호한 열 제외) | ${fmt(mapping.accuracy)} |`);
    out(`| AI 응답 비율 (나머지는 키워드 대체) | ${fmt(mapping.aiRate)} |`);
    out(`| 응답 시간 p50 / p95 / 최대 | ${pct(mapping.latencies, 50).toFixed(0)} / ${pct(mapping.latencies, 95).toFixed(0)} / ${Math.max(...mapping.latencies).toFixed(0)} ms |`);
    out();
    out(mapping.misses.length ? `오매핑: ${mapping.misses.join(' / ')}` : '오매핑 없음');
    out();
  }

  writeFileSync(RESULTS_PATH, `${lines.join('\n')}\n`, 'utf8');
  console.log(`\n저장: ${RESULTS_PATH}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
