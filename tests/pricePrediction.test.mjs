import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { effectScope } from 'vue'
import { ApiError } from '../src/api/ApiError.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { describePrediction, isPredictionUnavailable } from '../src/features/prices/predictionView.js'
import { createPriceApi } from '../src/features/prices/priceApi.js'
import { createPriceContractChecks, priceContractChecks, withPriceContract } from '../src/features/prices/priceContract.js'
import { toChartPoints } from '../src/features/prices/priceFormat.js'
import { usePriceExplorer } from '../src/features/prices/usePriceExplorer.js'
import { createPriceMockServer } from '../src/mocks/price/priceMockServer.js'

/**
 * SCRUM-48: 예측(I-4) 계약 검사·상태 구분·조회 범위·차트와 표. 값은 전부 합성이며 실제 KAMIS 측정값·ML 산출물이 아니다.
 * 응답 모양은 BE docs/price/price-read-api.md 8.2를 손으로 옮긴 것이고 실제 BE는 호출하지 않는다.
 */

const TODAY = '2026-11-29'
const BASE_DATE = '2026-11-28'

/** BE 8.2 응답 예(합성 값) */
const response = (patch = {}) => ({
  item: { itemId: 1, name: '합성배추' },
  region: '9001',
  unit: '1포기',
  source: 'KAMIS',
  priceType: 'RETAIL',
  currency: 'KRW',
  available: true,
  baseDate: '2026-11-20',
  generatedAt: '2026-11-20T09:30:00+09:00',
  modelVersion: 'v1',
  interval: 'DAY',
  predictions: [{ date: '2026-11-21', price: 3900, lowerBound: null, upperBound: null }],
  ...patch,
})
const noBatch = () =>
  response({ available: false, baseDate: null, generatedAt: null, modelVersion: null, interval: null, predictions: [] })
const outOfRange = () => response({ available: false, predictions: [] })
const point = (date, price = 1000) => ({ date, price, lowerBound: null, upperBound: null })

describe('I-4 계약 검사', () => {
  const check = (body) => priceContractChecks.getPredictions(body)
  const rejects = (body, label) =>
    assert.throws(
      () => check(body),
      (e) => e instanceof ApiError && e.kind === 'parse' && e.code === 'CONTRACT_MISMATCH' && e.detail === null,
      label,
    )
  const without = (key) => {
    const body = response()
    delete body[key]
    return body
  }

  it('BE 8.2의 세 모양(예측 있음·배치 없음·기간에 점 없음)은 그대로 통과한다', () => {
    for (const body of [response(), noBatch(), outOfRange()]) assert.equal(check(body), body)
  })

  it('배치 필드 generatedAt·modelVersion·interval은 null을 허용하고, 연속하지 않는 점·0원·소수 초 시각도 통과한다', () => {
    const body = response({
      generatedAt: null,
      modelVersion: null,
      interval: null,
      predictions: [point('2026-11-21', 0), point('2026-12-18')],
    })
    assert.equal(check(body), body)
    assert.ok(check(response({ generatedAt: '2026-11-20T09:30:00.123456+09:00' })))
  })

  it('lowerBound·upperBound에 값이 와도 거부하지 않는다 (그리지 않음은 차트 테스트)', () => {
    assert.ok(check(response({ predictions: [{ date: '2026-11-21', price: 10, lowerBound: 1, upperBound: 99 }] })))
  })

  it('source·priceType·currency는 I-3과 같게 검사하고, 합성 계약은 SYNTHETIC만 받는다', () => {
    for (const patch of [{ source: 'SYNTHETIC' }, { source: undefined }, { priceType: 'WHOLESALE' }, { currency: 'USD' }]) {
      rejects(response(patch), JSON.stringify(patch))
    }
    const synthetic = createPriceContractChecks('SYNTHETIC')
    assert.ok(synthetic.getPredictions(response({ source: 'SYNTHETIC' })))
    assert.throws(() => synthetic.getPredictions(response()), (e) => e.code === 'CONTRACT_MISMATCH')
  })

  it('필수 필드가 없거나 타입이 다르면 거부한다', () => {
    rejects(null)
    rejects([])
    for (const key of ['item', 'region', 'unit', 'available', 'predictions', 'baseDate', 'generatedAt', 'modelVersion', 'interval']) {
      rejects(without(key), `missing ${key}`)
    }
    for (const patch of [
      { item: { itemId: '1', name: '합성' } },
      { item: { itemId: 1 } },
      { region: 9001 },
      { unit: '' },
      { available: 'true' },
      { predictions: null },
      { baseDate: '2026/11/20' },
      { baseDate: '2026-02-30' },
      { generatedAt: 'yesterday' },
      { modelVersion: 3 },
      { interval: '' },
    ]) {
      rejects(response(patch), JSON.stringify(patch))
    }
  })

  it('점의 날짜·가격이 잘못되면 거부한다', () => {
    for (const bad of [
      null,
      { price: 1 },
      point('2026-13-01'),
      point('20261121'),
      { date: '2026-11-21' },
      point('2026-11-21', null),
      point('2026-11-21', '3900'),
      point('2026-11-21', 3900.5),
      point('2026-11-21', -1),
      point('2026-11-21', Number.NaN),
    ]) {
      rejects(response({ predictions: [bad] }), JSON.stringify(bad))
    }
  })

  it('중복 날짜, available과 점의 불일치, 기준일 없는 예측은 계약 위반이다', () => {
    rejects(response({ predictions: [point('2026-11-21', 1), point('2026-11-21', 2)] }), 'duplicate')
    rejects(response({ predictions: [] }), 'available without points')
    rejects(response({ available: false }), 'unavailable with points')
    rejects(response({ baseDate: null }), 'available without baseDate')
  })
})

