/**
 * 개발·테스트 전용 출하 지켜보기 mock (SCRUM-119). fetch와 같은 시그니처로 WG-1~WG-8을 흉내 낸다.
 * 운영 번들에는 포함되지 않는다 (check:build의 AGRIHUNGRY_DEV_MOCK 표식). 실제 BE와 연결한 것이 아니다.
 *
 * 근거: 계약 BE 저장소 docs/watch/shipment-watch-contract.md v1.1 (BE SCRUM-118 docs/watch/watch-group-api.md).
 *   GET    /watch-groups                         WG-1 { groups } updatedAt 내림차순(같으면 groupId 내림차순)
 *   POST   /watch-groups                         WG-2 201 상세 { name, items? } (items 하나라도 실패하면 그룹도 없다)
 *   GET    /watch-groups/{groupId}               WG-3 상세
 *   PATCH  /watch-groups/{groupId}               WG-4 { name } 200 상세 (같은 이름이면 변경 없음)
 *   DELETE /watch-groups/{groupId}               WG-5 204 (항목도 함께)
 *   POST   /watch-groups/{groupId}/items         WG-6 201 항목
 *   PATCH  /watch-groups/{groupId}/items/{id}    WG-7 200 항목 { shipDate?, label? } (기준가 유지)
 *   DELETE /watch-groups/{groupId}/items/{id}    WG-8 204
 * 오류 검사 순서(계약 2장): 400 → 그룹·항목 404 → 503(항목 추가만) → 카탈로그 404 → 409 개수 → 409 중복.
 *
 * 지역·품목은 가격 mock(MOCK_PRICE_CATALOG)과 같은 표본이다. 최신 실측은 가격 mock의 표본 기준일(어제부터 거슬러 첫 비일요일)에
 * 관측된 것으로 본다. 그래서 새로 담은 항목은 '등록 후 새 관측 없음'이고, 포항(미수집)은 '가격 정보 없음'이다.
 * 다른 상태는 시드 항목과 화면 조작(setActualMode)으로 본다. 값은 모두 화면 확인용 표본이다.
 *
 * 인증: options.authenticate(authorization, signal) → { me } | { problem }. 저장은 탭 메모리뿐이고 회원별로 나뉜다.
 */
import { MOCK_PRICE_CATALOG, defaultMockBaseDate } from '../price/priceMockServer.js'
import { ACTUAL_STATUSES, PREDICTION_STATUSES, WATCH_LIMITS, isValidDate, trimmedCodePointCount } from '../../features/watch/watchContract.js'
import { addDays, todayInSeoul } from '../../features/prices/priceFormat.js'

export const MOCK_WATCH_MARKER = 'AGRIHUNGRY_DEV_MOCK_WATCH'
/** 시드 그룹이 붙은 개발 인증 mock 회원(mock-server/authMock.js의 목업농부). 다른 회원은 빈 목록에서 시작한다. */
export const MOCK_WATCH_SEED_MEMBER = 100

const PROBLEMS = {
  INVALID_INPUT: [400, '요청 값이 올바르지 않습니다.'],
  AUTH_UNAUTHORIZED: [401, '인증이 필요합니다.'],
  AUTH_TOKEN_EXPIRED: [401, '인증이 만료되었습니다.'],
  RESOURCE_NOT_FOUND: [404, '요청한 리소스를 찾을 수 없습니다.'],
  WATCH_GROUP_NOT_FOUND: [404, 'mock-internal: watch group not found'],
  WATCH_ITEM_NOT_FOUND: [404, 'mock-internal: watch item not found'],
  REGION_NOT_FOUND: [404, 'mock-internal: region not found'],
  ITEM_NOT_FOUND: [404, 'mock-internal: item not found'],
  ITEM_NOT_AVAILABLE_IN_REGION: [404, 'mock-internal: item not available in region'],
  WATCH_GROUP_NAME_DUPLICATED: [409, 'mock-internal: group name duplicated'],
  WATCH_ITEM_DUPLICATED: [409, 'mock-internal: item duplicated'],
  WATCH_GROUP_LIMIT_EXCEEDED: [409, 'mock-internal: group limit'],
  WATCH_ITEM_LIMIT_EXCEEDED: [409, 'mock-internal: item limit'],
  INTERNAL_ERROR: [500, 'mock-internal: server error'],
  PRICE_API_UNAVAILABLE: [503, 'mock-internal: price api unavailable'],
  AUTH_STATE_UNAVAILABLE: [503, 'mock-internal: auth state unavailable'],
}

