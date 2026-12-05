/**
 * 국가법령정보 공동활용 Open API (law.go.kr DRF) 수집 어댑터.
 *
 * - 목록: GET https://www.law.go.kr/DRF/lawSearch.do?OC=..&target=..&type=JSON&search=2&query=..
 * - 본문: GET https://www.law.go.kr/DRF/lawService.do?OC=..&target=..&type=JSON&ID=..
 * - OC(인증값)는 open.law.go.kr 에서 신청하며, 호출 서버의 IP/도메인 등록이 필요합니다.
 *
 * 응답 JSON의 최상위 키와 필드명이 대상(target)마다 조금씩 달라서,
 * 후보 키 목록으로 관대하게 파싱한 뒤 CorpusDoc 형태로 정규화합니다.
 */
import { cleanText, extractStatuteRefs, toIsoDate } from '../text';
import type { CorpusSource } from '../types';

export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
}>;

export interface SourceConfig {
  source: Exclude<CorpusSource, 'SEED'>;
  target: string;
  hasDetail: boolean; // 본문 조회 API 제공 여부
  idKeys: string[];
  titleKeys: string[];
  docNoKeys: string[];
  dateKeys: string[];
  summaryKeys: string[]; // 요지 (우선순위 순)
  sectionKeys: string[]; // 검색 문단으로 쓸 본문 항목
  statuteKeys: string[];
  linkKeys: string[];
}

const COMMON_LINK_KEYS = [
  '법령해석상세링크', // 국세청·재정경제부: taxlaw.nts.go.kr 원문
  '상세링크',
  '행정심판재결례상세링크',
  '판례상세링크',
  '법령해석례상세링크',
  '해석례상세링크',
];

export const SOURCE_CONFIGS: Record<SourceConfig['source'], SourceConfig> = {
  TAX_TRIBUNAL: {
    source: 'TAX_TRIBUNAL',
    target: 'ttSpecialDecc',
    hasDetail: true,
    idKeys: ['특별행정심판재결례일련번호', '행정심판재결례일련번호', '재결례일련번호', 'id', 'ID'],
    titleKeys: ['사건명', '재결례명'],
    docNoKeys: ['사건번호', '청구번호'],
    dateKeys: ['의결일자', '결정일자', '처분일자'],
    summaryKeys: ['재결요지', '결정요지', '요지'],
    sectionKeys: ['재결요지', '주문', '청구취지', '이유'],
    statuteKeys: ['관련법령', '참조조문'],
    linkKeys: COMMON_LINK_KEYS,
  },
  NTS_INTERPRETATION: {
    source: 'NTS_INTERPRETATION',
    target: 'ntsCgmExpc',
    hasDetail: false, // 본문 API 미제공: 안건명·안건번호·원문 링크(taxlaw.nts.go.kr)만 수집
    idKeys: ['법령해석일련번호', '법령해석례일련번호', '해석례일련번호', '일련번호', 'id', 'ID'],
    titleKeys: ['안건명', '사건명', '제목', '해석례명'],
    docNoKeys: ['안건번호', '문서번호', '사건번호', '해석번호'],
    dateKeys: ['해석일자', '회신일자', '생산일자', '등록일자'],
    summaryKeys: ['회답', '회신', '요지', '해석요지'],
    sectionKeys: ['질의요지', '질의', '회답', '회신', '이유'],
    statuteKeys: ['관련법령', '참조조문'],
    linkKeys: COMMON_LINK_KEYS,
  },
  MOEF_INTERPRETATION: {
    source: 'MOEF_INTERPRETATION',
    target: 'moefCgmExpc', // 재정경제부(구 기획재정부) 법령해석
    hasDetail: false, // 본문 API 미제공
    idKeys: ['법령해석일련번호', '법령해석례일련번호', '해석례일련번호', '일련번호', 'id', 'ID'],
    titleKeys: ['안건명', '사건명', '제목', '해석례명'],
    docNoKeys: ['안건번호', '문서번호', '사건번호', '해석번호'],
    dateKeys: ['해석일자', '회신일자', '생산일자', '등록일자'],
    summaryKeys: ['회답', '회신', '요지', '해석요지'],
    sectionKeys: ['질의요지', '질의', '회답', '회신', '이유'],
    statuteKeys: ['관련법령', '참조조문'],
    linkKeys: COMMON_LINK_KEYS,
  },
  COURT: {
    source: 'COURT',
    target: 'prec',
    hasDetail: true,
    idKeys: ['판례일련번호', '판례정보일련번호', 'id', 'ID'],
    titleKeys: ['사건명'],
    docNoKeys: ['사건번호'],
    dateKeys: ['선고일자'],
    summaryKeys: ['판결요지', '판시사항'],
    sectionKeys: ['판시사항', '판결요지', '판례내용'],
    statuteKeys: ['참조조문'],
    linkKeys: COMMON_LINK_KEYS,
  },
};

const BASE_URL = 'https://www.law.go.kr/DRF';

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const squash = (key: string) => key.replace(/\s|<br\s*\/?>/gi, '');

