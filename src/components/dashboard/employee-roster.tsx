'use client';

import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { EmployeeJudgment, EmployeeRecord } from '@/schemas';
import type { ManualDecisionMap } from './manual-decisions';
import { formatCount, SectionHeading, WarningBanner } from './ui-bits';

const CATEGORY_LABEL: Record<EmployeeJudgment['category'], string> = {
  YOUTH_PREFERRED: '청년',
  GENERAL: '일반',
  EXCLUDED: '제외',
  NEEDS_REVIEW: '검토 필요',
};

const CATEGORY_VARIANT: Record<
  EmployeeJudgment['category'],
  'default' | 'secondary' | 'outline' | 'destructive'
> = {
  YOUTH_PREFERRED: 'default',
  GENERAL: 'secondary',
  EXCLUDED: 'outline',
  NEEDS_REVIEW: 'destructive',
};

const CONTRACT_LABEL: Record<EmployeeRecord['contractType'], string> = {
  regular: '정규직',
  over_1y: '1년 이상 계약',
  under_1y: '1년 미만 계약',
  short_time_under_60h: '단시간(60h 미만)',
};

const SPECIAL_LABEL: Record<EmployeeRecord['specialFlag'], string> = {
  NONE: '-',
  PARENTAL_LEAVE: '육아휴직',
  PART_TIME_PRO_RATA: '단시간 비례',
  BUSINESS_SUCCESSION: '고용승계',
  REHIRED_SAME_YEAR: '연내 재입사',
};

type FilterKey = 'ALL' | EmployeeJudgment['category'];

export function EmployeeRoster({
  employees,
  judgments,
  importWarnings = [],
  manualDecisions = {},
  onSearchPrecedent,
}: {
  employees: EmployeeRecord[];
  judgments: EmployeeJudgment[];
  /** 엑셀 업로드 직후 넘어온 행 단위 경고 (건너뛴 행 등) */
  importWarnings?: string[];
  /** 세무사가 저장한 포함/제외 판단 */
  manualDecisions?: ManualDecisionMap;
  onSearchPrecedent: (employee: EmployeeRecord) => void;
}) {
  const [filter, setFilter] = useState<FilterKey>('ALL');
  const [query, setQuery] = useState('');

  const judgmentById = useMemo(() => {
    const map = new Map<string, EmployeeJudgment>();
    judgments.forEach((judgment) => map.set(judgment.employeeId, judgment));
    return map;
  }, [judgments]);

  const counts = useMemo(() => {
    const base: Record<FilterKey, number> = {
      ALL: employees.length,
      YOUTH_PREFERRED: 0,
      GENERAL: 0,
      EXCLUDED: 0,
      NEEDS_REVIEW: 0,
    };
    judgments.forEach((judgment) => {
      base[judgment.category] += 1;
    });
    return base;
  }, [employees.length, judgments]);

  const normalizedQuery = query.trim().toLowerCase();

  const visible = employees.filter((employee) => {
    if (filter !== 'ALL' && judgmentById.get(employee.employeeId)?.category !== filter) {
      return false;
    }
    if (normalizedQuery === '') return true;
    return (
      employee.name.toLowerCase().includes(normalizedQuery) ||
      employee.employeeId.toLowerCase().includes(normalizedQuery)
    );
  });

  return (
    <div className="space-y-3">
      <SectionHeading
        title="직원 명부"
        description={`총 ${formatCount(employees.length)} · 청년 ${counts.YOUTH_PREFERRED}명 · 일반 ${counts.GENERAL}명 · 제외 ${counts.EXCLUDED}명 · 검토 필요 ${counts.NEEDS_REVIEW}명`}
      />

      {importWarnings.length > 0 ? (
        <WarningBanner title={`엑셀에서 확인이 필요한 행 ${importWarnings.length}건`}>
          <ul className="list-inside list-disc space-y-0.5">
            {importWarnings.slice(0, 5).map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
            {importWarnings.length > 5 ? (
              <li>… 외 {importWarnings.length - 5}건</li>
            ) : null}
          </ul>
          <p>해당 행은 명부에서 제외되었습니다. 엑셀 원본을 수정한 뒤 다시 업로드하세요.</p>
        </WarningBanner>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-7"
            placeholder="성명 또는 사번 검색"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="성명 또는 사번 검색"
          />
        </div>
        <span className="text-xs text-muted-foreground">
          {formatCount(visible.length)} 표시 중
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ['ALL', '전체'],
            ['YOUTH_PREFERRED', '청년'],
            ['GENERAL', '일반'],
            ['EXCLUDED', '제외'],
            ['NEEDS_REVIEW', '검토 필요'],
          ] as [FilterKey, string][]
        ).map(([key, label]) => (
          <Button
            key={key}
            size="sm"
            variant={filter === key ? 'default' : 'outline'}
            onClick={() => setFilter(key)}
          >
            {label}
            <span className="ml-1 text-xs opacity-70">{counts[key]}</span>
          </Button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>사번</TableHead>
              <TableHead>성명</TableHead>
              <TableHead>입사일</TableHead>
              <TableHead>퇴사일</TableHead>
              <TableHead>계약형태</TableHead>
              <TableHead>특이사항</TableHead>
              <TableHead>판정</TableHead>
              <TableHead className="min-w-56">판정 사유</TableHead>
              <TableHead className="w-24" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((employee) => {
              const judgment = judgmentById.get(employee.employeeId);
              const manualEntry = manualDecisions[employee.employeeId];
              const isSpecialCase = employee.specialFlag !== 'NONE' || judgment?.category === 'NEEDS_REVIEW';
              return (
                <TableRow key={employee.employeeId}>
                  <TableCell className="font-mono text-xs">{employee.employeeId}</TableCell>
                  <TableCell className="font-medium">{employee.name}</TableCell>
                  <TableCell className="tabular-nums">{employee.hireDate}</TableCell>
                  <TableCell className="tabular-nums">{employee.resignDate ?? '-'}</TableCell>
                  <TableCell className="text-xs">
                    {CONTRACT_LABEL[employee.contractType]}
                    {employee.isExecutive ? (
                      <Badge variant="outline" className="ml-1">
                        임원
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-xs">
                    {SPECIAL_LABEL[employee.specialFlag]}
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-wrap items-center gap-1">
                      {judgment ? (
                        <Badge variant={CATEGORY_VARIANT[judgment.category]}>
                          {CATEGORY_LABEL[judgment.category]}
                        </Badge>
                      ) : null}
                      {manualEntry ? (
                        <Badge variant={manualEntry.decision === 'INCLUDE' ? 'default' : 'secondary'}>
                          {manualEntry.decision === 'INCLUDE' ? '포함(수동)' : '제외(수동)'}
                        </Badge>
                      ) : null}
                      {!judgment && !manualEntry ? '-' : null}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-normal text-xs text-muted-foreground">
                    {manualEntry
                      ? `${manualEntry.decision === 'INCLUDE' ? '세무사 판단: 포함' : '세무사 판단: 제외'}${
                          manualEntry.decidedAt
                            ? ` (${new Date(manualEntry.decidedAt).toLocaleDateString('ko-KR')})`
                            : ''
                        }${judgment?.reason ? ` · ${judgment.reason}` : ''}`
                      : (judgment?.reason ?? '-')}
                  </TableCell>
                  <TableCell>
                    {isSpecialCase ? (
                      <Button size="xs" variant="outline" onClick={() => onSearchPrecedent(employee)}>
                        <Search />
                        {manualEntry ? '판단 변경' : '예규 검토'}
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {visible.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">
          이 조건에 해당하는 직원이 없습니다.
        </p>
      ) : null}
    </div>
  );
}