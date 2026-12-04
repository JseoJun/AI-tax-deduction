'use client';

import { useState } from 'react';
import { FileText, RotateCcw, Save } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { TaxRuleTable } from '@/schemas';
import { ruleKeyOf } from './rule-overrides';
import { InfoRow, VerificationNotice, WarningBanner, formatWon } from './ui-bits';

const REGION_LABEL: Record<TaxRuleTable['region'], string> = {
  capital: '수도권',
  non_capital: '비수도권',
};

const SIZE_LABEL: Record<TaxRuleTable['companySize'], string> = {
  sme: '중소기업',
  middle: '중견기업',
};

const YEAR_LABELS = ['1년차', '2년차', '3년차'] as const;
const AMOUNT_PATTERN = /^\d+$/;

/**
 * 규칙 테이블(Rule Table) 조회 + 수정 Modal.
 *
 * - 1인당 공제 단가(청년/그 외 × 1·2·3년차)를 직접 수정할 수 있습니다.
 * - `isVerified`(법령 원문 검수 완료) 토글도 여기서 바꿉니다.
 * - 값은 상위 컴포넌트가 localStorage 에 저장하고, 저장된 규칙표를 엔진에 그대로 넘겨
 *   금액을 다시 계산합니다. (이 컴포넌트에서 세액을 계산하지 않습니다.)
 */
