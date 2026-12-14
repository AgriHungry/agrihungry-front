import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { effectScope } from 'vue'
import { ApiError } from '../src/api/ApiError.js'
import { describeApiError } from '../src/api/errorPresentation.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { LIVE_PRICE_NOTICE, createLivePriceSource } from '../src/features/prices/livePriceSource.js'
import { createPriceApi } from '../src/features/prices/priceApi.js'
import { withPriceContract } from '../src/features/prices/priceContract.js'
import { usePriceExplorer } from '../src/features/prices/usePriceExplorer.js'

/**
 * SCRUM-47: 실제 API 소스(VITE_PRICE_API=live)와 최소 계약 검사.
 * 실제 BE·공공 API는 호출하지 않는다. 응답은 API 명세 v2 I-0~I-4·P-1 예시 모양을 손으로 옮긴 가짜 fetch다.
 * (mock 서버 모듈을 쓰지 않아 mock 데이터가 실제 소스 경로에 섞이지 않는 것도 함께 확인한다.)
 */

const TODAY = '2026-11-29'
const BASE = '/api/v1'

const contract = {
  '/price-regions': () => [{ regionCode: '3211', name: '춘천' }],
  '/items': () => [{ itemId: 1, name: '배추', kind: '가을', grade: '상품', unit: '1포기' }],
  '/prices/latest': (q) => ({
    region: q.get('region'),
    baseDate: '2026-11-27',
    source: 'KAMIS',
    priceType: 'RETAIL',
    currency: 'KRW',
    collectedAt: '2026-11-27T09:10:00+09:00',
    items: [
      {
        item: { itemId: 1, name: '배추' },
        unit: '1포기',
        price: 3800,
        status: 'TRADED',
        comparisonDate: '2026-11-26',
        changeAmount: 100,
        changeRate: 2.7,
      },
    ],
  }),
  '/prices': (q) => ({
    item: { itemId: Number(q.get('itemId')), name: '배추' },
    region: q.get('region'),
    unit: '1포기',
    source: 'KAMIS',
    priceType: 'RETAIL',
    currency: 'KRW',
    collectedAt: '2026-11-27T09:10:00+09:00',
    latest: { date: '2026-11-27', price: 3800, status: 'TRADED', comparisonDate: '2026-11-26', changeAmount: 100, changeRate: 2.7 },
    prices: [
      { date: '2026-11-27', price: 3800, status: 'TRADED' },
      { date: '2026-11-26', price: 3700, status: 'TRADED' },
      { date: '2026-11-25', price: null, status: 'MISSING' },
    ],
  }),
  '/price-predictions': (q) => ({
    item: { itemId: Number(q.get('itemId')), name: '배추' },
    region: q.get('region'),
    unit: '1포기',
    source: 'KAMIS',
    priceType: 'RETAIL',
    currency: 'KRW',
    available: false,
    baseDate: null,
    generatedAt: null,
    modelVersion: null,
    interval: null,
    predictions: [],
  }),
  '/posts': (q) => ({
    content: [
      {
        postId: 101,
        category: 'CROP',
        item: q.get('itemId') ? { itemId: Number(q.get('itemId')), name: '배추' } : null,
        title: '배추 출하 시기',
        excerpt: '…',
        thumbnailUrl: null,
        author: { memberId: 7, nickname: '농부', profileImageUrl: null, withdrawn: false },
        viewCount: 3,
        likeCount: 1,
        commentCount: 0,
        edited: false,
        createdAt: '2026-11-27T10:00:00+09:00',
      },
    ],
    page: Number(q.get('page')),
    size: Number(q.get('size')),
    totalElements: 1,
    totalPages: 1,
  }),
}

const json = (status, body, type = 'application/json') =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': type } })

/** 계약 모양 응답을 돌려주는 가짜 BE. override(path)가 Response를 주면 그것을 쓴다. */
function fakeBackend(override = () => null) {
  const calls = []
  const fetch = async (url, init) => {
    const u = new URL(url, 'http://fe.invalid')
    calls.push({ path: u.pathname, query: Object.fromEntries(u.searchParams), method: init.method })
    const path = u.pathname.slice(BASE.length)
    const custom = override(path, u.searchParams)
    if (custom) return custom
    const handler = contract[path]
    if (!handler) {
      return json(404, { type: 'about:blank', title: 'Not Found', status: 404, code: 'RESOURCE_NOT_FOUND' }, 'application/problem+json')
    }
    return json(200, handler(u.searchParams))
  }
  return { fetch, calls }
}