/**
 * 시나리오 화면이 고르는 "다음 요청의 오류".
 * PREPARED 코드는 서버 상태를 먼저 그 오류가 나는 값으로 바꾼 뒤(그룹·항목을 지운 뒤) 규칙대로 처리한다. 나머지는 그 코드로 바로 응답한다.
 */
export const WATCH_FAIL_CODES = Object.freeze([
  'WATCH_GROUP_NOT_FOUND',
  'WATCH_ITEM_NOT_FOUND',
  'WATCH_GROUP_NAME_DUPLICATED',
  'WATCH_ITEM_DUPLICATED',
  'WATCH_GROUP_LIMIT_EXCEEDED',
  'WATCH_ITEM_LIMIT_EXCEEDED',
  'ITEM_NOT_AVAILABLE_IN_REGION',
  'PRICE_API_UNAVAILABLE',
  'INVALID_INPUT',
  'AUTH_STATE_UNAVAILABLE',
  'INTERNAL_ERROR',
])
const PREPARED = new Set(['WATCH_GROUP_NOT_FOUND', 'WATCH_ITEM_NOT_FOUND'])

/** 실측 표시 모드: auto(시드·계산값) 또는 모든 항목을 한 상태로. UNAVAILABLE은 setPriceApi(false)로 본다(목록 summary·offered도 함께 바뀐다). */
export const WATCH_ACTUAL_MODES = Object.freeze(['auto', ...ACTUAL_STATUSES.filter((s) => s !== 'UNAVAILABLE')])
/** 예측 표시 모드: auto(시드 항목은 여러 상태, 새 항목은 DISABLED) 또는 모든 항목을 한 상태로 */
export const WATCH_PREDICTION_MODES = Object.freeze(['auto', ...PREDICTION_STATUSES])

function problem(code, instance, errors) {
  const [status, detail] = PROBLEMS[code]
  const body = { type: 'about:blank', title: code, status, detail, instance, code }
  if (errors) body.errors = errors
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/problem+json' } })
}
const PRIVATE = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' }
const json = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...PRIVATE, ...extra } })
const noContent = () => new Response(null, { status: 204, headers: PRIVATE })
const abortError = () => new DOMException('The operation was aborted.', 'AbortError')
const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError())
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(abortError())
      },
      { once: true },
    )
  })

const { regions: REGIONS, items: ITEMS, catalog: CATALOG, unsampled, regionFactor: FACTOR } = MOCK_PRICE_CATALOG
const UNSAMPLED = new Set(unsampled)
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
/** 반올림 HALF_UP(양수 기준) */
const round1 = (value) => Math.round(value * 10) / 10

/**
 * @param {{ basePath?: string, log?: any[], delayMs?: number, authenticate?: Function, now?: () => Date }} [options]
 */
