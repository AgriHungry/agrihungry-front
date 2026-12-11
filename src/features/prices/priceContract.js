import { ApiError } from '../../api/ApiError.js'
import { dateToMs, msToDate } from './priceFormat.js'

/**
 * 실제 가격·관련 글 API 응답의 최소 계약 검사 (API 명세 v2 I-0~I-4, P-1).
 *
 * 목적: 실제 BE 응답이 계약과 다른 모양일 때 "빈 화면"이나 "KAMIS 소매가"로 잘못 보이지 않게,
 * 응답 오류(ApiError kind 'parse')로 바꿔 화면이 오류 상태를 보여 주게 한다.
 * - I-0 / I-1: 배열이어야 한다.
 * - I-2 / I-3: 객체이고 source "KAMIS", priceType "RETAIL", currency "KRW"여야 한다.
 *   (가격 화면은 KAMIS 일별 소매가를 원 단위로만 표시하므로, 통화가 없거나 다르면 원으로 잘못 보이지 않게 거부)
 *   I-2 items, I-3 prices는 배열이어야 한다. I-3 latest는 객체 또는 null.
 * - P-1: Page 객체이고 content가 배열이어야 한다.
 * - I-4(예측, SCRUM-48): BE docs/price/price-read-api.md 8.2 모양. source·priceType·currency는 I-3과 같게 검사한다.
 *   item(itemId·name)·region·unit이 있어야 하고, available은 boolean, predictions는 배열이어야 한다.
 *   각 점은 date(YYYY-MM-DD, 중복 없음)와 price(0 이상 정수 원). baseDate·generatedAt·modelVersion·interval은
 *   키가 있어야 하며 null을 허용한다. available은 점이 하나 이상일 때만 true이고, 그때는 baseDate가 있어야 한다
 *   (화면이 기준일을 반드시 표시한다). lowerBound·upperBound는 여기서 검사하지 않는다: 범위가 이상해도 예측값은 보여 주고,
 *   화면이 predictionRange()로 쓸 수 있는 범위만 그린다 (SCRUM-123).
 *
 * 개별 행(가격 값·상태)의 해석은 기존 화면 로직(usePriceExplorer·priceFormat)이 담당한다.
 * 요청 취소(AbortError)와 HTTP·network 오류는 그대로 전달한다.
 */

export const PRICE_CONTRACT = Object.freeze({ source: 'KAMIS', priceType: 'RETAIL', currency: 'KRW' })

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

function contractError(path, reason) {
  // detail·title은 서버 원문 자리이므로 비워 두고, 개발자용 사유는 cause에만 남긴다.
  return new ApiError({ kind: 'parse', status: 200, url: path, code: 'CONTRACT_MISMATCH', cause: new Error(reason) })
}

function expect(condition, path, reason) {
  if (!condition) throw contractError(path, reason)
}

function checkRetailMeta(body, path, source) {
  expect(isObject(body), path, 'object expected')
  expect(body.source === source, path, `source must be ${source}`)
  expect(body.priceType === PRICE_CONTRACT.priceType, path, 'priceType must be RETAIL')
  expect(body.currency === PRICE_CONTRACT.currency, path, 'currency must be KRW')
}

const isDate = (v) => !Number.isNaN(dateToMs(v)) && msToDate(dateToMs(v)) === v
const isText = (v) => typeof v === 'string' && v !== ''
const isNullOr = (v, check) => v === null || check(v)

function checkPredictions(body, source) {
  const path = '/price-predictions'
  checkRetailMeta(body, path, source)
  expect(isObject(body.item) && Number.isInteger(body.item.itemId) && isText(body.item.name), path, 'item expected')
  expect(isText(body.region), path, 'region expected')
  expect(isText(body.unit), path, 'unit expected')
  expect(typeof body.available === 'boolean', path, 'available boolean expected')
  expect(Array.isArray(body.predictions), path, 'predictions array expected')
  expect(isNullOr(body.baseDate, isDate), path, 'baseDate date or null expected')
  expect(
    isNullOr(body.generatedAt, (v) => isText(v) && !Number.isNaN(Date.parse(v))),
    path,
    'generatedAt time or null expected',
  )
  expect(isNullOr(body.modelVersion, isText), path, 'modelVersion string or null expected')
  expect(isNullOr(body.interval, isText), path, 'interval string or null expected')
  const dates = new Set()
  for (const point of body.predictions) {
    expect(isObject(point) && isDate(point.date), path, 'prediction date expected')
    expect(Number.isInteger(point.price) && point.price >= 0, path, 'prediction price must be a non-negative integer')
    expect(!dates.has(point.date), path, 'duplicate prediction date')
    dates.add(point.date)
  }
  expect(body.available === body.predictions.length > 0, path, 'available must match predictions')
  expect(!body.available || body.baseDate !== null, path, 'baseDate required when available')
}

/**
 * I-2·I-3·I-4가 받아들이는 source 하나를 정해 계약 검사를 만든다. 여러 source를 함께 허용하지 않는다(한 화면에 섞이지 않게).
 * 실제 API 소스는 아래 priceContractChecks(KAMIS)만 쓴다.
 * @param {string} source
 */
export function createPriceContractChecks(source) {
  return Object.freeze({
    getRegions(body) {
      expect(Array.isArray(body), '/price-regions', 'array expected')
      return body
    },
    getItems(body) {
      expect(Array.isArray(body), '/items', 'array expected')
      return body
    },
    getLatest(body) {
      checkRetailMeta(body, '/prices/latest', source)
      expect(Array.isArray(body.items), '/prices/latest', 'items array expected')
      return body
    },
    getSeries(body) {
      checkRetailMeta(body, '/prices', source)
      expect(Array.isArray(body.prices), '/prices', 'prices array expected')
      expect(body.latest === null || isObject(body.latest), '/prices', 'latest object or null expected')
      return body
    },
    getPredictions(body) {
      checkPredictions(body, source)
      return body
    },
    getPosts(body) {
      expect(isObject(body) && Array.isArray(body.content), '/posts', 'Page content array expected')
      return body
    },
  })
}

export const priceContractChecks = createPriceContractChecks(PRICE_CONTRACT.source)

/**
 * createPriceApi()의 결과를 감싸 계약 검사를 붙인다. 검사가 없는 메서드는 그대로 둔다.
 * @template {Record<string, Function>} T
 * @param {T} api
 * @param {ReturnType<typeof createPriceContractChecks>} [checks] 기본은 실제 API 계약(KAMIS)
 * @returns {T}
 */
export function withPriceContract(api, checks = priceContractChecks) {
  const guarded = { ...api }
  for (const [name, check] of Object.entries(checks)) {
    if (typeof api[name] !== 'function') continue
    guarded[name] = async (...args) => check(await api[name](...args))
  }
  return guarded
}
