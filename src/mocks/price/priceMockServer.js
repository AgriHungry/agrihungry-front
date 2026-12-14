/**
 * 개발·테스트 전용 가격 mock 서버 (SCRUM-42). fetch와 같은 시그니처로 API 명세 v2 I-0~I-4, P-1 응답 모양을 흉내 낸다.
 * - 개발 서버 + VITE_USE_MOCK=true 화면과 Node 테스트에서만 import 한다. 운영 번들에는 포함되지 않는다 (check:build로 확인).
 * - 지역 코드·품목·단위·가격은 모두 화면 확인용 표본 값이다. 실제 KAMIS 측정값이 아니며 ML 샘플 수집 후 바뀔 수 있다.
 *
 * 시나리오 (scenario):
 *   normal      일요일 휴장(CLOSED) 정도만 있는 일반 응답. 포항은 지원하지만 아직 수집되지 않은 지역(빈 개요)
 *   missing     미거래·수집 실패·결측이 섞이고, 최신 값이 없거나 비교할 이전 관측이 없는 품목 포함.
 *               사과는 기준일 전 3주 동안 거래가 없어 14일보다 오래된 직전 유효 거래 가격과 비교한다 (D33)
 *   empty       모든 지역이 미수집 (baseDate·collectedAt null, items [], prices [], 관련 글 없음)
 *   error       가격·카탈로그 요청이 계속 500
 *   error-once  최신 개요·기간 가격 첫 요청만 500, 재시도하면 정상
 *   slow        요청마다 지연이 달라 늦게 도착한 이전 응답이 생김 (빠른 선택 변경 확인용)
 *   prediction-range        기준일의 1·7·14·28일 뒤 점과 하한·상한 (운영 응답 모양, SCRUM-123)
 *   prediction  예측 응답 available:true, 기준일 다음 날부터 일별 (신뢰구간 없음: lowerBound·upperBound null)
 *   prediction-sparse       2주 전 기준일의 1·7·14·28일 뒤 점만 (연속 일자가 아니고, 지난 대상일이 실측과 겹침)
 *   prediction-old          아주 오래된 기준일: 화면의 조회 범위에는 점이 없음 (available:false, baseDate 있음)
 *   prediction-unit         예측 단위가 실측과 다름
 *   prediction-unavailable  I-4만 503 PRICE_API_UNAVAILABLE (I-0~I-3은 정상)
 *   prediction-error        I-4만 계속 500
 *   그 밖의 시나리오의 I-4는 선택할 예측이 없는 응답 (available:false, baseDate null)
 *
 * I-4 모양과 조회 규칙은 BE docs/price/price-read-api.md 8.2를 따른다 (값은 모두 표본).
 *
 * 오류 (API v2 §5·§7):
 *   400 INVALID_INPUT          필수 값 누락·형식 오류 (region 누락, itemId가 양의 정수가 아님, 날짜 형식, from > to, 4년 초과)
 *   404 REGION_NOT_FOUND       형식은 맞지만 I-0에 없는 지역 코드
 *   404 ITEM_NOT_FOUND         형식은 맞지만 서비스 품목에 없는 itemId
 *   404 ITEM_NOT_AVAILABLE_IN_REGION  품목은 있지만 그 지역 카탈로그에 없음
 *   I-1은 region을 생략하면 전체 서비스 품목 합집합을 반환한다 (게시글 태그용).
 * 명세에 없는 부분은 mock의 임시 동작이며 확정값이 아니다:
 *   - 여러 오류가 겹칠 때: 400(형식)을 먼저 모두 모아 반환하고, 그다음 REGION_NOT_FOUND → ITEM_NOT_FOUND → ITEM_NOT_AVAILABLE_IN_REGION 순
 *   - I-1 region= 빈 값·공백: 400 INVALID_INPUT (생략과 같게 볼지 미정)
 *   - I-1 합집합 정렬: itemId 오름차순
 *   - D33 직전 유효 거래 가격 탐색: 명세에 한도가 없어 mock 보관 범위(4년) 안에서 찾는다
 */
import { todayInSeoul } from '../../features/prices/priceFormat.js'

export const MOCK_PRICE_MARKER = 'AGRIHUNGRY_DEV_MOCK_PRICE'