function setup(override, postsMode = 'item') {
  const backend = fakeBackend(override)
  const source = createLivePriceSource({ client: createHttpClient({ baseUrl: BASE, env: mockEnv(backend.fetch) }) })
  const scope = effectScope()
  const ex = scope.run(() => usePriceExplorer(source.api, { today: TODAY, postsMode, immediate: false }))
  return { backend, source, ex, scope }
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
async function settled(ex, timeout = 3000) {
  const start = Date.now()
  const busy = () => [ex.regions, ex.overview, ex.series, ex.prediction, ex.posts].some((s) => s.status === 'loading')
  await tick()
  while (busy()) {
    if (Date.now() - start > timeout) throw new Error('timeout')
    await tick(5)
  }
}

describe('createLivePriceSource (SCRUM-47)', () => {
  it('실제 소스는 live로 표시되고 mock 안내 문구를 쓰지 않는다', () => {
    const { source } = setup()
    assert.equal(source.kind, 'live')
    assert.equal(source.notice, LIVE_PRICE_NOTICE)
    assert.doesNotMatch(source.notice, /mock|표본/)
    // 사용자 안내에는 내부 설정 이름·경로를 노출하지 않는다 (VITE_*, /api, URL)
    assert.doesNotMatch(source.notice, /VITE_|API_BASE|\/api|https?:|localhost/i)
    assert.match(source.notice, /KAMIS/)
    assert.match(source.notice, /소매가/)
    assert.equal(source.scenario, null)
    assert.deepEqual(source.log, [])
  })

  it('client.get이 없으면 만들지 않는다', () => {
    assert.throws(() => createLivePriceSource({ client: null }), TypeError)
  })

  it('지역·품목 선택 → 계약 경로·쿼리로 최신·기간 실측과 품목 관련 글을 불러온다', async () => {
    const { backend, ex, scope } = setup()
    ex.start()
    await settled(ex)
    assert.equal(ex.overview.status, 'success')
    assert.equal(ex.overview.data.latest.source, 'KAMIS')
    assert.equal(ex.overview.data.latest.priceType, 'RETAIL')
    assert.equal(ex.series.status, 'success')
    assert.equal(ex.series.data.prices[2].price, null) // 결측은 0으로 바꾸지 않는다
    assert.equal(ex.prediction.status, 'empty') // available:false
    assert.equal(ex.posts.status, 'success')
    assert.equal(ex.posts.data[0].postId, 101)

    const byPath = Object.fromEntries(backend.calls.map((c) => [c.path, c]))
    assert.deepEqual(Object.keys(byPath).sort(), [
      '/api/v1/items',
      '/api/v1/posts',
      '/api/v1/price-predictions',
      '/api/v1/price-regions',
      '/api/v1/prices',
      '/api/v1/prices/latest',
    ])
    assert.ok(backend.calls.every((c) => c.method === 'GET'))
    assert.deepEqual(byPath['/api/v1/items'].query, { region: '3211' })
    assert.deepEqual(byPath['/api/v1/prices/latest'].query, { region: '3211' })
    assert.deepEqual(byPath['/api/v1/prices'].query, { itemId: '1', region: '3211', from: '2026-09-01', to: TODAY })
    assert.deepEqual(byPath['/api/v1/posts'].query, { itemId: '1', page: '1', size: '2' })
    scope.stop()
  })

  it('홈(recent): 관련 글은 품목 없이 page=1·size=4로 한 번 요청한다', async () => {
    const { backend, ex, scope } = setup(undefined, 'recent')
    ex.start()
    await settled(ex)
    const posts = backend.calls.filter((c) => c.path === '/api/v1/posts')
    assert.equal(posts.length, 1)
    // SCRUM-137: v5.1 PC 홈은 최근 글 4건(모바일은 CSS로 2건)
    assert.deepEqual(posts[0].query, { page: '1', size: '4' })
    scope.stop()
  })

  it('BE에 가격 경로가 아직 없으면(404 RESOURCE_NOT_FOUND) 오류 상태이고 데이터를 만들지 않는다', async () => {
    // 현재 BE origin/dev(3b9c5df)에는 가격·게시글 컨트롤러가 없다. 그 상태를 흉내 낸다.
    const notReady = () =>
      json(404, { title: 'Not Found', status: 404, code: 'RESOURCE_NOT_FOUND' }, 'application/problem+json')
    const { ex, scope } = setup(notReady, 'recent')
    ex.start()
    await settled(ex)
    assert.equal(ex.regions.status, 'error')
    assert.equal(ex.regions.data, null)
    assert.equal(ex.regions.error.status, 404)
    assert.equal(ex.regions.error.code, 'RESOURCE_NOT_FOUND')
    assert.equal(describeApiError(ex.regions.error).kind, 'notFound')
    assert.equal(ex.posts.status, 'error')
    assert.equal(ex.overview.status, 'idle')
    scope.stop()
  })

  it('SPA fallback HTML(200 text/html)은 응답 오류로 처리한다', async () => {
    const html = () => new Response('<!doctype html><title>app</title>', { status: 200, headers: { 'content-type': 'text/html' } })
    const { ex, scope } = setup(html)
    ex.start()
    await settled(ex)
    assert.equal(ex.regions.status, 'error')
    assert.equal(describeApiError(ex.regions.error).kind, 'invalidResponse')
    scope.stop()
  })

  it('KAMIS 소매가가 아닌 최신 개요 응답은 KAMIS 소매가로 표시하지 않고 오류로 바꾼다', async () => {
    const wholesale = (path, q) =>
      path === '/prices/latest' ? json(200, { ...contract['/prices/latest'](q), priceType: 'WHOLESALE' }) : null
    const { ex, scope } = setup(wholesale)
    ex.start()
    await settled(ex)
    assert.equal(ex.overview.status, 'error')
    assert.equal(ex.overview.data, null)
    assert.equal(ex.overview.error.code, 'CONTRACT_MISMATCH')
    assert.equal(describeApiError(ex.overview.error).kind, 'invalidResponse')
    assert.equal(ex.series.status, 'idle') // 품목이 정해지지 않아 기간 가격을 요청하지 않는다
    scope.stop()
  })

  it('I-2 최신 개요의 currency가 없으면 원으로 표시하지 않고 오류로 바꾼다', async () => {
    const noCurrency = (path, q) => {
      if (path !== '/prices/latest') return null
      const { currency, ...rest } = contract['/prices/latest'](q)
      return json(200, rest)
    }
    const { ex, scope } = setup(noCurrency)
    ex.start()
    await settled(ex)
    assert.equal(ex.overview.status, 'error')
    assert.equal(ex.overview.data, null)
    assert.equal(ex.overview.error.code, 'CONTRACT_MISMATCH')
    assert.match(ex.overview.error.cause.message, /KRW/)
    assert.equal(describeApiError(ex.overview.error).kind, 'invalidResponse')
    scope.stop()
  })

  it('I-3 기간 가격의 currency가 KRW가 아니면 원으로 표시하지 않고 오류로 바꾼다 (I-2는 정상)', async () => {
    const usd = (path, q) => (path === '/prices' ? json(200, { ...contract['/prices'](q), currency: 'USD' }) : null)
    const { backend, ex, scope } = setup(usd)
    ex.start()
    await settled(ex)
    assert.equal(ex.overview.status, 'success') // I-2는 KRW라 그대로 표시
    assert.ok(backend.calls.some((c) => c.path === '/api/v1/prices'))
    assert.equal(ex.series.status, 'error')
    assert.equal(ex.series.data, null)
    assert.equal(ex.series.error.code, 'CONTRACT_MISMATCH')
    assert.equal(describeApiError(ex.series.error).kind, 'invalidResponse')
    scope.stop()
  })
})

describe('withPriceContract', () => {
  const okApi = () => {
    const backend = fakeBackend()
    return withPriceContract(createPriceApi(createHttpClient({ baseUrl: BASE, env: mockEnv(backend.fetch) })))
  }
  const apiReturning = (body) =>
    withPriceContract({
      getRegions: async () => body,
      getItems: async () => body,
      getLatest: async () => body,
      getSeries: async () => body,
      getPosts: async () => body,
      getPredictions: async () => body,
    })
  const rejectsContract = (promise) =>
    assert.rejects(promise, (e) => e instanceof ApiError && e.kind === 'parse' && e.code === 'CONTRACT_MISMATCH')

  it('계약 모양 응답은 그대로 통과한다', async () => {
    const api = okApi()
    assert.equal((await api.getRegions()).length, 1)
    assert.equal((await api.getItems({ region: '3211' })).length, 1)
    assert.equal((await api.getLatest({ region: '3211' })).items.length, 1)
    assert.equal((await api.getSeries({ itemId: 1, region: '3211', from: '2026-11-01', to: TODAY })).prices.length, 3)
    assert.equal((await api.getPosts({ itemId: 1 })).content.length, 1)
  })

  it('미수집 지역(I-2 baseDate·collectedAt null, items [])과 자료 없는 조합(I-3 latest null, prices [])을 허용한다', async () => {
    const meta = { source: 'KAMIS', priceType: 'RETAIL', currency: 'KRW', collectedAt: null }
    const latest = { region: '3711', baseDate: null, ...meta, items: [] }
    const series = { item: { itemId: 1, name: '배추' }, region: '3711', unit: '1포기', ...meta, latest: null, prices: [] }
    assert.equal(await apiReturning(latest).getLatest({}), latest)
    assert.equal(await apiReturning(series).getSeries({}), series)
  })

  it('목록 자리에 배열이 아니면 거부한다 (빈 화면으로 잘못 보이지 않게)', async () => {
    const api = apiReturning({ content: [] })
    await rejectsContract(api.getRegions({}))
    await rejectsContract(api.getItems({}))
    await rejectsContract(apiReturning([]).getPosts({}))
    await rejectsContract(apiReturning(null).getPosts({}))
  })

  it('I-2·I-3의 source·priceType·currency·배열 모양이 다르면 거부하고 사유는 서버 원문 자리에 넣지 않는다', async () => {
    const good = { source: 'KAMIS', priceType: 'RETAIL', currency: 'KRW', items: [], prices: [], latest: null }
    // 기준 객체 자체는 두 경로 모두 통과해야 아래 거부가 해당 필드 때문임이 보장된다
    assert.equal(await apiReturning(good).getLatest({}), good)
    assert.equal(await apiReturning(good).getSeries({}), good)
    const { currency: _omit, ...noCurrency } = good
    for (const bad of [
      null,
      [],
      { ...good, source: 'MOCK' },
      { ...good, source: undefined },
      { ...good, priceType: 'WHOLESALE' },
      noCurrency,
      { ...good, currency: null },
      { ...good, currency: '' },
      { ...good, currency: 'USD' },
      { ...good, currency: 'krw' },
      { ...good, currency: 'KRW ' },
    ]) {
      await rejectsContract(apiReturning(bad).getLatest({}))
      await rejectsContract(apiReturning(bad).getSeries({}))
    }
    await rejectsContract(apiReturning({ ...good, items: null }).getLatest({}))
    await rejectsContract(apiReturning({ ...good, prices: null }).getSeries({}))
    await rejectsContract(apiReturning({ ...good, latest: 3800 }).getSeries({}))
    const error = await apiReturning({ ...good, source: 'MOCK' }).getLatest({}).catch((e) => e)
    assert.equal(error.detail, null)
    assert.equal(error.title, null)
    assert.match(error.cause.message, /KAMIS/)
    const currencyError = await apiReturning({ ...good, currency: 'USD' }).getSeries({}).catch((e) => e)
    assert.equal(currencyError.detail, null)
    assert.equal(currencyError.title, null)
    assert.match(currencyError.cause.message, /KRW/)
  })

  it('요청 취소와 HTTP 오류는 감싸지 않고 그대로 전달한다', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
    const http = new ApiError({ kind: 'http', status: 503, code: 'X' })
    const failing = (err) => withPriceContract({ getLatest: async () => Promise.reject(err) })
    await assert.rejects(failing(abort).getLatest({}), (e) => e === abort)
    await assert.rejects(failing(http).getLatest({}), (e) => e === http)
  })
})
