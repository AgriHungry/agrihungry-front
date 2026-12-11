import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { effectScope } from 'vue'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createPriceApi } from '../src/features/prices/priceApi.js'
import { usePriceExplorer } from '../src/features/prices/usePriceExplorer.js'
import { createPriceMockServer } from '../src/mocks/price/priceMockServer.js'

// 개발용 가격 mock이 API 명세 v2 §5(I-1~I-4)·§7(오류 코드)·15 D33과 맞는지 확인한다.
// 명세에 없는 부분(오류가 겹칠 때 우선순위, region 빈 값, I-4 기간 생략 시 범위의 최종값, D33 탐색 한도)은
// 확정값이 아니므로 여기서 고정하지 않는다.

const BASE_DATE = '2026-11-28' // 토요일
const DAY_MS = 86_400_000
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)

function setup(scenario = 'normal') {
  const server = createPriceMockServer({ scenario, baseDate: BASE_DATE })
  const api = createPriceApi(createHttpClient({ env: mockEnv(server.fetch) }))
  const get = async (pathAndQuery) => {
    const res = await server.fetch(`/api/v1${pathAndQuery}`)
    return { status: res.status, type: res.headers.get('Content-Type'), body: await res.json() }
  }
  return { server, api, get }
}

async function expectProblem(get, pathAndQuery, status, code) {
  const res = await get(pathAndQuery)
  assert.equal(res.status, status, pathAndQuery)
  assert.equal(res.type, 'application/problem+json', pathAndQuery)
  assert.equal(res.body.code, code, pathAndQuery)
  assert.equal(res.body.status, status, pathAndQuery)
  assert.equal(res.body.instance, `/api/v1${pathAndQuery.split('?')[0]}`)
  return res.body
}

describe('가격 mock I-1 품목 카탈로그', () => {
  it('region을 생략하면 전체 서비스 품목 합집합을 중복 없이 반환한다 (게시글 태그용)', async () => {
    const { api } = setup()
    const items = await api.getItems({}) // region undefined → 쿼리에서 빠진다
    const ids = items.map((i) => i.itemId)
    assert.equal(new Set(ids).size, ids.length)
    // 지역별 카탈로그를 모두 덮는다
    const regions = await api.getRegions()
    for (const { regionCode } of regions) {
      for (const item of await api.getItems({ region: regionCode })) assert.ok(ids.includes(item.itemId), `${regionCode}:${item.itemId}`)
    }
    for (const item of items) assert.deepEqual(Object.keys(item).sort(), ['grade', 'itemId', 'kind', 'name', 'unit'])
  })

  it('지원하지 않는 지역은 404 REGION_NOT_FOUND', async () => {
    const { get } = setup()
    await expectProblem(get, '/items?region=9999', 404, 'REGION_NOT_FOUND')
  })
})

describe('가격 mock 지역 코드는 신뢰할 수 없는 문자열', () => {
  // 객체 프로토타입 속성 이름을 지원 지역으로 오인해 예외가 나지 않아야 한다.
  const PROTO_NAMES = ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']
  const paths = (region) => [
    `/items?region=${region}`,
    `/prices/latest?region=${region}`,
    `/prices?region=${region}&itemId=1&from=2026-11-01&to=2026-11-28`,
    `/price-predictions?region=${region}&itemId=1`,
  ]

  it('I-1~I-4: 프로토타입 이름 지역은 404 REGION_NOT_FOUND', async () => {
    const { get } = setup()
    for (const name of PROTO_NAMES) {
      for (const path of paths(name)) await expectProblem(get, path, 404, 'REGION_NOT_FOUND')
    }
  })

  it('I-1~I-4: 지원 지역은 그대로 200', async () => {
    const { get } = setup()
    for (const path of paths('3211')) {
      const res = await get(path)
      assert.equal(res.status, 200, path)
    }
  })
})

describe('가격 mock 형식 오류 400과 없는 자원 404 구분', () => {
  it('I-2: region 누락은 400 INVALID_INPUT(field region), 미지원 지역은 404 REGION_NOT_FOUND', async () => {
    const { get } = setup()
    const bad = await expectProblem(get, '/prices/latest', 400, 'INVALID_INPUT')
    assert.deepEqual(bad.errors.map((e) => e.field), ['region'])
    await expectProblem(get, '/prices/latest?region=9999', 404, 'REGION_NOT_FOUND')
  })

  it('I-3: 형식 오류는 400, 없는 지역·품목·지역에 없는 품목은 각각의 404', async () => {
    const { get } = setup()
    const range = 'from=2026-11-01&to=2026-11-28'
    for (const q of [
      `itemId=abc&region=3211&${range}`,
      `itemId=0&region=3211&${range}`,
      `itemId=1.5&region=3211&${range}`,
      `region=3211&${range}`,
      `itemId=1&${range}`,
      'itemId=1&region=3211&from=2026-13-01&to=2026-11-28',
      'itemId=1&region=3211&from=20261101&to=2026-11-28',
      'itemId=1&region=3211&from=2026-11-28&to=2026-11-01',
    ]) {
      await expectProblem(get, `/prices?${q}`, 400, 'INVALID_INPUT')
    }
    await expectProblem(get, `/prices?itemId=1&region=9999&${range}`, 404, 'REGION_NOT_FOUND')
    await expectProblem(get, `/prices?itemId=99&region=3211&${range}`, 404, 'ITEM_NOT_FOUND')
    // 양파(3)는 서비스 품목이지만 강릉(3214) 카탈로그에 없다
    await expectProblem(get, `/prices?itemId=3&region=3214&${range}`, 404, 'ITEM_NOT_AVAILABLE_IN_REGION')
  })

  it('I-4: I-3과 같은 404 코드를 쓰고, 기간은 두 값을 함께 지정하거나 함께 생략한다', async () => {
    const { get } = setup('prediction')
    await expectProblem(get, '/price-predictions?itemId=1&region=9999', 404, 'REGION_NOT_FOUND')
    await expectProblem(get, '/price-predictions?itemId=99&region=3211', 404, 'ITEM_NOT_FOUND')
    await expectProblem(get, '/price-predictions?itemId=3&region=3214', 404, 'ITEM_NOT_AVAILABLE_IN_REGION')
    await expectProblem(get, '/price-predictions?itemId=1&region=3211&from=2026-12-01', 400, 'INVALID_INPUT')
    await expectProblem(get, '/price-predictions?itemId=1&region=3211&to=2026-12-01', 400, 'INVALID_INPUT')
    const omitted = await get('/price-predictions?itemId=1&region=3211')
    assert.equal(omitted.status, 200)
    assert.equal(omitted.body.available, true)
    assert.ok(omitted.body.predictions.length > 0)
    assert.ok(omitted.body.predictions.every((p) => p.date > BASE_DATE)) // 대상일은 기준일 이후
  })

  it('HTTP 클라이언트를 거치면 404 코드가 ApiError.code로 화면 쪽에 전달된다', async () => {
    const { api } = setup()
    await assert.rejects(
      api.getSeries({ itemId: 3, region: '3214', from: '2026-11-01', to: BASE_DATE }),
      (error) => error.kind === 'http' && error.status === 404 && error.code === 'ITEM_NOT_AVAILABLE_IN_REGION',
    )
  })
})