const section = (status, data = null, error = null) => ({ status, data, error })
const SERIES = { unit: '1포기', currency: 'KRW' }
const context = { series: SERIES, seriesStatus: 'success', today: TODAY }
const request = { from: '2026-09-01', to: '2027-11-29' }
const httpError = (status, code) => new ApiError({ kind: 'http', status, code, detail: 'server-internal-detail' })
const noInternalWords = (view) => assert.doesNotMatch(`${view.title} ${view.message}`, /게이트|배치|라벨|server-internal|PRICE_API/)

describe('예측 상태 구분', () => {
  it('예측 있음: 제목·안내·기준일·대상 기간을 알리고 점을 날짜순으로 넘긴다. 모델 이름은 본문 문장에 넣지 않는다', () => {
    const data = { ...response({ predictions: [point('2026-12-18', 2), point('2026-11-21', 1)] }), request }
    const view = describePrediction(section('success', data), context)
    assert.equal(view.kind, 'available')
    assert.equal(view.retryable, false)
    assert.equal(view.title, '참고용 예측')
    assert.equal(view.baseDate, '2026-11-20')
    assert.match(view.basis, /기준일 2026\.11\.20/)
    assert.match(view.basis, /예측 대상 2026\.11\.21 ~ 2026\.12\.18 \(2건\)/)
    assert.equal(view.model, 'v1')
    assert.doesNotMatch(`${view.message} ${view.basis} ${view.notes.join(' ')}`, /모델|v1/)
    assert.match(view.notes.join(' '), /오늘까지의 날짜에 대한 예측 1건/)
    assert.deepEqual(view.points, [{ date: '2026-11-21', price: 1 }, { date: '2026-12-18', price: 2 }])
    noInternalWords(view)
  })

  it('모델 버전이 null이면 모델 줄을 두지 않고, 지난 대상일이 없으면 그 안내를 뺀다', () => {
    const data = response({ modelVersion: null, predictions: [point('2026-12-18')] })
    const view = describePrediction(section('success', data), context)
    assert.equal(view.model, null)
    assert.doesNotMatch(view.notes.join(' '), /오늘까지의/)
  })

  const batch = (bounds) =>
    response({
      baseDate: '2026-11-28',
      predictions: [
        ['2026-11-29', 3200],
        ['2026-12-05', 3300],
        ['2026-12-12', 3400],
        ['2026-12-26', 3500],
      ].map(([date, price]) => ({ date, price, ...bounds(price) })),
    })

  it('범위가 있으면 "참고용 범위" 안내와 +1일·1주·2주·4주 뒤의 값·범위를 내고 "검증 전" 문구가 없다', () => {
    const view = describePrediction(section('success', batch((p) => ({ lowerBound: p - 300, upperBound: p + 400 }))), context)
    assert.equal(
      view.message,
      '과거 가격으로 계산한 범위예요. 실제 가격과 다를 수 있고, 출하나 매매를 권하는 것이 아니에요.',
    )
    assert.deepEqual(view.rows.map((r) => r.label), ['1일 뒤', '1주 뒤', '2주 뒤', '4주 뒤'])
    assert.equal(view.rows[0].value, '3,200원 (2,900~3,600원)')
    assert.match(view.notes.join(' '), /옅은 초록 면은 참고용 범위/)
    assert.doesNotMatch(view.notes.join(' '), /검증 전/)
    assert.deepEqual(view.points[0], { date: '2026-11-29', price: 3200, lowerBound: 2900, upperBound: 3600 })
  })

  it('범위가 없거나 한쪽만 있거나 앞뒤가 맞지 않으면 범위 없이 값만 낸다', () => {
    for (const bounds of [
      { lowerBound: null, upperBound: null },
      { lowerBound: 100, upperBound: null },
      { lowerBound: null, upperBound: 9000 },
      { lowerBound: 9000, upperBound: 100 },
      { lowerBound: 5000, upperBound: 9000 }, // 예측값이 범위 밖
      { lowerBound: -1, upperBound: 9000 },
      { lowerBound: '100', upperBound: '9000' },
      {},
    ]) {
      const label = JSON.stringify(bounds)
      const view = describePrediction(section('success', batch(() => bounds)), context)
      assert.equal(view.kind, 'available', label)
      assert.deepEqual(view.points[0], { date: '2026-11-29', price: 3200 }, label)
      assert.equal(view.rows[0].value, '3,200원', label)
      assert.match(view.message, /참고용 예측이에요/, label)
      assert.doesNotMatch(view.message, /범위/, label)
      assert.match(view.notes.join(' '), /신뢰구간은 검증 전이라 표시하지 않습니다/, label)
    }
  })

  it('결과 없음(baseDate null)은 아직 제공되지 않음', () => {
    const view = describePrediction(section('empty', { ...noBatch(), request }), context)
    assert.equal(view.kind, 'none')
    assert.match(view.message, /아직 제공되지 않습니다/)
    assert.equal(view.retryable, true)
    assert.deepEqual(view.points, [])
    noInternalWords(view)
  })

  it('선택 기간에 점 없음(baseDate 있음)은 기준일과 조회 범위를 알린다', () => {
    const view = describePrediction(section('empty', { ...outOfRange(), request }), context)
    assert.equal(view.kind, 'outOfRange')
    assert.match(view.title, /선택한 기간에는 예측이 없습니다/)
    assert.match(view.message, /기준일은 2026\.11\.20/)
    assert.match(view.message, /2026\.09\.01 ~ 2027\.11\.29/)
    noInternalWords(view)
  })

  it('503 PRICE_API_UNAVAILABLE은 현재 제공되지 않음이고 재시도를 권하지 않는다', () => {
    const view = describePrediction(section('error', null, httpError(503, 'PRICE_API_UNAVAILABLE')), context)
    assert.equal(view.kind, 'unavailable')
    assert.match(view.title, /현재 제공되지 않습니다/)
    assert.equal(view.retryable, false)
    noInternalWords(view)
  })

  it('네트워크·5xx·다른 503·계약 위반·알 수 없는 오류는 재시도할 수 있는 오류다', () => {
    for (const error of [
      new ApiError({ kind: 'network' }),
      httpError(500, null),
      httpError(502, null),
      httpError(503, null),
      httpError(503, 'AUTH_STATE_UNAVAILABLE'),
      new ApiError({ kind: 'parse', status: 200, code: 'CONTRACT_MISMATCH' }),
      new Error('boom'),
    ]) {
      assert.equal(isPredictionUnavailable(error), false)
      const view = describePrediction(section('error', null, error), context)
      assert.equal(view.kind, 'error', error.message)
      assert.equal(view.retryable, true, error.message)
      noInternalWords(view)
    }
  })

  it('400·404 계열은 I-3의 공통 처리처럼 재시도 없이 안내한다', () => {
    for (const [status, code, text] of [
      [400, 'INVALID_INPUT', /입력 값을 확인/],
      [404, 'ITEM_NOT_AVAILABLE_IN_REGION', /접근할 수 없는 정보/],
      [404, 'REGION_NOT_FOUND', /접근할 수 없는 정보/],
    ]) {
      const view = describePrediction(section('error', null, httpError(status, code)), context)
      assert.equal(view.kind, 'error')
      assert.equal(view.retryable, false, code)
      assert.match(view.message, text)
      noInternalWords(view)
    }
  })

  it('단위·통화가 실측과 다르면 점을 넘기지 않고 안내한다 (기간 가격이 비어 있어도)', () => {
    for (const series of [{ unit: '10kg', currency: 'KRW' }, { unit: '1포기', currency: 'USD' }]) {
      for (const seriesStatus of ['success', 'empty']) {
        const view = describePrediction(section('success', response()), { ...context, series, seriesStatus })
        assert.equal(view.kind, 'mismatch')
        assert.deepEqual(view.points, [])
        assert.match(view.message, /단위나 통화/)
        noInternalWords(view)
      }
    }
  })

  it('기간 가격이 아직 없거나 비었으면 단위를 확인할 수 없으므로 점을 넘기지 않고 기준일은 알린다', () => {
    for (const [series, seriesStatus] of [[null, 'loading'], [null, 'error'], [SERIES, 'empty']]) {
      const view = describePrediction(section('success', response()), { ...context, series, seriesStatus })
      assert.equal(view.kind, 'waiting', seriesStatus)
      assert.match(view.message, /기준일 2026\.11\.20/)
      assert.deepEqual(view.points, [])
      assert.doesNotMatch(view.message, /점선|빈 원/)
    }
  })

  it('idle·loading', () => {
    assert.equal(describePrediction(section('idle'), context).kind, 'idle')
    assert.equal(describePrediction(section('loading'), context).kind, 'loading')
  })
})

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