/** 후보 키 중 처음으로 값이 있는 필드를 반환 (키의 공백·<br> 차이 무시) */
export function pickField(obj: Json, candidates: string[]): unknown {
  const entries = Object.entries(obj);
  for (const candidate of candidates) {
    const target = squash(candidate);
    const hit = entries.find(([key]) => squash(key) === target);
    if (hit && hit[1] !== null && hit[1] !== undefined && cleanText(hit[1]) !== '') return hit[1];
  }
  return undefined;
}

/** 응답 트리에서 목록 항목 배열을 찾습니다. (결과가 1건이면 배열이 아닌 객체로 오는 경우 포함) */
export function findListItems(response: unknown, config: SourceConfig): Json[] {
  const looksLikeItem = (value: unknown) =>
    isObject(value) && pickField(value, [...config.idKeys, ...config.titleKeys]) !== undefined;

  const queue: unknown[] = [response];
  while (queue.length > 0) {
    const node = queue.shift();
    if (Array.isArray(node)) {
      const items = node.filter(looksLikeItem) as Json[];
      if (items.length > 0) return items;
      queue.push(...node);
    } else if (isObject(node)) {
      if (node !== response && looksLikeItem(node)) return [node];
      queue.push(...Object.values(node));
    }
  }
  return [];
}

/** 본문 응답에서 실제 문서 객체를 찾습니다. */
export function findDetailObject(response: unknown, config: SourceConfig): Json | null {
  const queue: unknown[] = [response];
  while (queue.length > 0) {
    const node = queue.shift();
    if (isObject(node)) {
      if (pickField(node, [...config.titleKeys, ...config.summaryKeys]) !== undefined) return node;
      queue.push(...Object.values(node));
    } else if (Array.isArray(node)) {
      queue.push(...node);
    }
  }
  return null;
}

export interface RawDocument {
  source: SourceConfig['source'];
  sourceId: string;
  docNo: string;
  title: string;
  decisionDate: string | null;
  summary: string;
  /** 공식 요지 필드가 없어 본문 일부나 제목으로 대신한 요지인지 (예외 유형 판정에서 제외) */
  summaryIsExcerpt?: boolean;
  sections: { section: string; text: string }[];
  statuteRefs: string[];
  url: string | null;
}

