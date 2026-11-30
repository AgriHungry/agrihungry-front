/**
 * 개발·테스트 전용 가격 mock 서버 (SCRUM-42). fetch와 같은 시그니처로 API 명세 v2 I-0~I-4, P-1 응답 모양을 흉내 낸다.
 * - 개발 서버 + VITE_USE_MOCK=true 화면과 Node 테스트에서만 import 한다. 운영 번들에는 포함되지 않는다 (check:build로 확인).
 * - 지역 코드·품목·단위·가격은 모두 화면 확인용 표본 값이다. 실제 KAMIS 측정값이 아니며 ML 샘플 수집 후 바뀔 수 있다.
 *
 * 시나리오 (scenario):
 *   normal      일요일 휴장(CLOSED) 정도만 있는 일반 응답. 포항은 지원하지만 아직 수집되지 않은 지역(빈 개요)
 *   missing     미거래·수집 실패·결측이 섞이고, 최신 값이 없거나 비교할 이전 관측이 없는 품목 포함
 *   empty       모든 지역이 미수집 (baseDate·collectedAt null, items [], prices [], 관련 글 없음)
 *   error       가격·카탈로그 요청이 계속 500
 *   error-once  최신 개요·기간 가격 첫 요청만 500, 재시도하면 정상
 *   slow        요청마다 지연이 달라 늦게 도착한 이전 응답이 생김 (빠른 선택 변경 확인용)
 *   prediction  예측 응답 available:true (신뢰구간 없음: lowerBound·upperBound null)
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
  { id: 'prediction', label: '예측 있음' },
])

const REGIONS = [
  { regionCode: '3211', name: '춘천' },
  { regionCode: '3214', name: '강릉' },
  { regionCode: '3311', name: '청주' },
  { regionCode: '3511', name: '전주' },
  { regionCode: '3711', name: '포항' },
]

const ITEMS = {
  1: { itemId: 1, name: '배추', kind: '가을', grade: '상품', unit: '1포기', base: 4200 },
  2: { itemId: 2, name: '무', kind: '가을', grade: '상품', unit: '1개', base: 2300 },
  3: { itemId: 3, name: '양파', kind: '양파', grade: '상품', unit: '1kg', base: 3100 },
  4: { itemId: 4, name: '사과', kind: '후지', grade: '상품', unit: '10개', base: 28000 },
}

/** 지역별 카탈로그. 강릉에는 양파(3)가 없어 "선택한 품목이 사라지는" 경우를 만든다. */
const CATALOG = { 3211: [1, 2, 3, 4], 3214: [1, 2, 4], 3311: [1, 2, 3], 3511: [1, 3, 4], 3711: [1, 2] }
const UNSAMPLED = new Set(['3711'])
const REGION_FACTOR = { 3211: 1, 3214: 1.04, 3311: 0.97, 3511: 1.02, 3711: 1 }
const RETENTION_DAYS = 4 * 366

