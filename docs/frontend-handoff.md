# 프론트엔드 핸드오프 (Team 2)

최종 갱신: `feat/ui-manual-judgment` 브랜치 (main `f2196b0` 기준)

이 문서는 **프론트엔드(Team 2)가 무엇을 만들었고, 다른 팀에서 무엇을 받아야 하는지**를 정리한 것입니다.
화면 코드는 `src/components/dashboard/` 아래에 있으며, 아래 4절의 파일 외에는 수정하지 않았습니다.
(예외: 이번 작업에서 `next.config.ts` 의 `allowedDevOrigins` 1줄 추가)

## 1. 화면 구조 (탭 8개)

| 탭 | 컴포넌트 | 역할 |
| --- | --- | --- |
| 회사 정보 | `company-profile-form.tsx` | 지역·규모·과세연도·산출세액·감면률·적용 공제 입력 (localStorage 저장) |
| 엑셀 업로드 | `excel-upload-panel.tsx` | 로컬 파싱 → `/api/map-columns`로 **열 이름만** 전송 → 매핑 확정 |
| 직원 명부 | `employee-roster.tsx` | 판정 결과 표, 검색·필터, NEEDS_REVIEW → 예규 Drawer, 수동 포함/제외 배지 |
| 산출 결과 | `credit-result-panel.tsx` | 엔진 결과 표시 + 규칙 테이블 Modal(조회·편집) |
| 시뮬레이션 | `simulation-panel.tsx` | 채용/퇴사 인원 증감에 따른 재계산 결과 비교 |
| 법령·중복 점검 | `compliance-panel.tsx` | 중복 혜택 체크리스트 + 감면 비교 + 특수 케이스 예규 검색 |
| 명부 변화 | `roster-diff-panel.tsx` | 직전 명부와 비교, 공제액 차이 |
| 사후관리 | `post-care-panel.tsx` | 감원 시 손실 추정, 12/24개월 확인 타임라인 |

공통 요소: `ui-bits.tsx`(포맷·`▲ 법령 원문 검수 필요` 배너), `app-error-boundary.tsx`(앱 전체 오류 경계),
`use-precedents.ts`(예규 검색 상태 훅), `precedent-result.tsx`(결과 표시 공용), `precedent-url.ts`(원문 URL 검증),
`mapping-validation.ts`(열 매핑 검증 순수 함수).

## 2. 이번 브랜치에서 한 일 (4개)

| # | 작업 | 핵심 파일 | 상태 |
| --- | --- | --- | --- |
| 1 | NEEDS_REVIEW 직원 **포함/제외 수동 판단** + 즉시 재계산 | `manual-decisions.ts`, `precedent-drawer.tsx`, `employee-roster.tsx`, `gongje-radar-app.tsx` | 완료 |
| 2 | **규칙 테이블 편집 + isVerified 토글** + 즉시 재계산 | `rule-overrides.ts`, `rule-table-dialog.tsx`, `credit-result-panel.tsx` | 완료 |
| 3 | 예규 **원문 링크**(`원문 보기`) 표시 | `precedent-url.ts`, `precedent-result.tsx`, `api-client.ts` | **프론트 완료 / 서버 필드 대기** (4절 3번) |
| 4 | `127.0.0.1:3000` 접속 시 버튼 무반응 **수정** | `next.config.ts` (`allowedDevOrigins: ['127.0.0.1']`) | 완료 |

설계 원칙(중요):

- 세액 계산은 **기존 엔진 호출 결과만** 사용합니다. 프론트는 금액을 계산하지 않습니다.
  - 포함 판단 → `specialFlag` 를 `'NONE'` 으로 바꾼 **직원 목록**을 엔진에 전달
  - 제외 판단 → 해당 직원을 목록에서 제거
  - 규칙 편집 → 수정된 `TaxRuleTable` 을 엔진에 전달
- 저장 위치: `localStorage`
  - `gongje-radar:manual-decisions:v1` (판단 시각·근거 예규 docId 포함)
  - `gongje-radar:rule-overrides:v1` (`과세연도|지역|규모` 키)
