import { createPriceApi } from './priceApi.js'
import { createPriceContractChecks, withPriceContract } from './priceContract.js'

/**
 * 합성 가격 시연 소스 (SCRUM-77). 로컬 개발 서버의 합성 시연 모드에서만 priceSource가 동적 import한다.
 * 운영 번들에 들어가면 안 된다 (scripts/check-build.mjs가 검사).
 *
 * BE의 일회용 가격 서버는 지어낸 시험 값에 source=SYNTHETIC을 붙인다(API v2에 없는 값, 개발·테스트 응답 전용).
 * 이 소스는 SYNTHETIC만 받는다. KAMIS 응답이 오면 거부하므로 실제 자료가 합성 화면에, 합성 자료가 실제 화면에 섞이지 않는다.
 */
export const SYNTHETIC_PRICE_SOURCE = 'SYNTHETIC'

export const SYNTHETIC_PRICE_NOTICE =
  '합성 시험 데이터입니다. 이 화면의 지역·품목 가격과 변동은 지어낸 값이며 실제 가격도 KAMIS 자료도 아닙니다. 로컬 개발 확인에만 쓰세요.'

/** 합성 응답의 출처 한 줄. 수집한 자료가 아니므로 수집 시각은 표시하지 않는다. */
export function formatSyntheticSourceLine(meta) {
  if (!meta) return ''
  const hasValues = Boolean(meta.baseDate || meta.latest || meta.items?.length || meta.prices?.length)
  const parts = ['출처: 합성 시험 데이터(SYNTHETIC)', '실제 가격 아님', '단위: 원(KRW)']
  if (!hasValues) parts.push('합성 값 없음')
  return parts.join(' · ')
}

/** 그래프 아래 한 줄: 단위는 제목 줄에 있으므로 뺀다. */
export function formatSyntheticChartSourceLine(meta) {
  if (!meta) return ''
  const hasValues = Boolean(meta.baseDate || meta.latest || meta.items?.length || meta.prices?.length)
  return ['출처: 합성 시험 데이터(SYNTHETIC)', '실제 가격 아님', ...(hasValues ? [] : ['합성 값 없음'])].join(' · ')
}

export const SYNTHETIC_PRICE_WORDING = Object.freeze({
  price: '합성 가격(실제 아님)',
  observed: '합성 값',
  badge: '합성',
  sourceLine: formatSyntheticSourceLine,
  chartSourceLine: formatSyntheticChartSourceLine,
})

/** @param {{ client: { get: Function } }} options */
export function createSyntheticPriceSource({ client }) {
  if (!client || typeof client.get !== 'function') throw new TypeError('createSyntheticPriceSource: client.get required')
  return {
    kind: 'synthetic',
    api: withPriceContract(createPriceApi(client), createPriceContractChecks(SYNTHETIC_PRICE_SOURCE)),
    scenario: null,
    log: [],
    notice: SYNTHETIC_PRICE_NOTICE,
    wording: SYNTHETIC_PRICE_WORDING,
  }
}