export const PRICE_MOCK_SCENARIOS = Object.freeze([
  { id: 'normal', label: '정상' },
  { id: 'missing', label: '결측 섞임' },
  { id: 'empty', label: '미수집(빈 결과)' },
  { id: 'error', label: '오류 (계속)' },
  { id: 'error-once', label: '오류 후 재시도 성공' },
  { id: 'slow', label: '느린·순서 뒤바뀐 응답' },
  { id: 'prediction-range', label: '예측 범위 있음' },
  { id: 'prediction', label: '예측 있음' },
  { id: 'prediction-sparse', label: '예측 드문 점·실측과 겹침' },
  { id: 'prediction-old', label: '선택 기간에 예측 없음' },
  { id: 'prediction-unit', label: '예측 단위 불일치' },
  { id: 'prediction-unavailable', label: '예측만 사용 불가(503)' },
  { id: 'prediction-error', label: '예측만 오류' },
])

const SPARSE_HORIZONS = [1, 7, 14, 28]
/** 예측 시나리오별 표본 배치: 표본 기준일에서 며칠 전에 만든 배치인지와 대상일(기준일 뒤 날수) */
const PREDICTION_BATCHES = {
  'prediction-range': { age: 0, horizons: SPARSE_HORIZONS, range: true },
  prediction: { age: 0, horizons: Array.from({ length: 365 }, (_, i) => i + 1) },
  'prediction-sparse': { age: 14, horizons: SPARSE_HORIZONS },
  'prediction-old': { age: 800, horizons: SPARSE_HORIZONS },
  'prediction-unit': { age: 0, horizons: SPARSE_HORIZONS, unit: '10kg' },
}

const REGIONS = [
  { regionCode: '3211', name: '춘천' },
  { regionCode: '3214', name: '강릉' },
  { regionCode: '3311', name: '청주' },
  { regionCode: '3511', name: '전주' },
  { regionCode: '3711', name: '포항' },
]

const ITEMS = {
  1: { itemId: 1, name: '대파', kind: '대파', grade: '상품', unit: '1kg', base: 4200 },
  2: { itemId: 2, name: '감자', kind: '수미', grade: '상품', unit: '100g', base: 450 },
  3: { itemId: 3, name: '양파', kind: '양파', grade: '상품', unit: '1kg', base: 3100 },
  4: { itemId: 4, name: '사과', kind: '후지', grade: '상품', unit: '10개', base: 28000 },
  5: { itemId: 5, name: '깐마늘', kind: '국산', grade: '상품', unit: '1kg', base: 12000 },
  6: { itemId: 6, name: '고구마', kind: '밤', grade: '상품', unit: '1kg', base: 6500 },
  7: { itemId: 7, name: '오이', kind: '다다기계통', grade: '상품', unit: '10개', base: 11000 },
  8: { itemId: 8, name: '애호박', kind: '애호박', grade: '상품', unit: '1개', base: 1900 },
  9: { itemId: 9, name: '토마토', kind: '방울토마토', grade: '상품', unit: '1kg', base: 9800 },
  10: { itemId: 10, name: '당근', kind: '무세척', grade: '상품', unit: '1kg', base: 4300 },
  11: { itemId: 11, name: '양배추', kind: '양배추', grade: '상품', unit: '1포기', base: 4800 },
  12: { itemId: 12, name: '배', kind: '신고', grade: '상품', unit: '10개', base: 32000 },
}

/** 지역별 카탈로그: 12종에서 지역마다 2종쯤 미제공. 강릉에는 양파(3)가 없어 "선택한 품목이 사라지는" 경우를 만든다. */
const ALL_ITEMS = Object.keys(ITEMS).map(Number)
const except = (...ids) => ALL_ITEMS.filter((id) => !ids.includes(id))
const CATALOG = { 3211: ALL_ITEMS, 3214: except(3, 6), 3311: except(4, 12), 3511: except(2, 11), 3711: ALL_ITEMS }
const UNSAMPLED = new Set(['3711'])
const REGION_FACTOR = { 3211: 1, 3214: 1.04, 3311: 0.97, 3511: 1.02, 3711: 1 }
const RETENTION_DAYS = 4 * 366

/**
 * 출하 지켜보기 mock(SCRUM-119)이 같은 지역·품목 표본을 쓰도록 내보낸다(가격 화면의 "지켜보기"가 같은 코드로 담기게).
 * 읽기 전용 사본이다. 값은 화면 확인용 표본이다.
 */