/** mock 서버 + 실제 계약 검사 + 화면 상태 */
async function explore(scenario) {
  const server = createPriceMockServer({ scenario, baseDate: BASE_DATE })
  const api = withPriceContract(createPriceApi(createHttpClient({ env: mockEnv(server.fetch) })))
  const scope = effectScope()
  const ex = scope.run(() => usePriceExplorer(api, { today: TODAY, immediate: false }))
  ex.start()
  await settled(ex)
  const predictionCalls = () => server.log.filter((e) => e.path.endsWith('/price-predictions'))
  const view = () => describePrediction(ex.prediction, { series: ex.series.data, seriesStatus: ex.series.status, today: TODAY })
  return { server, ex, scope, view, predictionCalls }
}

describe('I-4 조회 범위 (FE 선택)', () => {
  it('선택한 실측 기간의 시작일부터 오늘+그 기간의 일수까지를 from·to로 함께 보낸다', async () => {
    const { ex, scope, predictionCalls } = await explore('prediction')
    assert.deepEqual(predictionCalls()[0].query, { itemId: '1', region: '3211', from: '2026-09-01', to: '2027-02-27' })
    ex.selectPeriod('1y')
    await settled(ex)
    assert.equal(predictionCalls().length, 2)
    assert.deepEqual(predictionCalls()[1].query, { itemId: '1', region: '3211', from: '2025-11-30', to: '2027-11-29' })
    assert.equal(ex.prediction.status, 'success')
    ex.selectPeriod('1m')
    await settled(ex)
    // 가장 짧은 기간도 오늘+30일이라 ML 오프라인 산출물의 최대 28일 뒤 점이 범위에 든다
    assert.deepEqual(predictionCalls()[2].query, { itemId: '1', region: '3211', from: '2026-10-31', to: '2026-12-29' })
    assert.equal(ex.prediction.data.predictions.at(-1).date, '2026-12-29')
    scope.stop()
  })

  it('지난 대상일의 점도 선택 기간 안이면 받고, 기간 밖의 오래된 예측은 "선택 기간에 없음"이 된다', async () => {
    const sparse = await explore('prediction-sparse')
    assert.deepEqual(sparse.view().points.map((p) => p.date), ['2026-11-15', '2026-11-21', '2026-11-28', '2026-12-12'])
    sparse.scope.stop()
    const old = await explore('prediction-old')
    assert.equal(old.ex.prediction.status, 'empty')
    assert.equal(old.view().kind, 'outOfRange')
    assert.match(old.view().message, /2024\.09\.19/)
    old.scope.stop()
  })
})

