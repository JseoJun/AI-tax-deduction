'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiRequestError, searchPrecedents } from '@/lib/api-client';
import type { CompanyProfile, EmployeeRecord } from '@/schemas';
import type { PrecedentSearchResult } from '@/lib/api-client';

interface PrecedentState {
  key: string | null;
  data: PrecedentSearchResult | null;
  error: string | null;
}

/**
 * 韸轨垬 旒€鞚挫姢 歆侅洂 1氇呾棎 雽€頃?鞓堦窚 瓴€靸?靸來儨 頉?
 *
 * - API 順胳稖鞚€ `/api/rag/precedents` 毵?靷毄頃╇媹雼? (斓滌 韺愳爼鞚€ 頃橃 鞎婌潓)
 * - 歆侅洂 鞝曤炒 欷?靹滊矂搿?氤措偞電?臧掛潃 specialFlag / specialNote / targetYear / companySize 肟愳瀰雼堧嫟.
 * - reload() 搿?臧欖潃 歆侅洂鞚?雼れ嫓 瓴€靸夗暊 靾?鞛堨姷雼堧嫟. (鞚挫爠 甑槃鞚?'雼れ嫓 瓴€靸? 氍措彊鞛?氩勱犯 靾橃爼)
 * - 瓴瓣臣電?鞖旍箔 韨?employee+flag+year+nonce)鞕€ 頃粯 氤搓磤頃? 臁瓣贝鞚?氚旊€岆姅 歃夓嫓 頇旊┐鞐愳劀
 *   鞚挫爠 瓴瓣臣臧€ 靷澕歆€霃勲 頃╇媹雼? (effect 鞎堨棎靹?霃欔赴 setState 毳?頃橃 鞎婈赴 鞙勴暔)
 */
export function usePrecedents({
  employee,
  company,
  enabled = true,
}: {
  employee: EmployeeRecord | null;
  company: CompanyProfile;
  enabled?: boolean;
}) {
  const [state, setState] = useState<PrecedentState>({ key: null, data: null, error: null });
  const [nonce, setNonce] = useState(0);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  const request = useMemo(() => {
    if (!enabled || !employee || employee.specialFlag === 'NONE') return null;
    return {
      key: [employee.employeeId, employee.specialFlag, employee.specialNote ?? '', company.targetYear, company.size, nonce].join(
        '|',
      ),
      body: {
        specialFlag: employee.specialFlag,
        ...(employee.specialNote ? { specialNote: employee.specialNote } : {}),
        targetYear: company.targetYear,
        companySize: company.size,
      },
    };
  }, [enabled, employee, company.targetYear, company.size, nonce]);

  useEffect(() => {
    if (!request) return;

    const controller = new AbortController();
    let active = true;
    const { key, body } = request;

    searchPrecedents(body, { signal: controller.signal })
      .then((response) => {
        if (!active) return;
        setState({ key, data: response, error: null });
      })
      .catch((caught: unknown) => {
        if (!active) return;
        if (caught instanceof DOMException && caught.name === 'AbortError') return;
        setState({
          key,
          data: null,
          error:
            caught instanceof ApiRequestError
              ? caught.message
              : '鞓堦窚 瓴€靸?欷?鞎?靾?鞐嗠姅 鞓る臧€ 氚滌儩頄堨姷雼堧嫟.',
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [request]);

  const isCurrent = request != null && state.key === request.key;

  return {
    data: isCurrent ? state.data : null,
    error: isCurrent ? state.error : null,
    loading: request != null && !isCurrent,
    reload,
  };
}