const PROBLEMS = {
  INVALID_INPUT: [400, 'Bad Request', '요청 값이 올바르지 않습니다.'],
  RESOURCE_NOT_FOUND: [404, 'Not Found', '요청한 리소스를 찾을 수 없습니다.'],
  // 공통 503 문구는 로그인 상태 안내를 포함하므로 가격 조회 실패는 500으로 흉내 낸다.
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
      // 무는 기준일 직전 관측이 없다 → 최신 가격은 있지만 비교 불가
      if (itemId === 2 && date !== baseDate && toMs(baseDate) - ms < 8 * DAY_MS) status = 'COLLECTION_FAILED'
    }
    if (status !== 'TRADED') return { date, price: null, status }
    const day = ms / DAY_MS
    const seasonal = Math.sin(day / 29 + itemId) * 0.12 + Math.sin(day / 173 + itemId * 2) * 0.18
    const jitter = (noise('price', itemId, region, date) - 0.5) * 0.06
    const raw = item.base * REGION_FACTOR[region] * (1 + seasonal + jitter)
    return { date, price: Math.round(raw / 10) * 10, status }
  }

  /** 기준일 이하 date의 최신 값과, 그 이전 가장 가까운 거래 관측으로 비교값을 만든다. */
  function latestOf(itemId, region) {
    const current = observe(itemId, region, baseDate)
    let comparison = null
    for (let i = 1; i <= 14; i += 1) {
      const prev = observe(itemId, region, toDate(toMs(baseDate) - i * DAY_MS))
      if (prev.price !== null) {
        comparison = prev
        break
      }
      if (scenario === 'missing' && itemId === 2 && i >= 7) break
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

  function validateRegion(query, errors) {
    const region = query.get('region')
    if (!CATALOG[region]) errors.push({ field: 'region', message: '지원하지 않는 지역입니다.' })
    return region
  }
  function validateItem(query, region, errors) {
    const itemId = Number(query.get('itemId'))
    if (!Number.isInteger(itemId) || !ITEMS[itemId] || !(CATALOG[region] ?? []).includes(itemId)) {
      errors.push({ field: 'itemId', message: '이 지역에서 제공하지 않는 품목입니다.' })
    }
    return itemId
  }
  function validateRange(query, errors, { future = false } = {}) {
    const from = query.get('from')
    const to = query.get('to')
    if (!isDate(from) || !isDate(to) || from > to) {
      errors.push({ field: 'from', message: 'from <= to 형식의 날짜여야 합니다.' })
    } else if (!future && (toMs(to) - toMs(from)) / DAY_MS > RETENTION_DAYS) {
      errors.push({ field: 'from', message: '조회 기간은 최대 4년입니다.' })
    }
    return { from, to }
  }

  function route(path, query, instance) {
    const errors = []
    if (path === '/price-regions') return json(200, REGIONS)
    if (path === '/items') {
      const region = validateRegion(query, errors)
      if (errors.length) return problem('INVALID_INPUT', instance, errors)
      return json(
        200,
        CATALOG[region].map((id) => {
          const { base: _base, ...item } = ITEMS[id]
          return item
        }),
      )
    }
    if (path === '/prices/latest') {
      const region = validateRegion(query, errors)
      if (errors.length) return problem('INVALID_INPUT', instance, errors)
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
      const itemId = validateItem(query, region, errors)
      const { from, to } = validateRange(query, errors)
      if (errors.length) return problem('INVALID_INPUT', instance, errors)
      const head = { item: itemRef(itemId), region, unit: ITEMS[itemId].unit, ...meta }
      if (!sampled(region)) return json(200, { ...head, collectedAt: null, latest: null, prices: [] })
      const prices = []
      const end = to < baseDate ? to : baseDate
      for (let ms = toMs(end); ms >= toMs(from); ms -= DAY_MS) prices.push(observe(itemId, region, toDate(ms)))
      return json(200, { ...head, collectedAt: collectedAt(), latest: latestOf(itemId, region), prices })
    }
    if (path === '/price-predictions') {
      const region = validateRegion(query, errors)
      const itemId = validateItem(query, region, errors)
      const { from, to } = validateRange(query, errors, { future: true })
      if (errors.length) return problem('INVALID_INPUT', instance, errors)
      const head = { item: itemRef(itemId), region, unit: ITEMS[itemId].unit, ...meta }
      if (scenario !== 'prediction' || !sampled(region)) {
        return json(200, {
          ...head,
          available: false,
          baseDate: null,
          generatedAt: null,
          modelVersion: null,
          interval: null,
          predictions: [],
        })
      }
      const last = latestOf(itemId, region).price ?? ITEMS[itemId].base
      const predictions = []
      for (let ms = toMs(from), i = 1; ms <= toMs(to); ms += DAY_MS, i += 1) {
        predictions.push({
          date: toDate(ms),
          price: Math.round((last * (1 + Math.sin(i / 9 + itemId) * 0.05)) / 10) * 10,
          lowerBound: null,
          upperBound: null,
        })
      }
      return json(200, {
        ...head,
        available: true,
        baseDate,
        generatedAt: collectedAt(),
        modelVersion: 'mock-sample-0',
        interval: 'DAILY',
        predictions,
      })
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