export const MOCK_PRICE_CATALOG = Object.freeze({
  regions: REGIONS.map((r) => ({ ...r })),
  items: Object.fromEntries(Object.entries(ITEMS).map(([id, item]) => [id, { ...item }])),
  catalog: Object.fromEntries(Object.entries(CATALOG).map(([region, ids]) => [region, [...ids]])),
  unsampled: [...UNSAMPLED],
  regionFactor: { ...REGION_FACTOR },
})

const PROBLEMS = {
  INVALID_INPUT: [400, 'Bad Request', '요청 값이 올바르지 않습니다.'],
  REGION_NOT_FOUND: [404, 'Not Found', '지원하지 않는 지역입니다.'],
  ITEM_NOT_FOUND: [404, 'Not Found', '품목을 찾을 수 없습니다.'],
  ITEM_NOT_AVAILABLE_IN_REGION: [404, 'Not Found', '선택한 지역에서 제공하지 않는 품목입니다.'],
  RESOURCE_NOT_FOUND: [404, 'Not Found', '요청한 리소스를 찾을 수 없습니다.'],
  // 공통 503 문구는 로그인 상태 안내를 포함하므로 가격 조회 실패는 500으로 흉내 낸다.
  PRICE_API_UNAVAILABLE: [503, 'Service Unavailable', '가격 조회를 사용할 수 없습니다.'],
  INTERNAL_ERROR: [500, 'Internal Server Error', 'mock-internal: kamis batch unavailable'],
}

const DAY_MS = 86_400_000
const toMs = (date) => Date.parse(`${date}T00:00:00Z`)
const toDate = (ms) => new Date(ms).toISOString().slice(0, 10)
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(toMs(v))

/**
 * 기본 표본 기준일: 한국 날짜 기준 어제부터 거슬러 올라간 첫 비일요일.
 * 일요일(휴장)을 기준일로 두면 모든 최신 값이 '휴장'이 되어 월요일에는 결측·비교 불가 시나리오를 확인할 수 없다.
 * @param {string} today 'YYYY-MM-DD' (한국 날짜)
 */
export function defaultMockBaseDate(today) {
  let ms = toMs(today) - DAY_MS
  if (new Date(ms).getUTCDay() === 0) ms -= DAY_MS
  return toDate(ms)
}

/** 날짜·품목·지역으로 정해지는 0~1 값 (같은 입력이면 항상 같은 값) */
function noise(...parts) {
  let h = 2166136261
  for (const ch of parts.join('|')) {
    h ^= ch.charCodeAt(0)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 10000) / 10000
}

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
function problem(code, instance, errors) {
  const [status, title, detail] = PROBLEMS[code]
  const body = { type: 'about:blank', title, status, detail, instance, code }
  if (errors?.length) body.errors = errors
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/problem+json' } })
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    if (!ms) return resolve()
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
  })
}

/**
 * @param {{ scenario?: string, basePath?: string, delayMs?: number, baseDate?: string, log?: any[],
 *   delayFor?: (path: string, query: URLSearchParams) => number }} [options]
 *   baseDate: 마지막 표본 관측일 (기본: defaultMockBaseDate, 한국 날짜 어제·일요일이면 토요일). delayFor: 요청별 지연(ms)을 직접 정할 때 (테스트용)
 */