export function createWatchMockServer(options = {}) {
  const basePath = new URL(options.basePath ?? '/api/v1', 'http://mock.invalid').pathname.replace(/\/+$/, '')
  const log = options.log ?? []
  const delayMs = options.delayMs ?? 0
  const authenticate = options.authenticate ?? (async () => ({ problem: 'AUTH_UNAUTHORIZED' }))
  const now = options.now ?? (() => new Date())
  const today = () => todayInSeoul(now())
  const stamp = () => `${new Date(now().getTime() + 9 * 3_600_000).toISOString().slice(0, 19)}+09:00`

  let state
  let pending = null // { code, scope }
  const settings = { priceApi: true, actualMode: 'auto', predictionMode: 'auto' }

  // ------------------------------------------------------------ 표본 시세

  const regionOf = (code) => REGIONS.find((r) => r.regionCode === code) ?? null
  const observedDate = () => defaultMockBaseDate(today())
  const samplePrice = (regionCode, itemId) => Math.round((ITEMS[itemId]?.base ?? 1000) * (FACTOR[regionCode] ?? 1))
  /** 계열의 최신 TRADED 실측(오늘까지). 미수집 지역은 없다. */
  const latestPoint = (regionCode, itemId) =>
    UNSAMPLED.has(regionCode) || !ITEMS[itemId] ? null : { date: observedDate(), price: samplePrice(regionCode, itemId) }

  /** 상태 하나를 그 상태가 나오는 기준가·최신가로 만든다(시드·강제 모드). */
  function synthesize(status, regionCode, itemId) {
    const d = observedDate()
    const p = samplePrice(regionCode, itemId)
    const earlier = { date: addDays(d, -7), price: p }
    switch (status) {
      case 'UP':
        return { base: earlier, latest: { date: d, price: Math.round(p * 1.1) } }
      case 'DOWN':
        return { base: earlier, latest: { date: d, price: Math.round(p * 0.92) } }
      case 'UNCHANGED':
        return { base: earlier, latest: { date: d, price: p } }
      case 'NO_NEW_OBSERVATION':
        return { base: { date: d, price: p }, latest: { date: d, price: p } }
      case 'NO_BASELINE':
        return { base: null, latest: { date: d, price: p } }
      default:
        return { base: null, latest: null }
    }
  }

  /** 계약 6장 판정. base는 등록 때 저장한 값. */
  function compare(base, latest) {
    if (!latest) return { status: 'NO_PRICE', base: null, latest: null, changeAmount: null, changeRate: null }
    if (!base) return { status: 'NO_BASELINE', base: null, latest, changeAmount: null, changeRate: null }
    if (latest.date <= base.date) return { status: 'NO_NEW_OBSERVATION', base, latest, changeAmount: null, changeRate: null }
    const amount = Math.round(latest.price) - Math.round(base.price)
    const rate = Math.round(base.price) === 0 ? null : round1((amount / Math.round(base.price)) * 100)
    return { status: amount > 0 ? 'UP' : amount < 0 ? 'DOWN' : 'UNCHANGED', base, latest, changeAmount: amount, changeRate: rate }
  }

  function actualOf(row) {
    if (!settings.priceApi) return { status: 'UNAVAILABLE', base: null, latest: null, changeAmount: null, changeRate: null }
    const forced = settings.actualMode !== 'auto' ? settings.actualMode : row.seedActual
    if (forced) {
      const { base, latest } = synthesize(forced, row.regionCode, row.itemId)
      return compare(base, latest)
    }
    return compare(row.base, latestPoint(row.regionCode, row.itemId))
  }

  function predictionOf(row) {
    const status = settings.predictionMode !== 'auto' ? settings.predictionMode : (row.seedPrediction ?? 'DISABLED')
    const empty = { status, baseDate: null, targetDate: null, price: null, modelVersion: null }
    if (status === 'OUT_OF_RANGE' || status === 'NO_DATA') return { ...empty, baseDate: observedDate() }
    if (status === 'AVAILABLE') {
      return { status, baseDate: observedDate(), targetDate: row.shipDate, price: Math.round(samplePrice(row.regionCode, row.itemId) * 1.05), modelVersion: 'mock-watch-v0' }
    }
    return empty
  }

  // ------------------------------------------------------------ 저장소

  function reset() {
    const t = today()
    state = { nextGroupId: 1, nextItemId: 1, tick: 0, groups: [], items: [] }
    const group = (memberId, name, ageDays) => {
      const at = `${addDays(t, -ageDays)}T09:00:00+09:00`
      const row = { id: state.nextGroupId++, memberId, name, createdAt: at, updatedAt: at, touched: ++state.tick }
      state.groups.push(row)
      return row
    }
    const item = (g, regionCode, itemId, shipOffset, { label = null, actual, prediction } = {}) => {
      const latest = latestPoint(regionCode, itemId)
      state.items.push({
        id: state.nextItemId++,
        groupId: g.id,
        regionCode,
        itemId,
        shipDate: addDays(t, shipOffset),
        label,
        base: latest,
        seedActual: actual ?? null,
        seedPrediction: prediction ?? null,
        createdAt: g.createdAt,
        updatedAt: g.createdAt,
      })
    }
    const F = MOCK_WATCH_SEED_MEMBER
    // 그룹 1: 실측 6종(가격 정보 없음은 포항 미수집으로 계산된다)과 예측 상태 여러 개
    const g1 = group(F, '12월 출하 예정', 5)
    item(g1, '3211', 1, 14, { label: '1차', actual: 'UP', prediction: 'AVAILABLE' })
    item(g1, '3211', 1, 28, { label: '2차', actual: 'DOWN', prediction: 'OUT_OF_RANGE' })
    item(g1, '3511', 4, 7, { actual: 'UNCHANGED', prediction: 'NO_DATA' })
    item(g1, '3311', 3, 20, { actual: 'NO_NEW_OBSERVATION', prediction: 'NOT_SUPPORTED' })
    item(g1, '3711', 2, 10, { label: '포항 밭' })
    item(g1, '3211', 2, 30, { actual: 'NO_BASELINE' })
    // 그룹 2: 출하일이 지난 항목, 지금은 제공하지 않는 조합(강릉 양파)
    const g2 = group(F, '지난 출하 정리', 30)
    item(g2, '3214', 3, -3, { actual: 'UP' })
    item(g2, '3211', 4, -1, { label: '저장고 출하', actual: 'NO_NEW_OBSERVATION' })
    // 그룹 3: 빈 그룹
    group(F, '1월 출하 (빈 그룹)', 2)
    // 목록 정렬(updatedAt 내림차순)을 시드 날짜에 맞춘다: 오래된 것이 아래.
    for (const g of state.groups) g.touched = Date.parse(g.updatedAt) * 1000
  }
  reset()

  const groupsOf = (memberId) => state.groups.filter((g) => g.memberId === memberId)
  const itemsOf = (groupId) => state.items.filter((i) => i.groupId === groupId)
  /** updatedAt 갱신. 정렬 값은 초 단위 stamp보다 촘촘해야 같은 초에 바뀐 그룹도 나중 것이 위로 온다. */
  const touch = (g) => {
    g.updatedAt = stamp()
    g.touched = now().getTime() * 1000 + ++state.tick
  }

  function itemOf(row) {
    const item = ITEMS[row.itemId]
    const region = regionOf(row.regionCode)
    return {
      watchItemId: row.id,
      item: { itemId: row.itemId, name: item?.name ?? '알 수 없음', kind: item?.kind ?? null, grade: item?.grade ?? null, unit: item?.unit ?? null },
      region: { regionCode: row.regionCode, name: region?.name ?? row.regionCode },
      shipDate: row.shipDate,
      shipDatePassed: row.shipDate < today(),
      label: row.label,
      offered: settings.priceApi ? (CATALOG[row.regionCode] ?? []).includes(row.itemId) : null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      actual: actualOf(row),
      prediction: predictionOf(row),
    }
  }
  const sortItems = (rows) => [...rows].sort((a, b) => (a.shipDate < b.shipDate ? -1 : a.shipDate > b.shipDate ? 1 : a.id - b.id))
  const detailOf = (g) => ({
    groupId: g.id,
    name: g.name,
    createdAt: g.createdAt,
    updatedAt: g.updatedAt,
    priceType: 'RETAIL',
    currency: 'KRW',
    items: sortItems(itemsOf(g.id)).map(itemOf),
  })
  function summaryOf(g) {
    if (!settings.priceApi) return null
    const counts = { up: 0, down: 0, unchanged: 0, noNewObservation: 0, noBaseline: 0, noPrice: 0 }
    const keys = { UP: 'up', DOWN: 'down', UNCHANGED: 'unchanged', NO_NEW_OBSERVATION: 'noNewObservation', NO_BASELINE: 'noBaseline', NO_PRICE: 'noPrice' }
    for (const row of itemsOf(g.id)) counts[keys[actualOf(row).status]] += 1
    return counts
  }
  const listItemOf = (g) => {
    const upcoming = itemsOf(g.id)
      .map((i) => i.shipDate)
      .filter((d) => d >= today())
      .sort()
    return {
      groupId: g.id,
      name: g.name,
      itemCount: itemsOf(g.id).length,
      nextShipDate: upcoming[0] ?? null,
      summary: summaryOf(g),
      createdAt: g.createdAt,
      updatedAt: g.updatedAt,
    }
  }

  // ------------------------------------------------------------ 검증

  function readJson(init) {
    if (typeof init.body !== 'string') return { ok: false }
    try {
      const value = JSON.parse(init.body)
      return isObject(value) ? { ok: true, value } : { ok: false }
    } catch {
      return { ok: false }
    }
  }
  function nameErrors(name, field = 'name') {
    if (typeof name !== 'string') return [{ field, message: 'name은 필수입니다.' }]
    const length = trimmedCodePointCount(name)
    return length < 1 || length > WATCH_LIMITS.name ? [{ field, message: `name은 1~${WATCH_LIMITS.name}자여야 합니다.` }] : []
  }
  function shipDateErrors(value, field) {
    if (!isValidDate(value)) return [{ field, message: 'shipDate는 yyyy-MM-dd여야 합니다.' }]
    if (value < today() || value > addDays(today(), WATCH_LIMITS.shipDateMaxDays)) {
      return [{ field, message: `shipDate는 오늘부터 ${WATCH_LIMITS.shipDateMaxDays}일 안이어야 합니다.` }]
    }
    return []
  }
  function labelErrors(value, field) {
    if (value === undefined || value === null) return []
    if (typeof value !== 'string' || trimmedCodePointCount(value) > WATCH_LIMITS.label) return [{ field, message: `label은 0~${WATCH_LIMITS.label}자여야 합니다.` }]
    return []
  }
  function itemErrors(item, prefix) {
    if (!isObject(item)) return [{ field: prefix || 'body', message: '항목은 객체여야 합니다.' }]
    const at = (name) => (prefix ? `${prefix}.${name}` : name)
    const errors = []
    if (typeof item.regionCode !== 'string' || !item.regionCode.trim()) errors.push({ field: at('regionCode'), message: 'regionCode는 필수입니다.' })
    if (!Number.isSafeInteger(item.itemId) || item.itemId < 1) errors.push({ field: at('itemId'), message: 'itemId는 양의 정수여야 합니다.' })
    errors.push(...shipDateErrors(item.shipDate, at('shipDate')), ...labelErrors(item.label, at('label')))
    return errors
  }
  /** 카탈로그 검증(I-1 규칙). 문제가 없으면 null */
  function catalogProblem(item) {
    if (!Object.hasOwn(CATALOG, item.regionCode)) return 'REGION_NOT_FOUND'
    if (!ITEMS[item.itemId]) return 'ITEM_NOT_FOUND'
    if (!CATALOG[item.regionCode].includes(item.itemId)) return 'ITEM_NOT_AVAILABLE_IN_REGION'
    return null
  }
  const normLabel = (label) => (typeof label === 'string' && label.trim() ? label.trim() : null)
  const sameSeries = (a, b) => a.regionCode === b.regionCode && a.itemId === b.itemId && a.shipDate === b.shipDate

  function newItemRow(groupId, item) {
    const at = stamp()
    return {
      id: state.nextItemId++,
      groupId,
      regionCode: item.regionCode,
      itemId: item.itemId,
      shipDate: item.shipDate,
      label: normLabel(item.label),
      // 기준가: 등록 때의 최신 실측. 가격 기능이 꺼져도 DB에 실측이 있으면 기록한다(계약 6장).
      base: latestPoint(item.regionCode, item.itemId),
      seedActual: null,
      seedPrediction: null,
      createdAt: at,
      updatedAt: at,
    }
  }

  // ------------------------------------------------------------ 오류 주입·설정

  /** scope: 'write'(만들기·고치기·지우기) | 'detail'(WG-3) | 'list'(WG-1) */
  function failNext(code, scope = 'write') {
    if (!WATCH_FAIL_CODES.includes(code)) throw new TypeError(`알 수 없는 오류 코드: ${code}`)
    pending = { code, scope }
  }
  const clearFail = () => {
    pending = null
  }
  function setPriceApi(enabled) {
    settings.priceApi = Boolean(enabled)
  }
  function setActualMode(mode) {
    if (!WATCH_ACTUAL_MODES.includes(mode)) throw new TypeError(`알 수 없는 실측 모드: ${mode}`)
    settings.actualMode = mode
  }
  function setPredictionMode(mode) {
    if (!WATCH_PREDICTION_MODES.includes(mode)) throw new TypeError(`알 수 없는 예측 모드: ${mode}`)
    settings.predictionMode = mode
  }

  // ------------------------------------------------------------ 요청 처리

  async function route(method, path, init, instance) {
    const parts = path.split('/').filter(Boolean) // watch-groups, :id, items, :itemId
    if (parts[0] !== 'watch-groups' || parts.length > 4) return problem('RESOURCE_NOT_FOUND', instance)

    const authorization = new Headers(init.headers).get('Authorization')
    if (authorization === null) return problem('AUTH_UNAUTHORIZED', instance)
    const auth = await authenticate(authorization, init.signal)
    if (!auth?.me) return problem(PROBLEMS[auth?.problem] ? auth.problem : 'AUTH_UNAUTHORIZED', instance)
    const memberId = auth.me.memberId

    const idRe = /^[1-9]\d{0,14}$/
    if (parts.length >= 2 && !idRe.test(parts[1])) return problem('RESOURCE_NOT_FOUND', instance)
    if (parts.length >= 3 && parts[2] !== 'items') return problem('RESOURCE_NOT_FOUND', instance)
    if (parts.length === 4 && !idRe.test(parts[3])) return problem('RESOURCE_NOT_FOUND', instance)
    const groupId = parts.length >= 2 ? Number(parts[1]) : null
    const watchItemId = parts.length === 4 ? Number(parts[3]) : null
    const write = method !== 'GET'

    if (pending) {
      const { code, scope } = pending
      const applies = (scope === 'write' && write) || (scope === 'detail' && !write && parts.length === 2) || (scope === 'list' && !write && parts.length === 1)
      if (applies) {
        pending = null
        if (PREPARED.has(code)) {
          if (code === 'WATCH_GROUP_NOT_FOUND' && groupId !== null) {
            state.groups = state.groups.filter((g) => g.id !== groupId)
            state.items = state.items.filter((i) => i.groupId !== groupId)
          } else if (code === 'WATCH_ITEM_NOT_FOUND' && watchItemId !== null) {
            state.items = state.items.filter((i) => i.id !== watchItemId)
          } else {
            return problem(code, instance)
          }
        } else {
          return problem(code, instance)
        }
      }
    }

    // WG-1 · WG-2
    if (parts.length === 1) {
      if (method === 'GET') {
        const groups = groupsOf(memberId).sort((a, b) => b.touched - a.touched || b.id - a.id)
        return json(200, { groups: groups.map(listItemOf) })
      }
      if (method === 'POST') {
        const body = readJson(init)
        if (!body.ok) return problem('INVALID_INPUT', instance, [{ field: 'body', message: '본문은 JSON 객체여야 합니다.' }])
        const { name, items } = body.value
        const errors = nameErrors(name)
        if (items !== undefined && items !== null && !Array.isArray(items)) errors.push({ field: 'items', message: 'items는 배열이어야 합니다.' })
        const list = Array.isArray(items) ? items : []
        if (list.length > WATCH_LIMITS.itemsPerGroup) errors.push({ field: 'items', message: `items는 ${WATCH_LIMITS.itemsPerGroup}개 이하여야 합니다.` })
        else list.forEach((item, i) => errors.push(...itemErrors(item, `items[${i}]`)))
        if (errors.length) return problem('INVALID_INPUT', instance, errors)
        if (list.length > 0 && !settings.priceApi) return problem('PRICE_API_UNAVAILABLE', instance)
        for (const item of list) {
          const bad = catalogProblem(item)
          if (bad) return problem(bad, instance)
        }
        if (groupsOf(memberId).length >= WATCH_LIMITS.groups) return problem('WATCH_GROUP_LIMIT_EXCEEDED', instance)
        const trimmed = name.trim()
        if (groupsOf(memberId).some((g) => g.name === trimmed)) return problem('WATCH_GROUP_NAME_DUPLICATED', instance)
        if (list.some((a, i) => list.some((b, j) => j > i && sameSeries(a, b)))) return problem('WATCH_ITEM_DUPLICATED', instance)
        const at = stamp()
        const g = { id: state.nextGroupId++, memberId, name: trimmed, createdAt: at, updatedAt: at, touched: 0 }
        touch(g)
        state.groups.push(g)
        for (const item of list) state.items.push(newItemRow(g.id, item))
        return json(201, detailOf(g), { Location: `${basePath}/watch-groups/${g.id}` })
      }
      return problem('RESOURCE_NOT_FOUND', instance)
    }

    // 소유권: 다른 회원의 그룹은 없는 것과 같다(404).
    const group = state.groups.find((g) => g.id === groupId && g.memberId === memberId) ?? null

    // WG-3 · WG-4 · WG-5
    if (parts.length === 2) {
      if (method === 'PATCH') {
        const body = readJson(init)
        const errors = body.ok ? nameErrors(body.value.name) : [{ field: 'body', message: '본문은 JSON 객체여야 합니다.' }]
        if (errors.length) return problem('INVALID_INPUT', instance, errors)
        if (!group) return problem('WATCH_GROUP_NOT_FOUND', instance)
        const trimmed = body.value.name.trim()
        if (trimmed === group.name) return json(200, detailOf(group))
        if (groupsOf(memberId).some((g) => g.id !== group.id && g.name === trimmed)) return problem('WATCH_GROUP_NAME_DUPLICATED', instance)
        group.name = trimmed
        touch(group)
        return json(200, detailOf(group))
      }
      if (!group) return problem('WATCH_GROUP_NOT_FOUND', instance)
      if (method === 'GET') return json(200, detailOf(group))
      if (method === 'DELETE') {
        state.items = state.items.filter((i) => i.groupId !== group.id)
        state.groups = state.groups.filter((g) => g !== group)
        return noContent()
      }
      return problem('RESOURCE_NOT_FOUND', instance)
    }

    // WG-6
    if (parts.length === 3) {
      if (method !== 'POST') return problem('RESOURCE_NOT_FOUND', instance)
      const body = readJson(init)
      const errors = body.ok ? itemErrors(body.value, '') : [{ field: 'body', message: '본문은 JSON 객체여야 합니다.' }]
      if (errors.length) return problem('INVALID_INPUT', instance, errors)
      if (!group) return problem('WATCH_GROUP_NOT_FOUND', instance)
      if (!settings.priceApi) return problem('PRICE_API_UNAVAILABLE', instance)
      const bad = catalogProblem(body.value)
      if (bad) return problem(bad, instance)
      if (itemsOf(group.id).length >= WATCH_LIMITS.itemsPerGroup) return problem('WATCH_ITEM_LIMIT_EXCEEDED', instance)
      if (itemsOf(group.id).some((i) => sameSeries(i, body.value))) return problem('WATCH_ITEM_DUPLICATED', instance)
      const row = newItemRow(group.id, body.value)
      state.items.push(row)
      touch(group)
      return json(201, itemOf(row), { Location: `${basePath}/watch-groups/${group.id}/items/${row.id}` })
    }

    // WG-7 · WG-8
    const row = group ? (state.items.find((i) => i.id === watchItemId && i.groupId === group.id) ?? null) : null
    if (method === 'PATCH') {
      const body = readJson(init)
      const errors = []
      if (!body.ok) errors.push({ field: 'body', message: '본문은 JSON 객체여야 합니다.' })
      else {
        const has = (key) => Object.hasOwn(body.value, key)
        if (!has('shipDate') && !has('label')) errors.push({ field: 'body', message: 'shipDate 또는 label이 필요합니다.' })
        if (has('shipDate')) errors.push(...shipDateErrors(body.value.shipDate, 'shipDate'))
        if (has('label')) errors.push(...labelErrors(body.value.label, 'label'))
      }
      if (errors.length) return problem('INVALID_INPUT', instance, errors)
      if (!group) return problem('WATCH_GROUP_NOT_FOUND', instance)
      if (!row) return problem('WATCH_ITEM_NOT_FOUND', instance)
      const nextShip = Object.hasOwn(body.value, 'shipDate') ? body.value.shipDate : row.shipDate
      if (itemsOf(group.id).some((i) => i !== row && sameSeries(i, { ...row, shipDate: nextShip }))) return problem('WATCH_ITEM_DUPLICATED', instance)
      row.shipDate = nextShip
      if (Object.hasOwn(body.value, 'label')) row.label = normLabel(body.value.label)
      row.updatedAt = stamp()
      touch(group)
      return json(200, itemOf(row))
    }
    if (method === 'DELETE') {
      if (!group) return problem('WATCH_GROUP_NOT_FOUND', instance)
      if (!row) return problem('WATCH_ITEM_NOT_FOUND', instance)
      state.items = state.items.filter((i) => i !== row)
      touch(group)
      return noContent()
    }
    return problem('RESOURCE_NOT_FOUND', instance)
  }

  async function mockFetch(input, init = {}) {
    const method = (init.method ?? 'GET').toUpperCase()
    const url = new URL(String(input), 'http://mock.invalid')
    const entry = { method, path: url.pathname, status: 'pending' }
    log.push(entry)
    if (!url.pathname.startsWith(basePath + '/')) {
      entry.status = 404
      return problem('RESOURCE_NOT_FOUND', url.pathname)
    }
    if (delayMs > 0) await sleep(delayMs, init.signal)
    const response = await route(method, url.pathname.slice(basePath.length), init, url.pathname)
    entry.status = response.status
    return response
  }

  return {
    marker: MOCK_WATCH_MARKER,
    basePath,
    fetch: mockFetch,
    log,
    failNext,
    clearFail,
    reset,
    setPriceApi,
    setActualMode,
    setPredictionMode,
    settings: () => ({ ...settings }),
    today,
  }
}