describe('가격 mock I-4 interval', () => {
  it('예측이 있으면 interval은 명세의 "DAY", 없으면 null', async () => {
    const { api } = setup('prediction')
    const query = { itemId: 1, region: '3211', from: addDays(BASE_DATE, 1), to: addDays(BASE_DATE, 7) }
    const body = await api.getPredictions(query)
    assert.equal(body.interval, 'DAY')
    assert.equal(body.predictions.length, 7)
    const none = await setup('normal').api.getPredictions(query)
    assert.equal(none.available, false)
    assert.equal(none.interval, null)
    assert.deepEqual(none.predictions, [])
  })
})

describe('가격 mock D33 직전 유효 거래 가격', () => {
  it('휴장·미거래를 14일보다 길게 건너뛰어도 직전 유효 거래 가격과 비교한다', async () => {
    const { api } = setup('missing')
    const overview = await api.getLatest({ region: '3211' })
    const apple = overview.items.find((r) => r.item.itemId === 4)
    assert.equal(apple.status, 'TRADED')
    assert.ok(apple.comparisonDate < addDays(BASE_DATE, -14), apple.comparisonDate)

    // 비교일은 기준일 이전 마지막 TRADED 날짜이고, 그 사이에는 유효 가격이 없다
    const series = await api.getSeries({ itemId: 4, region: '3211', from: addDays(BASE_DATE, -60), to: BASE_DATE })
    const previous = series.prices.filter((p) => p.date < BASE_DATE)
    const lastTraded = previous.find((p) => p.status === 'TRADED')
    assert.equal(apple.comparisonDate, lastTraded.date)
    assert.ok(previous.filter((p) => p.date > lastTraded.date).every((p) => p.price === null))
    assert.equal(apple.changeAmount, apple.price - lastTraded.price)
    // I-3 latest와 I-2 행은 같은 규칙
    const { date: _date, ...latest } = series.latest
    const { item: _item, unit: _unit, ...row } = apple
    assert.deepEqual(latest, row)
  })

  it('직전 유효 거래 가격이 없으면 현재가가 있어도 비교 3필드가 모두 null이다', async () => {
    const { api } = setup('missing')
    const overview = await api.getLatest({ region: '3211' })
    const radish = overview.items.find((r) => r.item.itemId === 2)
    assert.equal(typeof radish.price, 'number')
    assert.deepEqual([radish.comparisonDate, radish.changeAmount, radish.changeRate], [null, null, null])
    // 감자는 기준일에 처음 수집된 표본: 그 이전 행이 없다
    const series = await api.getSeries({ itemId: 2, region: '3211', from: addDays(BASE_DATE, -30), to: BASE_DATE })
    assert.deepEqual(series.prices.map((p) => p.date), [BASE_DATE])
  })
})

describe('가격 화면 시나리오 유지 (usePriceExplorer + mock)', () => {
  const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
  async function settled(ex) {
    await tick()
    while ([ex.regions, ex.overview, ex.series, ex.prediction, ex.posts].some((s) => s.status === 'loading')) await tick(5)
  }

  it('결측 시나리오에서 사과를 고르면 오래된 비교일의 증감과 기간 가격을 보여 준다', async () => {
    const { api } = setup('missing')
    const scope = effectScope()
    const ex = scope.run(() => usePriceExplorer(api, { today: addDays(BASE_DATE, 1), immediate: false }))
    ex.start()
    await settled(ex)
    ex.selectItem(4)
    await settled(ex)
    assert.equal(ex.series.status, 'success')
    assert.equal(ex.series.data.item.itemId, 4)
    assert.ok(ex.series.data.latest.comparisonDate < addDays(BASE_DATE, -14))
    assert.equal(typeof ex.series.data.latest.changeAmount, 'number')
    scope.stop()
  })

  it('예측 시나리오에서 화면 요청(기간 지정)은 interval DAY 예측을 받는다', async () => {
    const { api } = setup('prediction')
    const scope = effectScope()
    const ex = scope.run(() => usePriceExplorer(api, { today: addDays(BASE_DATE, 1), immediate: false }))
    ex.start()
    await settled(ex)
    assert.equal(ex.prediction.status, 'success')
    assert.equal(ex.prediction.data.interval, 'DAY')
    scope.stop()
  })
})