function absoluteLink(link: unknown): string | null {
  const text = cleanText(link);
  if (!text) return null;
  const url = new URL(/^https?:\/\//.test(text) ? text : `https://www.law.go.kr${text.startsWith('/') ? '' : '/'}${text}`);
  // 목록 응답의 상세링크에는 인증값(OC)이 들어 있어 저장·노출 전에 제거
  url.searchParams.delete('OC');
  url.searchParams.delete('mobileYn');
  return url.toString();
}

/**
 * 사용자가 로그인·인증값 없이 열 수 있는 원문 주소.
 * API 응답의 상세링크(law.go.kr/DRF/...)는 OC 인증값이 있어야 열리므로 화면용으로 쓰지 않고,
 * 국가법령정보센터 공개 페이지 주소로 바꿉니다. (2026-12 확인)
 * - 조세심판원: /LSW/specialDeccInfoP.do?specialDeccSeq=일련번호&trbClsCd=360101
 * - 판례:       /LSW/precInfoP.do?precSeq=일련번호
 * - 국세청·재정경제부: 응답의 법령해석상세링크(taxlaw.nts.go.kr, 공개 페이지)
 */
export function publicUrl(source: SourceConfig['source'], sourceId: string, link: unknown): string | null {
  const id = encodeURIComponent(sourceId);
  if (source === 'TAX_TRIBUNAL') return `https://www.law.go.kr/LSW/specialDeccInfoP.do?specialDeccSeq=${id}&trbClsCd=360101`;
  if (source === 'COURT') return `https://www.law.go.kr/LSW/precInfoP.do?precSeq=${id}`;
  const absolute = absoluteLink(link);
  // 인증이 필요한 DRF 주소는 사용자에게 보여 주지 않음
  return absolute && !/law\.go\.kr\/DRF\//.test(absolute) ? absolute : null;
}

/** 목록 항목 + (선택) 본문 객체 → RawDocument */
export function normalizeDocument(
  listItem: Json,
  detail: Json | null,
  config: SourceConfig,
): RawDocument | null {
  // 본문 응답의 빈 값(예: 조세심판원 본문의 빈 청구번호)이 목록 값을 덮어쓰지 않도록 비어 있지 않은 값만 병합
  const merged: Json = { ...listItem };
  for (const [key, value] of Object.entries(detail ?? {})) {
    if (cleanText(value) !== '') merged[key] = value;
  }
  const sourceId = cleanText(pickField(merged, config.idKeys));
  const title = cleanText(pickField(merged, config.titleKeys));
  if (!sourceId || !title) return null;

  const docNo = cleanText(pickField(merged, config.docNoKeys)) || `${config.target}-${sourceId}`;
  const sections = config.sectionKeys
    .map((key) => ({ section: key, text: cleanText(pickField(merged, [key])) }))
    .filter((section) => section.text.length > 0);
  // 같은 내용이 다른 키로 중복될 때(예: 회답/회신) 한 번만 남깁니다.
  const uniqueSections = sections.filter(
    (section, index) => sections.findIndex((other) => other.text === section.text) === index,
  );

  // 요지 필드가 없으면 본문 첫 부분을 요지로 쓰되, 예외 유형 판정에는 쓰지 않도록 표시 (summaryIsExcerpt)
  // 본문도 없으면(국세청·재정경제부 등) 판단 내용이 아님을 요지에 밝힘
  const officialSummary = cleanText(pickField(merged, config.summaryKeys));
  const isInterpretation = config.source === 'NTS_INTERPRETATION' || config.source === 'MOEF_INTERPRETATION';
  const summary =
    officialSummary ||
    uniqueSections[0]?.text ||
    (isInterpretation
      ? `질의 쟁점: ${title} (회신 본문은 원문 확인 필요)`
      : `쟁점: ${title} (판단 본문은 원문 확인 필요)`);
  const statuteText = cleanText(pickField(merged, config.statuteKeys));
  const statuteRefs = extractStatuteRefs(
    `${statuteText}\n${uniqueSections.map((section) => section.text).join('\n')}`,
  );

  return {
    source: config.source,
    sourceId,
    docNo,
    title,
    decisionDate: toIsoDate(pickField(merged, config.dateKeys)),
    summary,
    summaryIsExcerpt: !officialSummary,
    sections: uniqueSections.length > 0 ? uniqueSections : [{ section: '제목', text: title }],
    statuteRefs,
    url: publicUrl(config.source, sourceId, pickField(merged, config.linkKeys)),
  };
}

/** 요청 URL에서 target 값만 추출 (오류 메시지용, 인증값은 포함하지 않음) */
function config_target(url: string): string {
  return new URL(url).searchParams.get('target') ?? '해당';
}

export interface LawGoKrClientOptions {
  oc: string;
  fetchImpl?: FetchLike;
  delayMs?: number; // 호출 간 간격 (서버 부하 방지)
  retries?: number;
  timeoutMs?: number;
}

export class LawGoKrClient {
  private readonly oc: string;
  private readonly fetchImpl: FetchLike;
  private readonly delayMs: number;
  private readonly retries: number;
  private readonly timeoutMs: number;

  constructor(options: LawGoKrClientOptions) {
    if (!options.oc) throw new Error('LAW_OC(국가법령정보 Open API 인증값)가 필요합니다.');
    this.oc = options.oc;
    this.fetchImpl = options.fetchImpl ?? (fetch as unknown as FetchLike);
    this.delayMs = options.delayMs ?? 300;
    this.retries = options.retries ?? 2;
    this.timeoutMs = options.timeoutMs ?? 15000;
  }

  private async getJson(url: string): Promise<unknown> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      if (this.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.delayMs * (attempt + 1)));
      try {
        const response = await this.fetchImpl(url, { signal: AbortSignal.timeout(this.timeoutMs) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = await response.text();
        if (/^\s*</.test(body)) {
          // JSON 대신 HTML 안내 페이지가 오는 경우: 미신청 API 접근·IP 미등록 등 권한 문제 → 재시도 없이 중단
          const notice = cleanText(body.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')).replace(/\s+/g, ' ');
          throw new LawGoKrAuthError(
            /미신청/.test(notice)
              ? `${config_target(url)} API가 신청되어 있지 않습니다. open.law.go.kr [OPEN API 신청]에서 해당 법령종류를 체크하세요.`
              : `JSON 대신 안내 페이지가 반환됨: ${notice.slice(0, 120)}`,
          );
        }
        const json = JSON.parse(body) as unknown;
        if (isObject(json) && typeof json.result === 'string' && /실패|오류|error/i.test(json.result)) {
          // 인증 실패는 재시도해도 바뀌지 않으므로 즉시 중단
          throw new LawGoKrAuthError(`${json.result} ${cleanText(json.msg)}`.trim());
        }
        return json;
      } catch (error) {
        if (error instanceof LawGoKrAuthError) throw error;
        lastError = error;
      }
    }
    throw lastError;
  }

  async search(config: SourceConfig, query: string, page = 1, display = 100): Promise<Json[]> {
    const params = new URLSearchParams({
      OC: this.oc,
      target: config.target,
      type: 'JSON',
      search: '2', // 본문 검색
      query,
      display: String(display),
      page: String(page),
    });
    const json = await this.getJson(`${BASE_URL}/lawSearch.do?${params.toString()}`);
    return findListItems(json, config);
  }

  async detail(config: SourceConfig, sourceId: string): Promise<Json | null> {
    const params = new URLSearchParams({ OC: this.oc, target: config.target, type: 'JSON', ID: sourceId });
    const json = await this.getJson(`${BASE_URL}/lawService.do?${params.toString()}`);
    return findDetailObject(json, config);
  }
}

export class LawGoKrAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LawGoKrAuthError';
  }
}