- 규칙표 우선순위: **세무사 수정값 → `findRule()` 기본 데이터 → `DEFAULT_RULE`(fallback)**
- `isVerified === false` 이면 어느 경로로 계산해도 화면에 `▲ 법령 원문 검수 필요` 가 유지됩니다.

## 3. 프론트가 의존하는 인터페이스 (시그니처만 유지해 주세요)

```ts
// src/lib/rules/calculateCredits.ts (Track A / Team 3)
calculateCredits(company, employees, rule): CalculationResult
simulateCredits(company, employees, rule, simulation): SimulationResponse
buildDecreaseImpacts(result, rule): DecreaseImpactRow[]
buildCheckTimeline(employees, year): CheckTimelineItem[]

// src/lib/rules/postCare.ts
buildRosterDiff(previous | null, current): RosterDiffItem[]

// src/lib/excel.ts
parseEmployeeExcel(file): Promise<ParsedSheet>
buildEmployeesFromRows(rows, mapping): { employees, warnings }

// src/lib/storage.ts
loadCompanyProfile / saveCompanyProfile / loadEmployees / saveEmployees
loadPreviousRoster / savePreviousRoster / clearStorage

// src/lib/api-client.ts
mapColumns(headers): Promise<{ source, mapping, confidence }>
searchPrecedents(request): Promise<{ exceptionReason, precedents[] }>   // precedents[].url 은 옵션
```

## 4. 다른 팀에 요청하는 것

### 1) ✅ 완료 확인 — 규칙 테이블 수치 (Team 1 / Track A)

`src/data/defaultRules.ts` 가 **청년 7,000,000 / 16,000,000 / 17,000,000**, **일반 4,000,000 / 9,000,000 / 10,000,000**
으로 갱신되어 표준 시나리오(청년 6 + 일반 2)에서 **50,000,000 / 114,000,000 / 122,000,000 (합계 286,000,000)** 이 나옵니다. 확인했습니다.

추가로 필요한 규칙표: 과세연도 2024·2025, 수도권, 중견기업 조합.
없는 조합은 화면이 기본 규칙으로 계산하고 **“선택한 조건에 맞는 규칙 테이블이 없습니다”** 경고를 표시합니다.
(이 상태에서 세무사가 Modal 에서 값을 직접 수정·저장할 수 있습니다.)

### 2) ⏳ Team 1 — `ComplianceAndPostCare` 생산자

`src/schemas/index.ts` 에 타입만 있고 값을 만드는 코드가 없습니다.
`compliance-panel.tsx` 는 `compliance?: ComplianceAndPostCare` prop 을 받을 준비가 되어 있습니다.
(없으면 `rule.smeReductionVerified` / `smeReductionCapBase` / `smeReductionPenaltyPerWorker` 기반 체크리스트로 대체 표시)
특히 `duplicateWarnings`(중복 적용 배제), `minimumTaxNotice`(최저한세) 값을 주면 그대로 표시됩니다.

### 3) ⏳ Team 4 — 예규 원문 `url` 필드 (프론트는 이미 대응 완료)

현재 상태:

- ✅ 코퍼스 데이터에는 URL 이 이미 있습니다: `src/lib/rag/corpus/precedentsCorpus.json` 의 `docs[].url` (37건 전부 존재, `law.go.kr` / `taxlaw.nts.go.kr`)
- ✅ `CorpusDoc.url: string | null` 타입도 정의되어 있습니다 (`src/lib/rag/types.ts`)
- ❌ 그러나 **API 응답까지 전달되지 않습니다.** 아래 3곳이 비어 있습니다.

필요한 변경(2개 파일):

```ts
// (1) src/schemas/index.ts — PrecedentItem
export interface PrecedentItem {
  docId: string;
  title: string;
  summary: string;
  relevanceScore: number;
  citation: string;
  url?: string | null;          // ← 추가
}

// (2) src/schemas/index.ts — RagPrecedentResponseSchema
z.object({
  docId: z.string().min(3),
  title: z.string().min(2),
  summary: z.string().min(10),
  relevanceScore: z.number().min(0).max(1),
  citation: z.string().min(3),
  url: z.string().nullable().optional(),   // ← 추가
})

// (3) src/lib/rag/extract.ts — toPrecedentItem()
return {
  docId: result.doc.docId,
  title: result.doc.title,
  summary: summary ?? fallbackSummary(result),
  relevanceScore: result.relevanceScore,
  citation: buildCitation(result),
  url: result.doc.url ?? null,   // ← 추가
};
```