export function createPriceMockServer(options = {}) {
  const scenario = PRICE_MOCK_SCENARIOS.some((s) => s.id === options.scenario) ? options.scenario : 'normal'
  const basePath = new URL(options.basePath ?? '/api/v1', 'http://mock.invalid').pathname.replace(/\/+$/, '')
  const delayMs = options.delayMs ?? 0
  const baseDate = options.baseDate ?? defaultMockBaseDate(todayInSeoul())
  const log = options.log ?? []
  const failOnce = new Set(scenario === 'error-once' ? ['/prices/latest', '/prices'] : [])
  let slowCounter = 0

  const sampled = (region) => scenario !== 'empty' && !UNSAMPLED.has(region)
  const collectedAt = () => `${toDate(toMs(baseDate) + DAY_MS)}T09:10:00+09:00`

  /** 표본 관측 1건. 가격이 없는 상태는 price null */
  function observe(itemId, region, date) {
    const item = ITEMS[itemId]
    const ms = toMs(date)
    const weekday = new Date(ms).getUTCDay()
    let status = weekday === 0 ? 'CLOSED' : 'TRADED'
    if (scenario === 'missing' && status === 'TRADED') {
      const r = noise('status', itemId, region, date)
      if (r < 0.05) status = 'NO_TRADE'
      else if (r < 0.09) status = 'COLLECTION_FAILED'
      else if (r < 0.12) status = 'MISSING'
      // 양파는 최근 이틀 값이 없다 → 최신 가격 없음 / 비교 불가
      if (itemId === 3 && toMs(baseDate) - ms < 2 * DAY_MS) status = 'MISSING'
      // 사과는 기준일 전 3주 동안 거래가 없다 → 그보다 이전의 직전 유효 거래 가격과 비교 (D33, 14일보다 오래됨)
      if (itemId === 4 && date !== baseDate && toMs(baseDate) - ms <= 21 * DAY_MS) status = 'NO_TRADE'
    }
    if (status !== 'TRADED') return { date, price: null, status }
    const day = ms / DAY_MS
    const seasonal = Math.sin(day / 29 + itemId) * 0.12 + Math.sin(day / 173 + itemId * 2) * 0.18
    const jitter = (noise('price', itemId, region, date) - 0.5) * 0.06
    const raw = item.base * REGION_FACTOR[region] * (1 + seasonal + jitter)
    return { date, price: Math.round(raw / 10) * 10, status }
  }

  /**
   * missing 시나리오의 감자는 기준일에 처음 수집된 품목이다. 그 이전 날짜는 관측 행이 없다(I-3 prices에도 없음).
   * → 최신 가격은 있지만 직전 유효 거래 가격이 없어 비교 불가.
   */
  const hasRow = (itemId, date) => !(scenario === 'missing' && itemId === 2 && date < baseDate)

  /**
   * 기준일의 최신 값과, 같은 지역·품목의 직전 유효 거래 가격(D33)으로 비교값을 만든다.
   * 휴장·미거래·수집 실패·결측과 행이 없는 날은 건너뛴다. 명세에 탐색 한도가 없어 mock 보관 범위(4년) 안에서 찾는다.
   */
  function latestOf(itemId, region) {
    const current = observe(itemId, region, baseDate)
    let comparison = null
    for (let i = 1; i <= RETENTION_DAYS; i += 1) {
      const date = toDate(toMs(baseDate) - i * DAY_MS)
      if (!hasRow(itemId, date)) break
      const prev = observe(itemId, region, date)
      if (prev.price !== null) {
        comparison = prev
        break
      }
    }
    const canCompare = current.price !== null && comparison !== null
    const changeAmount = canCompare ? current.price - comparison.price : null
    return {
      date: baseDate,
      price: current.price,
      status: current.status,
      comparisonDate: canCompare ? comparison.date : null,
      changeAmount,
      changeRate: canCompare ? Math.round((changeAmount / comparison.price) * 1000) / 10 : null,
    }
  }

  const itemRef = (id) => ({ itemId: id, name: ITEMS[id].name })
  const meta = { source: 'KAMIS', priceType: 'RETAIL', currency: 'KRW' }

  /** 형식 검사(400)만 한다. 존재 여부(404)는 resolveNotFound에서 본다. */
  function validateRegion(query, errors) {
    const region = query.get('region')
    if (region === null || region.trim() === '') errors.push({ field: 'region', message: '지역을 지정해야 합니다.' })
    return region
  }
  function validateItem(query, errors) {
    const raw = query.get('itemId')
    const itemId = /^\d+$/.test(raw ?? '') ? Number(raw) : NaN
    if (!Number.isSafeInteger(itemId) || itemId < 1) {
      errors.push({ field: 'itemId', message: '품목 ID는 양의 정수여야 합니다.' })
    }
    return itemId
  }
  /** 형식이 맞는 요청의 지역·품목 존재 여부. 겹치면 지역을 먼저 본다 (mock 임시 순서, 명세 미정). */
  function resolveNotFound(instance, region, itemId) {
    // region은 신뢰할 수 없는 쿼리 문자열이다. 'constructor'·'__proto__' 같은 프로토타입 이름을 지역으로 오인하지 않도록 자체 속성만 본다.
    if (!Object.hasOwn(CATALOG, region)) return problem('REGION_NOT_FOUND', instance)
    if (itemId === undefined) return null
    if (!ITEMS[itemId]) return problem('ITEM_NOT_FOUND', instance)
    if (!CATALOG[region].includes(itemId)) return problem('ITEM_NOT_AVAILABLE_IN_REGION', instance)
    return null
  }
  const catalogItem = (id) => {
    const { base: _base, ...item } = ITEMS[id]
    return item
  }
  function validateRange(query, errors, { optional = false } = {}) {
    const from = query.get('from') || null
    const to = query.get('to') || null
    // I-4: 기간은 두 값을 함께 지정하거나 함께 생략한다(빈 값은 생략). 한쪽만 있으면 없는 쪽 필드의 오류.
    if (optional && from === null && to === null) return { from: null, to: null }
    if (optional && (from === null || to === null)) {
      errors.push({ field: from === null ? 'from' : 'to', message: 'from과 to는 함께 지정해야 합니다.' })
    } else if (!isDate(from) || !isDate(to) || from > to) {
      errors.push({ field: 'from', message: 'from <= to 형식의 날짜여야 합니다.' })
    } else if ((toMs(to) - toMs(from)) / DAY_MS > RETENTION_DAYS) {
      errors.push({ field: 'from', message: '조회 기간은 최대 4년입니다.' })
    }
    return { from, to }
  }

  function route(path, query, instance) {
    const errors = []
    if (path === '/price-regions') return json(200, REGIONS)
    if (path === '/items') {
      // region 생략: 게시글 태그용 전체 서비스 품목 합집합 (중복 없음, itemId 오름차순)
      if (query.get('region') === null) {
        const union = [...new Set(Object.values(CATALOG).flat())].sort((a, b) => a - b)
        return json(200, union.map(catalogItem))
      }
      const region = validateRegion(query, errors)
      if (errors.length) return problem('INVALID_INPUT', instance, errors)
      const notFound = resolveNotFound(instance, region)
      if (notFound) return notFound
      return json(200, CATALOG[region].map(catalogItem))
    }
    if (path === '/prices/latest') {
      const region = validateRegion(query, errors)
      if (errors.length) return problem('INVALID_INPUT', instance, errors)
      const notFound = resolveNotFound(instance, region)
      if (notFound) return notFound
      if (!sampled(region)) return json(200, { region, baseDate: null, ...meta, collectedAt: null, items: [] })
      return json(200, {
        region,
        baseDate,
        ...meta,
        collectedAt: collectedAt(),
        items: CATALOG[region].map((id) => {
          const { date: _date, ...latest } = latestOf(id, region)
          return { item: itemRef(id), unit: ITEMS[id].unit, ...latest }
        }),
      })
    }
    if (path === '/prices') {
      const region = validateRegion(query, errors)
      const itemId = validateItem(query, errors)
      const { from, to } = validateRange(query, errors)
      if (errors.length) return problem('INVALID_INPUT', instance, errors)
      const notFound = resolveNotFound(instance, region, itemId)
      if (notFound) return notFound
      const head = { item: itemRef(itemId), region, unit: ITEMS[itemId].unit, ...meta }
      if (!sampled(region)) return json(200, { ...head, collectedAt: null, latest: null, prices: [] })
      const prices = []
      const end = to < baseDate ? to : baseDate
      for (let ms = toMs(end); ms >= toMs(from); ms -= DAY_MS) {
        const date = toDate(ms)
        if (hasRow(itemId, date)) prices.push(observe(itemId, region, date))
      }
      return json(200, { ...head, collectedAt: collectedAt(), latest: latestOf(itemId, region), prices })
    }
    if (path === '/price-predictions') {
      if (scenario === 'prediction-unavailable') return problem('PRICE_API_UNAVAILABLE', instance)
      if (scenario === 'prediction-error') return problem('INTERNAL_ERROR', instance)
      const region = validateRegion(query, errors)
      const itemId = validateItem(query, errors)
      const range = validateRange(query, errors, { optional: true })
      if (errors.length) return problem('INVALID_INPUT', instance, errors)
      const notFound = resolveNotFound(instance, region, itemId)
      if (notFound) return notFound
      return json(200, predictionSeries(itemId, region, range))
    }
    if (path === '/posts') {
      const size = Number(query.get('size') ?? 20)
      const itemId = query.get('itemId') === null ? null : Number(query.get('itemId'))
      const posts = scenario === 'empty' ? [] : buildPosts(itemId)
      return json(200, {
        content: posts.slice(0, size),
        page: 1,
        size,
        totalElements: posts.length,
        totalPages: Math.ceil(posts.length / size),
      })
    }
    return problem('RESOURCE_NOT_FOUND', instance)
  }

  /** 배치 하나를 고른 뒤 요청 기간(대상일 양끝 포함)으로 자른다. 생략하면 배치의 점 전부. */
  function predictionSeries(itemId, region, { from, to }) {
    const batch = Object.hasOwn(PREDICTION_BATCHES, scenario) && sampled(region) ? PREDICTION_BATCHES[scenario] : null
    const head = { item: itemRef(itemId), region, unit: batch?.unit ?? ITEMS[itemId].unit, ...meta }
    if (!batch) {
      return { ...head, available: false, baseDate: null, generatedAt: null, modelVersion: null, interval: null, predictions: [] }
    }
    const batchDate = toDate(toMs(baseDate) - batch.age * DAY_MS)
    const last = latestOf(itemId, region).price ?? ITEMS[itemId].base
    const predictions = batch.horizons
      .map((h) => {
        const price = Math.round((last * (1 + Math.sin(h / 9 + itemId) * 0.05)) / 10) * 10
        // 표본 범위: 먼 날일수록 넓다
        const spread = batch.range ? 0.04 + 0.03 * Math.sqrt(h / 7) : null
        return {
          date: toDate(toMs(batchDate) + h * DAY_MS),
          price,
          lowerBound: spread === null ? null : Math.round((price * (1 - spread)) / 10) * 10,
          upperBound: spread === null ? null : Math.round((price * (1 + spread)) / 10) * 10,
        }
      })
      .filter((p) => from === null || (p.date >= from && p.date <= to))
    return {
      ...head,
      available: predictions.length > 0,
      baseDate: batchDate,
      generatedAt: `${batchDate}T09:30:00+09:00`,
      modelVersion: 'mock-sample-0',
      interval: 'DAY',
      predictions,
    }
  }

  function buildPosts(itemId) {
    const item = itemId ? ITEMS[itemId] : null
    const topics = item
      ? [`${item.name} 요즘 소매가 어떤가요?`, `${item.name} 보관 방법 공유합니다`, `${item.name} 수확 시기 질문`]
      : ['이번 주 텃밭 작업 기록', '김장 준비 체크리스트', '병해충 사진 질문드려요']
    return topics.map((title, i) => ({
      postId: 7000 + (itemId ?? 0) * 10 + i,
      category: ['FREE', 'CROP', 'PEST'][i % 3],
      item: item ? { itemId: item.itemId, name: item.name } : null,
      title: `[표본] ${title}`,
      excerpt: '화면 확인용 표본 글입니다.',
      thumbnailUrl: null,
      author: { memberId: 5 + i, nickname: `표본회원${i + 1}`, profileImageUrl: null, withdrawn: false },
      viewCount: 40 - i * 7,
      likeCount: 6 - i,
      commentCount: 3 - i,
      edited: false,
      createdAt: `${baseDate}T0${8 - i}:30:00+09:00`,
    }))
  }

  async function mockFetch(input, init = {}) {
    const method = (init.method ?? 'GET').toUpperCase()
    const url = new URL(String(input), 'http://mock.invalid')
    log.push({ method, path: url.pathname, query: Object.fromEntries(url.searchParams), status: 'pending' })
    const entry = log[log.length - 1]
    const path = url.pathname.startsWith(basePath + '/') ? url.pathname.slice(basePath.length) : null
    try {
      let ms = delayMs
      if (options.delayFor) ms = options.delayFor(path, url.searchParams)
      else if (scenario === 'slow') ms = [1800, 300, 1100, 600][slowCounter++ % 4]
      await wait(ms, init.signal)
      let response
      if (path === null || method !== 'GET') response = problem('RESOURCE_NOT_FOUND', url.pathname)
      else if (scenario === 'error' && path !== '/posts' && path !== '/price-regions') {
        response = problem('INTERNAL_ERROR', url.pathname)
      } else if (failOnce.has(path)) {
        failOnce.delete(path)
        response = problem('INTERNAL_ERROR', url.pathname)
      } else response = route(path, url.searchParams, url.pathname)
      entry.status = response.status
      return response
    } catch (error) {
      entry.status = error?.name === 'AbortError' ? 'aborted' : 'network-error'
      throw error
    }
  }

  return { marker: MOCK_PRICE_MARKER, scenario, basePath, baseDate, fetch: mockFetch, log }
}
