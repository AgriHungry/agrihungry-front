/**
 * 예측(I-4) 구역의 상태를 화면 문구·차트에 그릴 점으로 바꾼다 (SCRUM-48).
 * 상태 구분은 BE docs/price/price-read-api.md 8.1~8.3을 따른다. Vue·브라우저 의존 없는 순수 함수.
 * 문구는 이 파일에서만 나오며 서버의 detail·title 원문을 쓰지 않는다.
 */
import { describeApiError } from '../../api/errorPresentation.js'
import { isApiError } from '../../api/ApiError.js'
import { formatDate, isPriceValue } from './priceFormat.js'

/** 예측 서비스 사용 불가: 503 PRICE_API_UNAVAILABLE (BE 8.1). 그 밖의 503은 일시 장애로 본다. */
export function isPredictionUnavailable(error) {
  return isApiError(error) && error.status === 503 && error.code === 'PRICE_API_UNAVAILABLE'
}

const view = (kind, title = '', message = '', extra = {}) => ({
  kind,
  title,
  message,
  retryable: false,
  points: [],
  ...extra,
})

/**
 * @param {{ status: string, data: any, error: any }} section usePriceExplorer의 prediction 구역
 * @param {{ series: null | { unit?: string, currency?: string }, seriesStatus: string, today: string }} context
 *   series는 현재 선택(지역·품목)의 I-3 응답. 없으면 null
 * @returns {{ kind: 'idle'|'loading'|'available'|'waiting'|'none'|'outOfRange'|'mismatch'|'unavailable'|'error',
 *   title: string, message: string, retryable: boolean, points: { date: string, price: number }[] }}
 *   points는 실측 차트·표에 함께 그려도 되는 예측점(날짜 오름차순). 그 밖의 상태는 []
 */
export function describePrediction(section, { series, seriesStatus, today }) {
  const { status, data, error } = section
  if (status === 'idle') return view('idle')
  if (status === 'loading') return view('loading')
  if (status === 'error') return describeFailure(error)

  const range = data?.request ? `${formatDate(data.request.from)} ~ ${formatDate(data.request.to)}` : null
  if (status === 'empty') {
    if (!data?.baseDate) return view('none', '예측 정보 없음', '이 품목·지역의 가격 예측은 아직 제공되지 않습니다.')
    return view(
      'outOfRange',
      '선택한 기간에는 예측이 없습니다',
      `예측 기준일은 ${formatDate(data.baseDate)}입니다.${range ? ` 조회한 대상 기간: ${range}.` : ''}`,
    )
  }

  const points = data.predictions
    .filter((p) => p && isPriceValue(p.price))
    .map((p) => ({ date: p.date, price: p.price }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const facts = [
    `기준일 ${formatDate(data.baseDate)}`,
    `예측 대상 ${formatDate(points[0]?.date)} ~ ${formatDate(points.at(-1)?.date)} (${points.length}건)`,
    `모델 ${data.modelVersion ?? '미상'}`,
  ].join(' · ')

  if (series && (series.unit !== data.unit || series.currency !== data.currency)) {
    return view(
      'mismatch',
      '예측을 표시하지 않습니다',
      '예측의 가격 단위나 통화가 현재 가격과 달라 함께 보여 드릴 수 없습니다.',
    )
  }
  if (seriesStatus !== 'success' || !series) {
    return view('waiting', '예측 있음', `${facts}. 차트와 표에는 기간 가격이 표시될 때 함께 보여 드립니다.`)
  }
  const past = points.filter((p) => p.date <= today).length
  const notes = [
    '빈 원이 예측값이며 날짜가 이어지는 구간만 점선으로 잇습니다.',
    past ? `오늘까지의 날짜에 대한 예측 ${past}건이 포함되어 있습니다.` : '',
    '신뢰구간은 검증 전이라 표시하지 않습니다.',
  ]
  return view('available', '가격 예측', `${facts}. ${notes.filter(Boolean).join(' ')}`, { points })
}

function describeFailure(error) {
  if (isPredictionUnavailable(error)) return view('unavailable', '가격 예측은 현재 제공되지 않습니다')
  const title = '예측 정보를 확인하지 못했습니다'
  if (!isApiError(error)) return view('error', title, '', { retryable: true })
  // 재시도 여부와 안내는 기간 가격(I-3)과 같은 공통 오류 분류를 따른다.
  const info = describeApiError(error)
  return view('error', title, info.retryable ? '' : info.message, { retryable: info.retryable })
}