export function RuleTableDialog({
  open,
  onOpenChange,
  rule,
  isOverridden = false,
  isFallback = false,
  onSave,
  onResetToDefault,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rule: TaxRuleTable;
  /** 세무사가 저장한 수정값을 쓰고 있는지 */
  isOverridden?: boolean;
  /** 이 조합의 기본 규칙표가 없어 fallback 으로 계산 중인지 */
  isFallback?: boolean;
  onSave: (next: TaxRuleTable) => void;
  onResetToDefault?: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        {/* 열릴 때마다 현재 규칙표로 새로 초기화되도록 key 를 줍니다. */}
        <RuleTableEditor
          key={`${ruleKeyOf(rule)}-${String(open)}`}
          rule={rule}
          isOverridden={isOverridden}
          isFallback={isFallback}
          onSave={onSave}
          onResetToDefault={onResetToDefault}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function RuleTableEditor({
  rule,
  isOverridden,
  isFallback,
  onSave,
  onResetToDefault,
  onClose,
}: {
  rule: TaxRuleTable;
  isOverridden: boolean;
  isFallback: boolean;
  onSave: (next: TaxRuleTable) => void;
  onResetToDefault?: () => void;
  onClose: () => void;
}) {
  const [youthValues, setYouthValues] = useState<string[]>(() =>
    rule.youthCredit.map((value) => String(value)),
  );
  const [regularValues, setRegularValues] = useState<string[]>(() =>
    rule.regularCredit.map((value) => String(value)),
  );
  const [isVerified, setIsVerified] = useState(rule.isVerified);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const amountsValid = [...youthValues, ...regularValues].every((value) =>
    AMOUNT_PATTERN.test(value.trim()),
  );

  const toNumbers = (values: string[]): [number, number, number] => [
    Number(values[0]),
    Number(values[1]),
    Number(values[2]),
  ];

  function updateValue(
    kind: 'youth' | 'regular',
    index: number,
    raw: string,
  ) {
    const digits = raw.replace(/[^\d]/g, '');
    setDirty(true);
    setError(null);
    if (kind === 'youth') {
      setYouthValues((prev) => prev.map((value, i) => (i === index ? digits : value)));
    } else {
      setRegularValues((prev) => prev.map((value, i) => (i === index ? digits : value)));
    }
  }

  function handleSave() {
    if (!amountsValid) {
      setError('금액은 0 이상의 정수(원)로 입력하세요. 빈 칸이 있으면 저장할 수 없습니다.');
      return;
    }
    if (isVerified && !rule.isVerified) {
      // 검수 완료로 새로 바꾸는 경우에만 확인을 한 번 받습니다.
      const confirmed =
        typeof window === 'undefined' ||
        window.confirm(
          '법령 원문과 대조를 마쳤습니까?\n\n검수 완료로 표시하면 화면의 "▲ 법령 원문 검수 필요" 경고가 사라집니다.\n이 표시에 대한 책임은 검수한 세무사에게 있습니다.',
        );
      if (!confirmed) return;
    }

    onSave({
      ...rule,
      youthCredit: toNumbers(youthValues),
      regularCredit: toNumbers(regularValues),
      isVerified,
    });
    onClose();
  }

  const rows = YEAR_LABELS.map((label, index) => ({ label, index }));

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex flex-wrap items-center gap-2">
          <FileText className="size-4 text-muted-foreground" />
          규칙 테이블 (Rule Table)
          {isOverridden ? <Badge variant="secondary">세무사 수정값 적용 중</Badge> : null}
          <Badge variant={isVerified ? 'default' : 'destructive'}>
            {isVerified ? '검수 완료' : '검수 필요'}
          </Badge>
        </DialogTitle>
        <DialogDescription>
          1인당 공제 단가를 수정하고 저장하면, 기존 계산 엔진이 이 값으로 금액을 다시 계산합니다.
          (이 화면에서 세액을 직접 계산하지 않습니다.)
        </DialogDescription>
      </DialogHeader>

      <VerificationNotice
        isVerified={isVerified}
        note={rule.verificationNote ?? '아직 법령 원문 대조가 끝나지 않은 값입니다.'}
      />

      {isFallback ? (
        <WarningBanner title="이 조건의 기본 규칙표가 없습니다" tone="info">
          <p>
            {rule.year}년 · {REGION_LABEL[rule.region]} · {SIZE_LABEL[rule.companySize]} 기준 기본
            규칙표로 표시 중입니다. 저장하면 지금 선택한 연도·지역·규모 조합의 값으로 저장됩니다.
          </p>
        </WarningBanner>
      ) : null}

      <div className="rounded-lg bg-muted/40 px-3 py-1.5">
        <InfoRow label="과세연도">{rule.year}년</InfoRow>
        <InfoRow label="지역">{REGION_LABEL[rule.region]}</InfoRow>
        <InfoRow label="기업 규모">{SIZE_LABEL[rule.companySize]}</InfoRow>
        <InfoRow label="근거 법령">{rule.legalBasis}</InfoRow>
        <InfoRow label="필요 서류">{rule.requiredDocs.join(', ')}</InfoRow>
      </div>

      <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>구분</TableHead>
              {rows.map((row) => (
                <TableHead key={row.label} className="text-right">
                  {row.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell className="font-medium">청년 등 1인당</TableCell>
              {rows.map((row) => (
                <TableCell key={`youth-${row.label}`} className="text-right">
                  <Input
                    className="w-28 text-right tabular-nums"
                    inputMode="numeric"
                    aria-label={`청년 ${row.label} 금액`}
                    value={youthValues[row.index]}
                    onChange={(event) => updateValue('youth', row.index, event.target.value)}
                  />
                </TableCell>
              ))}
            </TableRow>
            <TableRow>
              <TableCell className="font-medium">그 외 1인당</TableCell>
              {rows.map((row) => (
                <TableCell key={`regular-${row.label}`} className="text-right">
                  <Input
                    className="w-28 text-right tabular-nums"
                    inputMode="numeric"
                    aria-label={`그 외 ${row.label} 금액`}
                    value={regularValues[row.index]}
                    onChange={(event) => updateValue('regular', row.index, event.target.value)}
                  />
                </TableCell>
              ))}
            </TableRow>
          </TableBody>
        </Table>
      </div>
      <p className="text-[0.7rem] text-muted-foreground">
        입력 단위는 <b>원</b>입니다. (예: 700만원 → <code>7000000</code>)
      </p>

      <div className="space-y-2 rounded-lg border border-border px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold">법령 원문 검수 상태</p>
            <p className="mt-0.5 text-[0.7rem] leading-relaxed text-muted-foreground">
              법령 원문과 대조를 마친 뒤에만 검수 완료로 바꿔 주세요. 끄면 모든 화면에
              ‘{`▲ 법령 원문 검수 필요`}’ 경고가 다시 표시됩니다.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant={isVerified ? 'default' : 'outline'}
            aria-pressed={isVerified}
            onClick={() => {
              setIsVerified((prev) => !prev);
              setDirty(true);
            }}
          >
            {isVerified ? '검수 완료' : '검수 필요'}
          </Button>
        </div>
      </div>

      <div className="rounded-lg border border-border px-3 py-1.5">
        <p className="py-1 text-xs font-semibold">
          중소기업특별세액감면 연계 값 (읽기 전용)
          {!rule.smeReductionVerified ? (
            <span className="ml-1 font-normal text-amber-600 dark:text-amber-400">(검수 필요)</span>
          ) : null}
        </p>
        <InfoRow label="감면 한도 기준액">{formatWon(rule.smeReductionCapBase)}</InfoRow>
        <InfoRow label="1인당 감면 조정액">
          {formatWon(rule.smeReductionPenaltyPerWorker)}
        </InfoRow>
      </div>

      {error ? (
        <WarningBanner title="저장할 수 없습니다" tone="danger">
          <p>{error}</p>
        </WarningBanner>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {onResetToDefault && isOverridden ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                onResetToDefault();
                onClose();
              }}
            >
              <RotateCcw />
              수정값 삭제 (기본값으로)
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {dirty ? (
            <span className="text-[0.7rem] text-amber-600 dark:text-amber-400">
              저장하지 않은 변경 사항이 있습니다
            </span>
          ) : null}
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            닫기
          </Button>
          <Button type="button" size="sm" onClick={handleSave} disabled={!amountsValid}>
            <Save />
            저장하고 다시 계산
          </Button>
        </div>
      </div>

      <p className="text-[0.7rem] leading-relaxed text-muted-foreground">
        ※ 실제 적용 단가·한도는 조특법 제29조의8 및 시행령 제26조의8 원문과 대조해 확정해야 합니다.
      </p>
    </>
  );
}