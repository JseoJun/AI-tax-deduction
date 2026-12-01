import type { ExceptionFlag } from '../types';

/**
 * 검색 품질 평가 세트 (Track B 성능 검증용)
 * - expected: 이 상황에 답이 되는 예규 (하나라도 상위에 있으면 적중). 원문 요지를 읽고 지정함
 * - expectEmpty: 관련 예규가 지식베이스에 없어 빈 결과가 정답인 경우 (명세 7.2-9)
 */
export interface EvalCase {
  id: string;
  specialFlag: ExceptionFlag;
  specialNote: string;
  expected: string[];
  expectEmpty?: boolean;
}

export const EVAL_CASES: EvalCase[] = [
  {
    id: 'PL-1 납부유예 복직자',
    specialFlag: 'PARENTAL_LEAVE',
    specialNote: '김민수 대리 010-2345-6789 2025.3~2025.12 육아휴직 후 복직, 4대보험 납부유예',
    expected: ['조심2026소1019', '서면-2025-소득-0680[소득세과-1721]'],
  },
  {
    id: 'PL-2 건강보험 납입고지 유예',
    specialFlag: 'PARENTAL_LEAVE',
    specialNote: '육아휴직 기간 건강보험 납입고지 유예를 받은 직원',
    expected: ['조심2026소1019', '서면-2025-소득-0680[소득세과-1721]'],
  },
  {
    id: 'PL-3 대체인력',
    specialFlag: 'PARENTAL_LEAVE',
    specialNote: '육아휴직 대체인력 채용 후 기존 직원 복귀',
    expected: ['사전-2023-법규소득-0416[법규과-2576]', '조세특례제도과-366'],
  },
  {
    id: 'PL-4 복귀자 1년 이상 근무',
    specialFlag: 'PARENTAL_LEAVE',
    specialNote: '육아휴직 복귀자 공제 요건 중 1년 이상 근무 기간 계산',
    expected: ['조세특례제도과-943', '사전-2024-법규소득-0223[법규과-1542]'],
  },
  {
    id: 'PL-5 상실 후 재취득',
    specialFlag: 'PARENTAL_LEAVE',
    specialNote: '복직 직원 4대보험 상실신고 후 재취득 신고',
    expected: ['서면-2025-소득-2989[소득세과-556]'],
  },
  {
    id: 'PL-6 휴직 중 포함 여부',
    specialFlag: 'PARENTAL_LEAVE',
    specialNote: '육아휴직 중인 직원을 상시근로자에 포함하는지',
    expected: [
      '사전-2020-법령해석법인-0272[법령해석과-1464]',
      '서면-2020-법인-1079[법인세과-3361]',
      '서면-2025-소득-0680[소득세과-1721]',
      '조심2026소1019',
    ],
  },
  {
    id: 'PL-7 비고 없음',
    specialFlag: 'PARENTAL_LEAVE',
    specialNote: '',
    expected: [
      '조심2026소1019',
      '서면-2025-소득-0680[소득세과-1721]',
      '사전-2020-법령해석법인-0272[법령해석과-1464]',
      '서면-2020-법인-1079[법인세과-3361]',
    ],
  },
  {
    id: 'PT-1 육아기 단축',
    specialFlag: 'PART_TIME_PRO_RATA',
    specialNote: '육아기 근로시간 단축 근무자',
    expected: ['사전-2025-법규소득-0773[법규과-2651]'],
  },
  {
    id: 'PT-2 주 20시간 단시간',
    specialFlag: 'PART_TIME_PRO_RATA',
    specialNote: '주 20시간 근무하는 단시간근로자',
    expected: ['사전-2025-법규소득-0773[법규과-2651]'],
  },
  {
    id: 'BS-1 흡수합병',
    specialFlag: 'BUSINESS_SUCCESSION',
    specialNote: '흡수합병으로 피합병법인 직원 승계',
    expected: [
      '조심2025서1531',
      '조심2019서0354',
      '서면-2023-법인-3297[법인세과-0726]',
      '서면-2022-법규법인-0589[법규과-361]',
      '조세특례제도과-30',
      '2022두53921',
      '서울고등법원-2021-누-49927',
    ],
  },
  {
    id: 'BS-7 합병 승계 상시근로자 수 (대법원)',
    specialFlag: 'BUSINESS_SUCCESSION',
    specialNote: '합병법인이 피합병법인 세액공제를 승계할 때 승계한 상시근로자 수 의미',
    expected: ['2022두53921', '서면-2023-법인-3297[법인세과-0726]', '조심2025서1531'],
  },
  {
    id: 'BS-2 개인사업자 법인전환',
    specialFlag: 'BUSINESS_SUCCESSION',
    specialNote: '개인사업자가 포괄양수도로 법인전환하며 직원 전원 승계',
    expected: [
      '사전-2022-법규소득-1052[법규과-2577]',
      '사전-2022-법규법인-1053[법규과-2414]',
      '사전-2022-법규소득-0706[법규과-2374]',
      '조세정책과-1837[법규과-2374]',
      '서면-2019-법인-3499[법인세과-3270]',
      '사전-2020-법령해석소득-0057[법령해석과-1952]',
      '서면법규과-599',
    ],
  },
  {
    id: 'BS-3 법인전환 후 인원 감소',
    specialFlag: 'BUSINESS_SUCCESSION',
    specialNote: '법인전환 다음 해 상시근로자 수 감소, 추가납부',
    expected: ['사전-2022-법규법인-1190[법규과-2498]', '법인세과-766'],
  },
  {
    id: 'BS-4 회사 분할',
    specialFlag: 'BUSINESS_SUCCESSION',
    specialNote: '회사 분할로 분할신설법인에 직원 이전',
    expected: [
      '서면-2020-법인-3242[법인세과-3785]',
      '서면-2020-법인-2824[법인세과-3057]',
      '서면-2024-법규법인-2856[법규과-2860]',
      '법인세과-120',
      '법인세과-442',
    ],
  },
  {
    id: 'BS-5 사업양수 잔여공제',
    specialFlag: 'BUSINESS_SUCCESSION',
    specialNote: '사업양수로 기존 사업 인수, 남은 공제기간 승계 가능 여부',
    expected: ['사전-2023-법규법인-0149[법규과-1684]', '사전-2021-법령해석법인-0432[법령해석과-1671]'],
  },
  {
    id: 'BS-6 폐업 후 양수 개업',
    specialFlag: 'BUSINESS_SUCCESSION',
    specialNote: '사업장 폐업 후 같은 업종을 사업양수로 개업',
    expected: ['사전-2020-법령해석소득-0039[법령해석과-1258]'],
  },
  {
    id: 'RH-1 재입사',
    specialFlag: 'REHIRED_SAME_YEAR',
    specialNote: '3월 퇴사 후 9월 재입사',
    expected: [],
    expectEmpty: true,
  },
  {
    id: 'RH-2 같은 해 재고용',
    specialFlag: 'REHIRED_SAME_YEAR',
    specialNote: '계약만료 퇴사 후 같은 해 재고용',
    expected: [],
    expectEmpty: true,
  },
];
