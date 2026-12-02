import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { effectScope } from 'vue'
import { createHttpClient } from '../src/api/httpClient.js'
import { createPriceApi } from '../src/features/prices/priceApi.js'
import { usePriceExplorer } from '../src/features/prices/usePriceExplorer.js'
import { createPriceMockServer, defaultMockBaseDate } from '../src/mocks/price/priceMockServer.js'

const TODAY = '2026-11-29'
const BASE_DATE = '2026-11-28'

function setup({ scenario = 'normal', delayFor, initial = {}, postsMode = 'item' } = {}) {
  const server = createPriceMockServer({ scenario, baseDate: BASE_DATE, delayFor })
  const api = createPriceApi(createHttpClient({ fetch: server.fetch }))
  const scope = effectScope()
  const ex = scope.run(() => usePriceExplorer(api, { today: TODAY, postsMode, immediate: false, ...initial }))
  return { server, ex, scope }
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
async function settled(ex, timeout = 3000) {
  const start = Date.now()
  const busy = () =>
    [ex.regions, ex.overview, ex.series, ex.prediction, ex.posts].some((s) => s.status === 'loading')
  await tick()
  while (busy()) {
    if (Date.now() - start > timeout) throw new Error('timeout')
    await tick(5)
  }
}

describe('usePriceExplorer', () => {
  it('지역 → 카탈로그·최신 개요 → 기간 가격·예측·관련 글을 차례로 불러온다', async () => {
    const { ex, scope } = setup()
    ex.start()
    await settled(ex)
    assert.equal(ex.regionCode.value, '3211')
    assert.equal(ex.itemId.value, 1)
    assert.equal(ex.overview.status, 'success')
    assert.equal(ex.overview.data.latest.priceType, 'RETAIL')
    assert.equal(ex.series.status, 'success')
    assert.equal(ex.series.data.request.from, '2026-09-01') // 3개월 = 90일, 양 끝 포함
    assert.equal(ex.series.data.prices[0].date, BASE_DATE) // API는 내림차순
    assert.equal(ex.prediction.status, 'empty') // 예측 없음: available false
    assert.equal(ex.posts.status, 'success')
    assert.equal(ex.posts.data.length, 2)
    assert.ok(ex.posts.data.every((p) => p.item.itemId === 1))
    scope.stop()
  })

  it('새 지역 카탈로그에 선택 품목이 없으면 첫 품목으로 바꾸고 알린다', async () => {
    const { ex, scope } = setup({ initial: { initialItemId: 3 } })
    ex.start()
    await settled(ex)
    assert.equal(ex.itemId.value, 3) // 춘천 양파
    ex.selectRegion('3214') // 강릉: 양파 없음
    await settled(ex)
    assert.equal(ex.itemId.value, 1)
    assert.match(ex.itemNotice.value, /강릉에는 양파 품목이 없어 배추 품목으로/)
    assert.equal(ex.series.data.item.itemId, 1)
    assert.equal(ex.series.data.region, '3214')
    assert.ok(ex.posts.data.every((p) => p.item.itemId === 1))
    scope.stop()
  })

  it('주소로 들어온 품목이 그 지역에 없어도 대체 사실을 알린다', async () => {
    const { ex, scope } = setup({ initial: { initialRegion: '3214', initialItemId: 3 } })
    ex.start()
    await settled(ex)
    assert.equal(ex.regionCode.value, '3214')
    assert.equal(ex.itemId.value, 1)
    assert.match(ex.itemNotice.value, /강릉에는 선택한 품목이 없어 배추 품목으로/)
    scope.stop()
  })

  it('지역 카탈로그를 불러오는 중의 품목 선택은 무시한다 (이전 지역 카탈로그 기준 선택 방지)', async () => {
    const delayFor = (path, q) => (q.get('region') === '3311' ? 40 : 2)
    const { server, ex, scope } = setup({ delayFor })
    ex.start()
    await settled(ex)
    ex.selectRegion('3311') // 청주: 사과(4) 없음
    ex.selectItem(4) // 이전(춘천) 카탈로그에는 있음
    await settled(ex)
    assert.equal(ex.itemId.value, 1)
    assert.ok(!server.log.some((e) => e.path.endsWith('/prices') && e.query.region === '3311' && e.query.itemId === '4'))
    assert.equal(ex.series.status, 'success')
    scope.stop()
  })

  it('빠른 지역 변경: 늦게 도착한 이전 지역 응답은 버린다', async () => {
    // 강릉(3214) 응답만 느리게 → 강릉 선택 직후 청주(3311)로 바꾸면 청주 결과만 남아야 한다
    const delayFor = (path, q) => (q.get('region') === '3214' ? 80 : 5)
    const { ex, scope } = setup({ delayFor })
    ex.start()
    await settled(ex)
    ex.selectRegion('3214')
    await tick(10)
    ex.selectRegion('3311')
    await settled(ex)
    await tick(120) // 취소되지 않았다면 강릉 응답이 도착했을 시간
    assert.equal(ex.regionCode.value, '3311')
    assert.equal(ex.overview.data.latest.region, '3311')
    assert.equal(ex.series.data.region, '3311')
    scope.stop()
  })

  it('빠른 기간 변경: 마지막 기간 결과만 남는다', async () => {
    const delayFor = (path, q) => (path === '/prices' && q.get('from') === '2025-11-30' ? 80 : 5)
    const { ex, scope } = setup({ delayFor })
    ex.start()
    await settled(ex)
    ex.selectPeriod('1y') // from 2025-11-30 (느림)
    await tick(10)
    ex.selectPeriod('1m')
    await settled(ex)
    await tick(120)
    assert.equal(ex.period.value, '1m')
    assert.equal(ex.series.data.request.from, '2026-10-31')
    assert.equal(ex.series.data.prices.length, 29) // 10-31 ~ 11-28 (기준일 이후 값 없음)
    scope.stop()
  })

  it('미수집 지역: 개요 items [] · 기간 가격 empty, 0원을 만들지 않는다', async () => {
    const { ex, scope } = setup()
    ex.start()
    await settled(ex)
    ex.selectRegion('3711') // 포항: 지원하지만 미수집
    await settled(ex)
    assert.equal(ex.overview.status, 'success')
    assert.equal(ex.overview.data.latest.baseDate, null)
    assert.deepEqual(ex.overview.data.latest.items, [])
    assert.equal(ex.series.status, 'empty')
    assert.equal(ex.series.data.latest, null)
    scope.stop()
  })

  it('결측 시나리오: 값 없는 상태는 price null, 비교 불가는 changeAmount null', async () => {
    const { ex, scope } = setup({ scenario: 'missing' })
    ex.start()
    await settled(ex)
    const rows = ex.overview.data.latest.items
    const onion = rows.find((r) => r.item.itemId === 3)
    assert.equal(onion.price, null)
    assert.equal(onion.status, 'MISSING')
    assert.equal(onion.changeAmount, null)
    const radish = rows.find((r) => r.item.itemId === 2)
    assert.equal(typeof radish.price, 'number')
    assert.equal(radish.changeAmount, null)
    assert.equal(radish.changeRate, null)
    const statuses = new Set(ex.series.data.prices.map((p) => p.status))
    for (const s of ['TRADED', 'CLOSED']) assert.ok(statuses.has(s), s)
    assert.ok(ex.series.data.prices.filter((p) => p.status !== 'TRADED').every((p) => p.price === null))
    scope.stop()
  })

  it('오류 후 재시도: 첫 개요 요청 500 → retryOverview 성공', async () => {
    const { ex, scope } = setup({ scenario: 'error-once' })
    ex.start()
    await settled(ex)
    assert.equal(ex.overview.status, 'error')
    assert.equal(ex.overview.error.status, 500)
    ex.retryOverview()
    await settled(ex)
    assert.equal(ex.overview.status, 'success')
    // 기간 가격도 첫 요청은 500
    assert.equal(ex.series.status, 'error')
    ex.retrySeries()
    await settled(ex)
    assert.equal(ex.series.status, 'success')
    scope.stop()
  })

  it('예측 시나리오: 신뢰구간 없이 예측값만 받는다', async () => {
    const { ex, scope } = setup({ scenario: 'prediction' })
    ex.start()
    await settled(ex)
    assert.equal(ex.prediction.status, 'success')
    assert.equal(ex.prediction.data.predictions[0].date, '2026-11-30')
    assert.ok(ex.prediction.data.predictions.every((p) => p.lowerBound === null && p.upperBound === null))
    scope.stop()
  })

  it('홈(recent): 최근 글은 품목과 무관하게 한 번만 불러온다', async () => {
    const { server, ex, scope } = setup({ postsMode: 'recent' })
    ex.start()
    await settled(ex)
    ex.selectItem(2)
    await settled(ex)
    const postRequests = server.log.filter((e) => e.path.endsWith('/posts'))
    assert.equal(postRequests.length, 1)
    assert.equal(postRequests[0].query.itemId, undefined)
    assert.equal(ex.posts.data.length, 2)
    scope.stop()
  })
})

describe('가격 mock 기본 기준일', () => {
  // 회귀: 기준일이 '어제'였을 때 월요일에는 일요일(휴장)이 기준일이 되어 모든 최신 값이 휴장으로 보였다.
  it('어느 요일에 열어도 기준일은 일요일이 아니고 결측 시나리오의 양파 최신 값은 결측이다', async () => {
    for (let d = 30; d <= 36; d += 1) {
      const today = new Date(Date.UTC(2026, 10, d)).toISOString().slice(0, 10) // 2026-11-30(월) ~ 12-06(일)
      const baseDate = defaultMockBaseDate(today)
      assert.notEqual(new Date(`${baseDate}T00:00:00Z`).getUTCDay(), 0, `${today} → ${baseDate}`)
      assert.ok(baseDate < today, `${today} → ${baseDate}`)
      const server = createPriceMockServer({ scenario: 'missing', baseDate })
      const latest = await (await server.fetch('/api/v1/prices/latest?region=3211')).json()
      const onion = latest.items.find((r) => r.item.itemId === 3)
      assert.equal(onion.status, 'MISSING', today)
      assert.equal(onion.price, null, today)
    }
  })
})