describe('mock 시나리오 → 화면 상태', () => {
  for (const [scenario, kind] of [
    ['normal', 'none'],
    ['prediction', 'available'],
    ['prediction-sparse', 'available'],
    ['prediction-old', 'outOfRange'],
    ['prediction-unit', 'mismatch'],
    ['prediction-unavailable', 'unavailable'],
    ['prediction-error', 'error'],
  ]) {
    it(`${scenario} → ${kind}, 실측 화면은 정상`, async () => {
      const { ex, scope, view } = await explore(scenario)
      assert.equal(view().kind, kind)
      assert.equal(ex.overview.status, 'success')
      assert.equal(ex.series.status, 'success')
      assert.ok(ex.series.data.prices.length > 0)
      assert.equal(ex.posts.status, 'success')
      scope.stop()
    })
  }

  it('I-4만 503이면 실측은 그대로이고, 기간을 바꿔도 예측은 다시 묻지 않는다. 품목을 바꾸면 다시 확인한다', async () => {
    const { ex, scope, view, predictionCalls } = await explore('prediction-unavailable')
    assert.equal(predictionCalls().length, 1)
    ex.selectPeriod('1m')
    await settled(ex)
    assert.equal(ex.series.status, 'success')
    assert.equal(ex.series.data.request.from, '2026-10-31')
    assert.equal(predictionCalls().length, 1)
    assert.equal(view().kind, 'unavailable')
    ex.selectItem(2)
    await settled(ex)
    assert.equal(predictionCalls().length, 2)
    scope.stop()
  })

  it('일반 오류는 다시 확인하면 예측만 다시 요청한다', async () => {
    const { server, ex, scope, predictionCalls } = await explore('prediction-error')
    const before = server.log.length
    ex.retryPrediction()
    await settled(ex)
    assert.equal(predictionCalls().length, 2)
    assert.equal(server.log.length, before + 1)
    scope.stop()
  })

  it('계약을 어긴 예측 응답은 예측만 오류이고 실측은 유지된다', async () => {
    const server = createPriceMockServer({ scenario: 'prediction', baseDate: BASE_DATE })
    const raw = createPriceApi(createHttpClient({ env: mockEnv(server.fetch) }))
    const api = withPriceContract({
      ...raw,
      getPredictions: async (args) => {
        const body = await raw.getPredictions(args)
        return { ...body, predictions: [body.predictions[0], body.predictions[0]] }
      },
    })
    const scope = effectScope()
    const ex = scope.run(() => usePriceExplorer(api, { today: TODAY, immediate: false }))
    ex.start()
    await settled(ex)
    assert.equal(ex.series.status, 'success')
    assert.equal(ex.prediction.status, 'error')
    assert.equal(ex.prediction.error.code, 'CONTRACT_MISMATCH')
    assert.equal(ex.prediction.data, null)
    scope.stop()
  })
})