프론트는 이 3줄이 들어오는 즉시 **「원문 보기」** 링크를 표시합니다(코드 수정 불필요).
`url` 이 없거나 `http(s)` 가 아니면 링크를 표시하지 않고, “원문 링크는 예규 API 가 url 을 제공하면 자동으로 표시됩니다. (현재 미연동)” 안내만 보입니다.
※ 검증: 위 3곳을 임시로 패치해 실제 응답에 URL 이 실릴 때 링크 3건이 정상 표시되는 것을 확인한 뒤 원복했습니다.

### 4) ✅ 해결됨 — `127.0.0.1` 하이드레이션 (공통)

`next.config.ts` 에 `allowedDevOrigins: ['127.0.0.1']` 를 추가했습니다. (와일드카드·보안 설정 변경 없음)
`http://localhost:3000` 과 `http://127.0.0.1:3000` 모두에서 탭 전환·예규 검색·포함/제외·규칙 저장이 동작하고,
dev 서버 로그에 `Blocked cross-origin request` 가 더 이상 나타나지 않습니다.

### 5) Team 4 — API 계약 유지

- `/api/map-columns`: `{ source, mapping, confidence }` (`source` 는 `AI` | `KEYWORD_FALLBACK`)
- `/api/rag/precedents`: `{ exceptionReason, precedents[] }` (최대 3건, `relevanceScore` 0~1, `url` 은 옵션)
- 프론트는 Zod 로 응답을 검증하며, 형식이 다르면 “응답 형식이 예상과 다릅니다” 오류를 표시합니다.

## 5. 프론트 정책 체크리스트 (수정 시 확인)

- 세액·자격 계산은 **엔진 호출 결과만** 표시합니다. 컴포넌트에서 금액을 계산하지 않습니다.
- AI/RAG 는 **포함/제외를 대신 판단하지 않습니다.** 세무사가 버튼을 눌러야만 기록됩니다.
- 원문 URL 은 **API 가 준 실제 값만** 사용하고, `http(s)` 이외 스킴은 모두 버립니다. (`precedent-url.ts`)
- 금액을 보여주는 모든 화면에 `▲ 법령 원문 검수 필요`(조건부)가 있어야 합니다.
- “확정/보장/추천/절세” 같은 단정·권유 표현을 쓰지 않습니다. (판단은 세무사)
- 직원 개인정보·엑셀 원본은 서버로 보내지 않습니다. (열 이름·특이사항만 전송)
- 엑셀 업로드 후에는 `localStorage` 의 `gongje-radar:employees:v1` 에만 저장합니다.

## 6. 로컬 확인 방법

```bash
npm run dev          # http://localhost:3000  또는  http://127.0.0.1:3000 (둘 다 정상)
npm run typecheck
npm run lint
npm run test         # 101건
npm run build
```

데모: `http://localhost:3000/?demo=1&tab=result` (27명 샘플)

수동 확인 시나리오:

1. `?demo=1&tab=roster` → “검토 필요” 행 **예규 검토** → Drawer 에서 사례 확인 → **포함 / 제외** → 상단 금액 즉시 변경
2. `?demo=1&tab=result` → **규칙 테이블 보기 / 수정** → 금액 수정 → **저장하고 다시 계산** → 금액 변경, `▲ 법령 원문 검수 필요` 유지
3. 같은 Modal 에서 `isVerified` 를 끄고 켜서 경고 표시 변화 확인
4. `?demo=1&tab=upload` → .xlsx 업로드 → 매핑 표 확인 → 명부 생성
5. 엑셀을 한 번 더 업로드 → **명부 변화** 탭에서 변동·공제액 차이 확인
6. 회사 정보에서 과세연도 2024 선택 → “규칙 테이블 없음” 경고 확인 (이 상태에서도 Modal 편집·저장 가능)