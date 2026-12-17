/**
 * 출하일에 예측값이 없을 때 가까운 날짜의 예측을 참고로 보여 주는 규칙 (SCRUM-152).
 * 서버의 prediction 응답과 계약(BE docs/watch/shipment-watch-contract.md 7장)은 그대로다. 화면이 기존 가격 예측 API(I-4)로 받아 고른다.
 * 값을 계산하지 않는다(보간·외삽 없음): 고른 날짜의 예측값을 그 날짜 그대로 보여 준다.
 * 화면과 Node 테스트가 함께 쓰므로 Vue·DOM·별칭(@/) 없이 순수 함수로 둔다.
 */
import { daysBetween, formatDate, formatPrice, isPriceValue } from '../prices/priceFormat.js'
import { isValidDate, shortDate } from './watchContract.js'

/** 추가 요청을 하는 예측 상태. AVAILABLE·DISABLED·NOT_SUPPORTED는 지금과 같다. */
export const NEAREST_STATUSES = Object.freeze(['NO_DATA', 'OUT_OF_RANGE'])

/** 같은 지역·품목이면 같은 키: 한 그룹 안에서 요청을 한 번만 보낸다. */
export const nearestKey = (item) => `${item.region.regionCode}|${item.item.itemId}`

/** 가까운 예측을 찾아볼 항목인지: 상태가 NO_DATA·OUT_OF_RANGE이고 출하일이 오늘(KST) 이후(오늘 포함)다. */
export function needsNearest(item, today) {
  return (
    NEAREST_STATUSES.includes(item?.prediction?.status) &&
    item.shipDatePassed !== true &&
    isValidDate(item.shipDate) &&
    isValidDate(today) &&
    item.shipDate >= today
  )
}

const isUsablePoint = (p) => p !== null && typeof p === 'object' && isValidDate(p.date) && isPriceValue(p.price) && p.price >= 0

/**
 * 예측점 중 출하일에 가장 가까운 날짜 하나를 고른다.
 * - 후보: 날짜와 값이 유효한 점. 같은 날짜가 거듭 나오면 먼저 나온 점만 쓴다.
 * - 날짜 차이가 가장 작은 점. 차이가 같으면 앞 날짜.
 * - 출하일이 후보의 가장 늦은 날짜보다 뒤면 가장 늦은 점과 outOfRange: true.
 * - 출하일이 후보의 가장 이른 날짜보다 앞이면 고르지 않는다(null).
 * @returns {{ point: { date: string, price: number }, outOfRange: boolean, days: number } | null} days: 출하일까지 날수(절댓값)
 */
export function pickNearestPrediction(predictions, shipDate) {
  if (!Array.isArray(predictions) || !isValidDate(shipDate)) return null
  const seen = new Set()
  const candidates = predictions
    .filter(isUsablePoint)
    .filter((p) => !seen.has(p.date) && seen.add(p.date))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  if (candidates.length === 0) return null
  const first = candidates[0]
  const last = candidates.at(-1)
  if (shipDate < first.date) return null
  if (shipDate > last.date) return { point: last, outOfRange: true, days: daysBetween(last.date, shipDate) }
  let best = null
  let bestDays = Infinity
  for (const p of candidates) {
    const days = Math.abs(daysBetween(p.date, shipDate))
    if (days < bestDays) {
      best = p // 오름차순이라 같은 차이면 앞 날짜가 남는다
      bestDays = days
    }
  }
  return { point: best, outOfRange: false, days: bestDays }
}

/**
 * I-4 응답 + 출하일 → 화면 모델. 고를 값이 없으면 null(화면은 서버 상태 문구를 그대로 둔다).
 * 응답이 다른 지역·품목이거나 기준일이 없으면 쓰지 않는다. 기준일은 항상 이 응답의 기준일이다
 * (서버가 준 prediction.baseDate와 달라도 두 기준일을 섞지 않는다. baseChanged는 알림용).
 * @param {object} response I-4 PredictionSeries
 * @param {{ item: object, shipDate: string, serverBaseDate?: string|null, currency?: string, today: string }} context
 */
export function describeNearest(response, { item, shipDate, serverBaseDate = null, currency = 'KRW', today }) {
  if (response === null || typeof response !== 'object' || response.available !== true) return null
  if (!isValidDate(response.baseDate)) return null
  if (response.region !== item.region.regionCode || response.item?.itemId !== item.item.itemId) return null
  const picked = pickNearestPrediction(response.predictions, shipDate)
  if (!picked) return null
  const { point, outOfRange, days } = picked
  const shipText = shortDate(shipDate, today)
  const dateText = shortDate(point.date, today)
  const message =
    days === 0
      ? `출하일 ${shipText}의 예측이에요. 실제 시세와 다를 수 있어요.`
      : `출하일 ${shipText}에 가장 가까운 ${dateText} 예측이에요. 실제 시세와 다를 수 있어요.`
  return {
    title: '가까운 날짜 예측가',
    priceText: formatPrice(point.price, currency),
    date: point.date,
    dateText,
    baseDate: response.baseDate,
    baseDateText: shortDate(response.baseDate, today),
    baseDateFull: formatDate(response.baseDate),
    baseChanged: isValidDate(serverBaseDate) && serverBaseDate !== response.baseDate,
    outOfRange,
    exact: days === 0,
    message,
    outOfRangeNote: outOfRange ? '출하일까지의 예측은 아직 없습니다.' : '',
  }
}

/**
 * 항목들의 가까운 예측을 불러온다. 지역·품목이 같은 항목은 한 번만 요청하고, 결과는 항목마다 onResult(watchItemId, view)로 넘긴다
 * (끝난 요청부터 채우므로 카드 전체를 기다리게 하지 않는다). 실패·빈 응답은 조용히 넘어간다(화면은 기존 상태 문구를 보인다).
 * signal이 취소되면 더 이상 결과를 넘기지 않는다.
 * @param {object[]} items WG-3 항목들
 * @param {{ getPredictions: Function, today: string, currency?: string, signal?: AbortSignal, onResult: (watchItemId: number, view: object) => void }} options
 * @returns {Promise<{ requests: number }>} requests: 보낸 요청 수
 */
export async function loadNearestPredictions(items, { getPredictions, today, currency = 'KRW', signal, onResult }) {
  const targets = items.filter((item) => needsNearest(item, today))
  const groups = new Map()
  for (const item of targets) {
    const key = nearestKey(item)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(item)
  }
  await Promise.all(
    [...groups.values()].map(async (members) => {
      const { region, item } = members[0]
      let response
      try {
        response = await getPredictions({ itemId: item.itemId, region: region.regionCode, signal })
      } catch {
        return
      }
      if (signal?.aborted) return
      for (const member of members) {
        const view = describeNearest(response, { item: member, shipDate: member.shipDate, serverBaseDate: member.prediction.baseDate ?? null, currency, today })
        if (view) onResult(member.watchItemId, view)
      }
    }),
  )
  return { requests: groups.size }
}