describe('mock 예측 범위 (SCRUM-123)', () => {
  it('prediction-range는 +1·7·14·28일 네 점과 범위를 주고, 가장 짧은 1개월 조회에도 4주 뒤 점이 들어온다', async () => {
    const { ex, scope, view } = await explore('prediction-range')
    ex.selectPeriod('1m')
    await settled(ex)
    assert.equal(view().kind, 'available')
    assert.deepEqual(view().rows.map((r) => r.label), ['1일 뒤', '1주 뒤', '2주 뒤', '4주 뒤'])
    assert.ok(view().points.every((p) => p.lowerBound <= p.price && p.price <= p.upperBound))
    assert.equal(view().points.at(-1).date, '2026-12-26')
    scope.stop()
  })
})

describe('mock I-4 모양 (BE 8.2)', () => {
  const KEYS = Object.keys(response()).sort()
  const get = async (scenario, query) => {
    const server = createPriceMockServer({ scenario, baseDate: BASE_DATE })
    const res = await server.fetch(`/api/v1/price-predictions?${query}`)
    return { status: res.status, body: await res.json() }
  }

  it('모든 200 시나리오의 키가 BE 응답 예와 같고 계약을 통과한다', async () => {
    for (const scenario of ['normal', 'prediction', 'prediction-sparse', 'prediction-old', 'prediction-unit']) {
      const { status, body } = await get(scenario, 'itemId=1&region=3211')
      assert.equal(status, 200)
      assert.deepEqual(Object.keys(body).sort(), KEYS, scenario)
      assert.ok(priceContractChecks.getPredictions(body), scenario)
      for (const p of body.predictions) assert.deepEqual(Object.keys(p).sort(), ['date', 'lowerBound', 'price', 'upperBound'])
    }
  })

  it('기간을 생략(빈 값 포함)하면 배치의 점 전부, 기간에 점이 없으면 배치 필드를 채운 available:false', async () => {
    const all = await get('prediction-sparse', 'itemId=1&region=3211&from=&to=')
    assert.equal(all.body.predictions.length, 4)
    const none = await get('prediction-sparse', 'itemId=1&region=3211&from=2027-01-01&to=2027-02-01')
    assert.equal(none.body.available, false)
    assert.equal(none.body.baseDate, '2026-11-14')
    assert.equal(none.body.modelVersion, 'mock-sample-0')
  })

  it('한쪽만 보내면 없는 쪽 필드의 400, 4년 초과도 400, I-4 사용 불가는 503', async () => {
    const onlyFrom = await get('prediction', 'itemId=1&region=3211&from=2026-12-01')
    assert.equal(onlyFrom.status, 400)
    assert.deepEqual(onlyFrom.body.errors.map((e) => e.field), ['to'])
    assert.equal((await get('prediction', 'itemId=1&region=3211&from=2020-01-01&to=2026-12-01')).status, 400)
    const off = await get('prediction-unavailable', 'itemId=1&region=3211')
    assert.equal(off.status, 503)
    assert.equal(off.body.code, 'PRICE_API_UNAVAILABLE')
  })
})

