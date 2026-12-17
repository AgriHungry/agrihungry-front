/**
 * 예측(I-4) 구역의 상태를 화면 문구·차트에 그릴 점으로 바꾼다 (SCRUM-48).
 * 상태 구분은 BE docs/price/price-read-api.md 8.1~8.3을 따른다. Vue·브라우저 의존 없는 순수 함수.
 * 문구는 이 파일에서만 나오며 서버의 detail·title 원문을 쓰지 않는다.
 */
import { describeApiError } from '../../api/errorPresentation.js'
import { isApiError } from '../../api/ApiError.js'
import { formatDate, formatPrediction, formatPrice, horizonLabel, isPriceValue, predictionRange } from './priceFormat.js'

/** 예측 서비스 사용 불가: 503 PRICE_API_UNAVAILABLE (BE 8.1). 그 밖의 503은 일시 장애로 본다. */
export function isPredictionUnavailable(error) {
  return isApiError(error) && error.status === 503 && error.code === 'PRICE_API_UNAVAILABLE'
}

/** 상태 영역의 제목과 안내. 범위가 없는 예측에는 '범위'라고 말하지 않는다. */
export const PREDICTION_TITLE = '참고용 예측'
const GUIDE_TAIL = '실제 가격과 다를 수 있고, 출하·매매를 권하는 것이 아니에요.'
export const PREDICTION_GUIDE_WITH_RANGE = '과거 가격으로 계산한 범위예요. 실제 가격과 다를 수 있고, 출하나 매매를 권하는 것이 아니에요.'
export const PREDICTION_GUIDE = `과거 가격으로 계산한 참고용 예측이에요. ${GUIDE_TAIL}`
export const RANGE_NOTE = '범위는 10~90% 구간'
/** 상태 영역에 점마다 한 줄씩 적는 최대 개수 (BE는 기준일 +1·+7·+14·+28일 네 점) */
const MAX_ROWS = 8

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
 *   title: string, message: string, retryable: boolean,
 *   points: { date: string, price: number, lowerBound?: number, upperBound?: number }[],
 *   baseDate?: string, basis?: string, rows?: { date: string, label: string, value: string }[],
 *   notes?: string[], model?: string | null }}
 *   points는 실측 차트·표에 함께 그려도 되는 예측점(날짜 오름차순). 범위가 쓸 수 있는 점만 lowerBound·upperBound를 갖는다.
 *   baseDate·basis·rangeNote·rows·notes·model은 'available'에만 있다. 그 밖의 상태의 points는 []
 */
export function describePrediction(section, { series, seriesStatus, today }) {
  const { status, data, error } = section
  if (status === 'idle') return view('idle')
  if (status === 'loading') return view('loading')
  if (status === 'error') return describeFailure(error)

  const range = data?.request ? `${formatDate(data.request.from)} ~ ${formatDate(data.request.to)}` : null
  if (status === 'empty') {
    if (!data?.baseDate) return view('none', '아직 예측이 없어요', '이 품목·지역의 가격 예측은 아직 제공되지 않습니다.', { retryable: true })
    return view(
      'outOfRange',
      '선택한 기간에는 예측이 없습니다',
      `예측 기준일은 ${formatDate(data.baseDate)}입니다.${range ? ` 조회한 대상 기간: ${range}.` : ''}`,
    )
  }

  const points = data.predictions
    .filter((p) => p && isPriceValue(p.price))
    .map((p) => ({ date: p.date, price: p.price, ...predictionRange(p) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const basis = [
    `기준일 ${formatDate(data.baseDate)}`,
    `예측 대상 ${formatDate(points[0]?.date)} ~ ${formatDate(points.at(-1)?.date)} (${points.length}건)`,
  ].join(' · ')

  if (series && (series.unit !== data.unit || series.currency !== data.currency)) {
    return view(
      'mismatch',
      '참고용 예측을 표시하지 않습니다',
      '예측의 가격 단위나 통화가 현재 가격과 달라 함께 보여 드릴 수 없습니다.',
    )
  }
  if (seriesStatus !== 'success' || !series) {
    return view('waiting', PREDICTION_TITLE, `${basis}. 차트와 표에는 기간 가격이 표시될 때 함께 보여 드립니다.`)
  }
  const hasRange = points.some((p) => predictionRange(p))
  const past = points.filter((p) => p.date <= today).length
  // 범위가 있는 점이 둘 이상이면 차트는 옅은 면으로, 하나뿐이면 세로 막대로 그린다 (PriceChart).
  const rangeMark = points.filter((p) => predictionRange(p)).length > 1 ? '옅은 초록 면' : '세로 막대'
  const notes = [
    hasRange ? `차트의 빈 원은 예측값, ${rangeMark}은 참고용 범위, 점선은 예측 흐름이에요.` : '차트의 빈 원은 예측값, 점선은 예측 흐름이에요.',
    past ? `오늘까지의 날짜에 대한 예측 ${past}건이 포함되어 있습니다.` : '',
    hasRange ? '' : '신뢰구간은 검증 전이라 표시하지 않습니다.',
  ].filter(Boolean)
  const rows =
    points.length > MAX_ROWS
      ? []
      : points.map((p) => ({
          date: p.date,
          label: horizonLabel(data.baseDate, p.date),
          value: formatPrediction(p, data.currency),
          price: formatPrice(p.price, data.currency),
          range: formatRange(p, data.currency),
        }))
  return view('available', PREDICTION_TITLE, hasRange ? PREDICTION_GUIDE_WITH_RANGE : PREDICTION_GUIDE, {
    points,
    baseDate: data.baseDate,
    basis,
    // 수정 시안(SCRUM-156)의 기준일 줄: 범위가 있는 예측에만 "범위는 10~90% 구간"을 덧붙인다.
    rangeNote: hasRange ? RANGE_NOTE : '',
    rows,
    notes,
    model: data.modelVersion ?? null,
  })
}

/** '2,440 ~ 2,580원'. 범위가 없으면 빈 문자열 */
function formatRange(point, currency) {
  const range = predictionRange(point)
  if (!range) return ''
  const lower = formatPrice(range.lowerBound, currency)
  return `${currency === 'KRW' ? lower.replace(/원$/, '') : lower} ~ ${formatPrice(range.upperBound, currency)}`
}

function describeFailure(error) {
  if (isPredictionUnavailable(error)) return view('unavailable', '참고용 예측은 현재 제공되지 않습니다')
  const title = '참고용 예측을 확인하지 못했습니다'
  if (!isApiError(error)) return view('error', title, '', { retryable: true })
  // 재시도 여부와 안내는 기간 가격(I-3)과 같은 공통 오류 분류를 따른다.
  const info = describeApiError(error)
  return view('error', title, info.retryable ? '' : info.message, { retryable: info.retryable })
}