describe('예측 차트·표·상태 영역 렌더링', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  let vite
  let render

  before(async () => {
    vite = await createServer({
      root,
      configFile: `${root}/vite.config.js`,
      logLevel: 'error',
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, ws: false },
    })
    const [{ createSSRApp, h }, { renderToString }] = await Promise.all([import('vue'), import('vue/server-renderer')])
    render = async (name, props) => {
      const { default: component } = await vite.ssrLoadModule(`/src/components/price/${name}.vue`)
      return renderToString(createSSRApp({ render: () => h(component, props) }))
    }
  })
  after(() => vite?.close())

  const actual = toChartPoints(
    ['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28'].map((date) => ({ date, price: 1000, status: 'TRADED' })),
  )
  const sparse = [
    { date: '2026-11-27', price: 1100 }, // 실측과 겹침
    { date: '2026-12-05', price: 1200 },
    { date: '2026-12-26', price: 1300 },
  ]
  const count = (html, re) => [...html.matchAll(re)].length
  const chart = (props) => render('PriceChart', { label: '합성', unit: '1개', points: actual, ...props })
  const markers = (html) =>
    [...html.matchAll(/class="price-chart__prediction-dot" cx="([^"]*)" cy="([^"]*)" r="([^"]*)"/g)].map((m) => m.slice(1).map(Number))

  it('드문 점은 선으로 잇지 않고 점마다 표시한다', async () => {
    const html = await chart({ predictions: sparse })
    assert.equal(count(html, /class="price-chart__prediction" d=/g), 0)
    const dots = markers(html)
    assert.equal(dots.length, 3)
    assert.ok(dots.every((d) => d.every(Number.isFinite) && d[2] === 3.5))
    assert.doesNotMatch(html, /NaN|Infinity/)
  })

  it('하루씩 이어지는 점만 점선으로 잇는다', async () => {
    const html = await chart({
      predictions: [{ date: '2026-11-29', price: 1 }, { date: '2026-11-30', price: 2 }, { date: '2026-12-20', price: 3 }],
    })
    const paths = [...html.matchAll(/class="price-chart__prediction" d="([^"]*)"/g)].map((m) => m[1])
    assert.equal(paths.length, 1)
    assert.equal(paths[0].match(/[ML]/g).length, 2)
    assert.equal(markers(html).length, 3)
  })

  it('x축은 실측과 예측 날짜를 함께 다루며 순서가 유지되고 끝 눈금이 겹치지 않는다', async () => {
    const html = await chart({ predictions: [{ date: '2027-11-29', price: 1200 }] })
    const ticks = [...html.matchAll(/<text x="([^"]*)" y="184" text-anchor="(\w+)"[^>]*>\s*([\d.]+)\s*</g)]
    // 가운데 날짜(실측 구간)는 시작 눈금에 붙으므로 빠진다
    assert.deepEqual(ticks.map((t) => t[3]), ['11.25', '11.29'])
    const xs = ticks.map((t) => Number(t[1]))
    assert.ok(xs[1] > xs[0])
    assert.doesNotMatch(html, /NaN|Infinity/)
  })

  it('대체 설명은 예측 건수·대상일·겹침을 알리고, 예측이 없으면 언급하지 않는다', async () => {
    const html = await chart({ predictions: sparse })
    assert.match(html, /예측 3건\(대상일 2026\.11\.27~2026\.12\.26\)은 빈 원, 날짜가 이어지는 구간만 점선/)
    assert.match(html, /실측과 날짜가 겹치는 예측 1건은 두 값을 따로 표시/)
    assert.doesNotMatch(await chart({}), /예측/)
    assert.match(await chart({ points: [], predictions: sparse }), /기간 안에 관측이 없습니다\. 예측 3건/)
  })

  const ahead = [
    { date: '2026-11-29', price: 1100, lowerBound: 900, upperBound: 1300 },
    { date: '2026-12-05', price: 1200, lowerBound: 950, upperBound: 1500 },
    { date: '2026-12-12', price: 1250, lowerBound: 1000, upperBound: 1600 },
    { date: '2026-12-26', price: 1300, lowerBound: 1000, upperBound: 1800 },
  ]
  const BASE = '2026-11-28'

  it('범위가 있는 점이 둘 이상이면 옅은 면 하나로 잇고 축은 하한·상한까지 담는다', async () => {
    const html = await chart({ predictions: ahead, baseDate: BASE })
    assert.equal(count(html, /class="price-chart__range"/g), 0)
    const area = html.match(/class="price-chart__area" d="([^"]*)"/)[1]
    assert.equal(area.match(/[ML]/g).length, 8, '상한 4점 + 하한 4점')
    for (const y of area.matchAll(/,([\d.]+)/g)) assert.ok(Number(y[1]) >= 8 && Number(y[1]) <= 160.01)
    assert.match(html, />\s*2,000\s*<\/text>/) // 상한 1,800까지 담는 눈금
    assert.match(html, /swatch--area[^>]*><\/span>예측 범위\(참고용\)/)
    // 점마다의 값·범위는 차트의 대체 설명(figcaption) 안에서 읽힌다
    assert.match(html, /<figcaption[\s\S]*class="visually-hidden"[^>]*>[^<]*12\.26 예측 1,300원 \(1,000~1,800원\)[\s\S]*<\/figcaption>/)
    assert.doesNotMatch(html, /NaN|Infinity/)
  })

  it('범위가 있는 점이 하나뿐이면 면을 만들 수 없어 세로 막대로 둔다', async () => {
    const html = await chart({ predictions: ahead.slice(0, 1), baseDate: BASE })
    assert.equal(count(html, /class="price-chart__range"/g), 1)
    assert.doesNotMatch(html, /price-chart__area/)
    assert.match(html, /swatch--range[^>]*><\/span>참고용 범위 \(세로 막대\)/)
  })

  it('"오늘"이 그래프 범위 안이면 세로 점선과 "오늘" 눈금을 두고, 밖이면 두지 않는다', async () => {
    const inside = await chart({ predictions: ahead, baseDate: BASE, today: '2026-12-05' })
    assert.match(inside, /class="price-chart__ahead"/)
    assert.match(inside, />\s*오늘\s*<\/text>/)
    const outside = await chart({ predictions: ahead, baseDate: BASE, today: '2027-03-01' })
    assert.doesNotMatch(outside, /price-chart__ahead|>\s*오늘\s*</)
  })

  it('마지막 실측점에서 예측점까지 점선 하나를 잇고 "예측" 범례를 둔다', async () => {
    const html = await chart({ predictions: ahead, baseDate: BASE })
    const paths = [...html.matchAll(/class="price-chart__prediction" d="([^"]*)"/g)].map((m) => m[1])
    assert.equal(paths.length, 1)
    assert.equal(paths[0].match(/[ML]/g).length, 5, '실측 1점 + 예측 4점')
    const lastActual = html.match(/class="price-chart__line" d="[^"]*L([\d.]+),([\d.]+)"/).slice(1)
    assert.ok(paths[0].startsWith(`M${lastActual[0]},${lastActual[1]} `))
    assert.match(html, /swatch--flow[^>]*><\/span>예측</)
    assert.match(html, /마지막 실측값에서 점선으로 연결/)
  })

  describe('오늘까지의 실선 (SCRUM-171)', () => {
    const paths = (html, cls) =>
      [...html.matchAll(new RegExp(`class="${cls}" d="([^"]*)"`, 'g'))].map((m) => [...m[1].matchAll(/[ML]([\d.]+),([\d.]+)/g)].map((p) => [p[1], p[2]]))
    const solidEnd = (html) => paths(html, 'price-chart__line').at(-1).at(-1)
    const carried = (html) => paths(html, 'price-chart__line price-chart__line--carry')
    const faintCarried = (html) => paths(html, 'price-chart__line price-chart__line--carry price-chart__line--faint')
    const dashed = (html) => paths(html, 'price-chart__prediction')
    const todayX = (html) => html.match(/class="price-chart__ahead"[^>]*><line x1="([\d.]+)"/)[1]
    const later = ahead.slice(2) // 12.12, 12.26
    // actual의 마지막 값은 11.28이라 기준일을 그날로 둔다
    const draw = (props) => chart({ predictions: later, baseDate: BASE, ...props })

    for (const [name, today] of [['며칠 앞', '2026-12-04'], ['바로 전날', '2026-11-29'], ['딱 7일', '2026-12-05']]) {
      it(`마지막 실측이 오늘보다 ${name}: 같은 높이의 실선이 오늘까지 가고 점선은 거기서 시작한다`, async () => {
        const html = await draw({ today })
        const [[from, to]] = carried(html)
        assert.deepEqual(from, solidEnd(html))
        assert.equal(to[0], Number(todayX(html)).toFixed(1))
        assert.equal(to[1], from[1], '수평')
        assert.equal(faintCarried(html).length, 0)
        assert.deepEqual(dashed(html)[0][0], to)
        assert.equal(dashed(html)[0].length, 3)
        assert.match(html, /까지 실선으로 이은 뒤 점선으로 연결/)
        assert.equal(markers(html).length, 2, '실선으로 이은 날에 점을 더하지 않는다')
      })
    }

    it('7일을 넘으면 옅은 실선이고 범례·요약도 옅은 구간을 알린다', async () => {
      const html = await draw({ today: '2026-12-06' })
      const [[from, to]] = faintCarried(html)
      assert.equal(to[1], from[1])
      assert.equal(carried(html).length, 0)
      assert.match(html, /swatch--faint/)
      assert.match(html, /값이 7일을 넘게 없는 구간은 옅은 선/)
    })

    it('오늘이 마지막 실측일이거나, 범위 밖이거나, 없으면 지금처럼 실측점에서 점선이 나간다', async () => {
      for (const today of ['2026-11-28', '2027-03-01', '2026-11-01', null]) {
        const html = await draw({ today })
        assert.doesNotMatch(html, /price-chart__line--carry/, String(today))
        assert.deepEqual(dashed(html)[0][0], solidEnd(html))
        assert.match(html, /마지막 실측값에서 점선으로 연결/)
      }
    })

    it('오늘 이전의 예측점이 있으면 실선은 첫 예측일에서 멈추고 점선이 거기서 시작한다', async () => {
      const html = await draw({ predictions: ahead.slice(1), today: '2026-12-10' }) // 첫 예측 12.05
      const [[from, to]] = carried(html)
      const [start, first] = dashed(html)[0]
      assert.equal(to[0], markers(html)[0][0].toFixed(1))
      assert.equal(to[1], from[1])
      assert.deepEqual(start, to)
      assert.equal(first[0], to[0])
      assert.notEqual(first[1], to[1])
    })

    it('기준일 뒤에도 실측값이 있으면 실측 위에 덮어 그리지 않는다', async () => {
      const html = await draw({ baseDate: '2026-11-27', today: '2026-12-04' })
      assert.doesNotMatch(html, /price-chart__line--carry/)
    })
  })

  it('범위가 없는 예측은 점과 점선만 있고, 한쪽만 있는 범위는 없는 것과 같게 그린다', async () => {
    const bare = ahead.map(({ date, price }) => ({ date, price }))
    const plain = await chart({ predictions: bare, baseDate: BASE })
    assert.equal(count(plain, /class="price-chart__range"/g), 0)
    assert.doesNotMatch(plain, /swatch--range|swatch--area|price-chart__area|참고용 범위/)
    assert.equal(markers(plain).length, 4)
    const oneSided = bare.map((p, i) => ({ ...p, lowerBound: i % 2 ? 1 : null, upperBound: i % 2 ? null : 999999 }))
    assert.equal(await chart({ predictions: oneSided, baseDate: BASE }), plain)
  })

  it('기준일까지 값이 있는 실측점이 없으면 잇지 않는다', async () => {
    const html = await chart({ predictions: ahead, baseDate: '2026-11-01' })
    assert.equal(count(html, /class="price-chart__prediction" d=/g), 0)
    assert.doesNotMatch(html, /price-chart__ahead|swatch--flow/)
  })

  it('표는 예측값 옆에 범위를 적고, 범위가 없는 행은 값만 적는다', async () => {
    const predictions = [ahead[0], { date: '2026-12-05', price: 1200, lowerBound: 1000, upperBound: null }]
    const html = (await render('PriceTable', { points: actual, predictions, caption: '합성 표' })).replace(/<!--[^>]*-->/g, '')
    // "~" 뒤에서만 나눌 수 있게 두 조각이다 (SCRUM-174)
    assert.match(html, /<td>1,100원<span class="price-table__range"><span>\(900~<\/span><wbr><span>1,300원\)<\/span><\/span><\/td>/)
    assert.match(html, /<td>1,200원<\/td>/)
  })

  it('상태 영역: 제목 "참고용 예측", 점마다 "N 뒤 · 날짜 · 예측 값 (범위)", 모델 이름은 화면에 없고 data-model로만 남는다 (SCRUM-158)', async () => {
    const data = response({ baseDate: BASE, predictions: ahead })
    const view = describePrediction(section('success', data), context)
    const html = await render('PredictionStatus', { view })
    const text = html.replace(/<!--[^>]*-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    assert.match(text, /예측 가격 참고용 과거 가격으로 계산한 범위예요/)
    assert.match(text, /예측 기준일 2026\.11\.28\. 범위는 10~90% 구간/)
    assert.match(text, /1일 뒤 11\.29 예측 1,100원 900 ~ 1,300원/)
    assert.match(text, /4주 뒤 12\.26 예측 1,300원 1,000 ~ 1,800원/)
    assert.doesNotMatch(text, /검증 전/)
    assert.doesNotMatch(text, /예측 모델/)
    assert.match(html, /class="prediction-card" data-model="v1"/)
  })

  it('표는 실제 점만 날짜 내림차순으로 넣고, 겹치는 날짜는 예측 행과 실측 행을 나란히 둔다', async () => {
    const html = await render('PriceTable', { points: actual, predictions: sparse, caption: '합성 표' })
    const bare = html.replace(/<!--[^>]*-->/g, '').replace(/<span class="price-table__tag">([^<]*)<span class="visually-hidden"> · 참고용<\/span><\/span>/g, '$1')
    const rows = [...bare.matchAll(/<tr[^>]*>\s*<td>([\d.]+)<\/td>\s*<td>([^<]+)<\/td>\s*<td>([^<]+)<\/td>/g)].map((m) => m.slice(1))
    assert.deepEqual(rows, [
      ['12.26', '예측', '1,300원'],
      ['12.05', '예측', '1,200원'],
      ['11.28', '거래', '1,000원'],
      ['11.27', '예측', '1,100원'],
      ['11.27', '거래', '1,000원'],
      ['11.26', '거래', '1,000원'],
      ['11.25', '거래', '1,000원'],
    ])
    assert.match(bare.replace(/<[^>]+>/g, ''), /4일 · 예측 3건/)
  })

  it('상태 영역은 aria-live이고 재시도 가능한 오류에만 버튼이 있다', async () => {
    const status = (error) => render('PredictionStatus', { view: describePrediction(section('error', null, error), context) })
    const unavailable = await status(httpError(503, 'PRICE_API_UNAVAILABLE'))
    assert.match(unavailable, /aria-live="polite"/)
    assert.match(unavailable, /data-prediction-state="unavailable"/)
    assert.match(unavailable, /현재 제공되지 않습니다/)
    assert.doesNotMatch(unavailable, /<button/)
    assert.match(await status(httpError(500, null)), /<button[^>]*>\s*다시 확인/)
  })

  it('합성 소스의 예측에는 합성 표시가 붙는다', async () => {
    const view = describePrediction(section('success', response()), context)
    assert.match(await render('PredictionStatus', { view, badge: '합성' }), /class="status-badge">합성</)
  })
})
