import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import { describeNearest, loadNearestPredictions, nearestKey, needsNearest, pickNearestPrediction } from '../src/features/watch/watchNearest.js'

/**
 * SCRUM-152: 출하일에 예측값이 없으면 가장 가까운 날짜의 예측을 참고로 보여 준다.
 * 값은 모두 지어낸 값이다. 계산하지 않고 고른 날짜의 값을 그대로 쓴다.
 */
const TODAY = '2026-12-17'
const pt = (date, price = 1000) => ({ date, price, lowerBound: null, upperBound: null })
const FOUR = [pt('2026-12-17', 1100), pt('2026-12-23', 1230), pt('2026-12-30', 1300), pt('2027-01-13', 1400)]

const item = (over = {}) => ({
  watchItemId: 1,
  item: { itemId: 7, name: '테스트작물' },
  region: { regionCode: '9001', name: '테스트' },
  shipDate: '2026-12-24',
  shipDatePassed: false,
  prediction: { status: 'NO_DATA', baseDate: '2026-12-16' },
  ...over,
})
const response = (over = {}) => ({ available: true, baseDate: '2026-12-16', region: '9001', item: { itemId: 7, name: '테스트작물' }, predictions: FOUR, ...over })

describe('고르는 규칙 pickNearestPrediction', () => {
  it('출하일과 날짜 차이가 가장 작은 점을 고른다', () => {
    const picked = pickNearestPrediction(FOUR, '2026-12-25') // 23일과 2일, 30일과 5일
    assert.equal(picked.point.date, '2026-12-23')
    assert.equal(picked.outOfRange, false)
    assert.equal(picked.days, 2)
    assert.equal(pickNearestPrediction(FOUR, '2026-12-28').point.date, '2026-12-30')
  })
  it('두 날짜와 거리가 같으면 앞 날짜(입력 순서와 상관없다)', () => {
    const two = [pt('2026-12-30'), pt('2026-12-20')]
    assert.equal(pickNearestPrediction(two, '2026-12-25').point.date, '2026-12-20')
    assert.equal(pickNearestPrediction([...two].reverse(), '2026-12-25').point.date, '2026-12-20')
    assert.equal(pickNearestPrediction(FOUR, '2026-12-20').point.date, '2026-12-17', '17일과 3일, 23일과 3일 → 앞 날짜')
  })
  it('출하일이 가장 늦은 날짜보다 뒤면 가장 늦은 점과 범위 밖 표시', () => {
    const picked = pickNearestPrediction(FOUR, '2027-02-01')
    assert.equal(picked.point.date, '2027-01-13')
    assert.equal(picked.outOfRange, true)
    assert.equal(picked.days, 19)
  })
  it('가장 늦은 날짜와 같은 출하일은 범위 안이다', () => {
    const picked = pickNearestPrediction(FOUR, '2027-01-13')
    assert.deepEqual([picked.point.date, picked.outOfRange, picked.days], ['2027-01-13', false, 0])
  })
  it('출하일이 가장 이른 날짜보다 앞이면 고르지 않는다', () => {
    assert.equal(pickNearestPrediction(FOUR, '2026-12-16'), null)
  })
  it('빈 응답·배열이 아닌 값·출하일이 잘못된 경우는 null', () => {
    assert.equal(pickNearestPrediction([], '2026-12-24'), null)
    assert.equal(pickNearestPrediction(undefined, '2026-12-24'), null)
    assert.equal(pickNearestPrediction(FOUR, '2026-02-30'), null)
  })
  it('날짜나 값이 유효하지 않은 후보와 중복 날짜는 제외한다', () => {
    const messy = [
      { date: '2026-12-24', price: null },
      { date: '2026-12-24', price: '1200' },
      { date: '2026-12-24', price: -5 },
      { date: '2026-12-24', price: Number.NaN },
      { date: '2026-02-30', price: 900 },
      null,
      { price: 900 },
      pt('2026-12-23', 1230),
      pt('2026-12-23', 9999),
    ]
    const picked = pickNearestPrediction(messy, '2026-12-24')
    assert.equal(picked.point.date, '2026-12-23')
    assert.equal(picked.point.price, 1230, '먼저 나온 점만 쓴다')
    assert.equal(pickNearestPrediction(messy.slice(0, 6), '2026-12-24'), null, '유효한 후보가 하나도 없으면 null')
  })
  it('0원은 유효한 값이다', () => {
    assert.equal(pickNearestPrediction([pt('2026-12-23', 0)], '2026-12-24').point.price, 0)
  })
})

describe('추가 요청 여부 needsNearest', () => {
  it('NO_DATA·OUT_OF_RANGE이고 출하일이 오늘 이후일 때만', () => {
    assert.equal(needsNearest(item(), TODAY), true)
    assert.equal(needsNearest(item({ prediction: { status: 'OUT_OF_RANGE', baseDate: '2026-12-16' } }), TODAY), true)
    assert.equal(needsNearest(item({ shipDate: TODAY }), TODAY), true, '오늘 출하도 포함')
  })
  it('AVAILABLE·DISABLED·NOT_SUPPORTED는 요청하지 않는다', () => {
    for (const status of ['AVAILABLE', 'DISABLED', 'NOT_SUPPORTED', 'UNKNOWN']) {
      assert.equal(needsNearest(item({ prediction: { status } }), TODAY), false, status)
    }
  })
  it('출하일이 지났으면 요청하지 않는다', () => {
    assert.equal(needsNearest(item({ shipDate: '2026-12-16', shipDatePassed: true }), TODAY), false)
    assert.equal(needsNearest(item({ shipDate: '2026-12-16' }), TODAY), false)
  })
})

describe('화면 모델 describeNearest', () => {
  const ctx = (over = {}) => ({ item: item(), shipDate: '2026-12-24', serverBaseDate: '2026-12-16', today: TODAY, ...over })
  it('고른 날짜·예측가·기준일·문구', () => {
    const view = describeNearest(response(), ctx())
    assert.equal(view.title, '가까운 날짜 예측가')
    assert.equal(view.priceText, '1,230원')
    assert.equal(view.date, '2026-12-23')
    assert.equal(view.message, '출하일 12.24에 가장 가까운 12.23 예측이에요. 실제 시세와 다를 수 있어요.')
    assert.equal(view.baseDate, '2026-12-16')
    assert.equal(view.baseDateText, '12.16')
    assert.equal(view.baseChanged, false)
    assert.equal(view.outOfRange, false)
    assert.equal(view.outOfRangeNote, '')
  })
  it('범위 밖이면 가장 먼 예측과 "출하일까지의 예측은 아직 없습니다."', () => {
    const view = describeNearest(response(), ctx({ shipDate: '2027-02-01', item: item({ prediction: { status: 'OUT_OF_RANGE', baseDate: '2026-12-16' } }) }))
    assert.equal(view.date, '2027-01-13')
    assert.equal(view.outOfRange, true)
    assert.equal(view.outOfRangeNote, '출하일까지의 예측은 아직 없습니다.')
    assert.equal(view.priceText, '1,400원')
  })
  it('응답의 기준일이 서버 prediction.baseDate와 다르면 응답의 기준일만 쓴다', () => {
    const view = describeNearest(response({ baseDate: '2026-12-17' }), ctx())
    assert.equal(view.baseDate, '2026-12-17')
    assert.equal(view.baseChanged, true)
    assert.doesNotMatch(JSON.stringify(view), /12\.16|2026-12-16/, '서버가 준 옛 기준일을 섞지 않는다')
  })
  it('출하일 당일 점이 있으면 "가까운" 없이 그 날짜의 예측', () => {
    const view = describeNearest(response(), ctx({ shipDate: '2026-12-23' }))
    assert.equal(view.exact, true)
    assert.equal(view.message, '출하일 12.23의 예측이에요. 실제 시세와 다를 수 있어요.')
  })
  it('다른 해의 날짜는 연도를 붙인다', () => {
    assert.match(describeNearest(response(), ctx({ shipDate: '2027-01-14' })).message, /2027\.01\.14/)
  })
  it('쓸 수 없는 응답은 null: available false·기준일 없음·다른 지역·다른 품목·고를 값 없음', () => {
    assert.equal(describeNearest(response({ available: false, predictions: [] }), ctx()), null)
    assert.equal(describeNearest(response({ baseDate: null }), ctx()), null)
    assert.equal(describeNearest(response({ region: '9002' }), ctx()), null)
    assert.equal(describeNearest(response({ item: { itemId: 8, name: 'x' } }), ctx()), null)
    assert.equal(describeNearest(response({ predictions: [] }), ctx()), null)
    assert.equal(describeNearest(response({ predictions: FOUR }), ctx({ shipDate: '2026-12-16' })), null, '가장 이른 날짜보다 앞')
    assert.equal(describeNearest(null, ctx()), null)
  })
})

describe('불러오기 loadNearestPredictions', () => {
  const collect = () => {
    const results = {}
    return { results, onResult: (id, view) => (results[id] = view) }
  }
  const api = (calls, make = () => response()) => async (query) => {
    calls.push(query)
    return make(query)
  }

  it('NO_DATA·OUT_OF_RANGE 항목만 요청하고 AVAILABLE·DISABLED·NOT_SUPPORTED는 요청하지 않는다', async () => {
    const calls = []
    const items = [
      item({ watchItemId: 1 }),
      item({ watchItemId: 2, item: { itemId: 8, name: 'b' }, prediction: { status: 'AVAILABLE', baseDate: '2026-12-16', targetDate: '2026-12-24', price: 1 } }),
      item({ watchItemId: 3, item: { itemId: 9, name: 'c' }, prediction: { status: 'DISABLED' } }),
      item({ watchItemId: 4, item: { itemId: 10, name: 'd' }, prediction: { status: 'NOT_SUPPORTED' } }),
      item({ watchItemId: 5, item: { itemId: 11, name: 'e' }, prediction: { status: 'OUT_OF_RANGE', baseDate: '2026-12-16' } }),
    ]
    const { results, onResult } = collect()
    const out = await loadNearestPredictions(items, { getPredictions: api(calls, (q) => response({ item: { itemId: q.itemId, name: 'x' } })), today: TODAY, onResult })
    assert.equal(out.requests, 2)
    assert.deepEqual(calls.map((c) => [c.itemId, c.region]).sort(), [[11, '9001'], [7, '9001']].sort())
    assert.deepEqual(Object.keys(results).sort(), ['1', '5'])
  })
  it('같은 지역·품목은 출하일이 달라도 한 번만 요청하고 항목마다 자기 출하일로 고른다', async () => {
    const calls = []
    const items = [item({ watchItemId: 1, shipDate: '2026-12-24' }), item({ watchItemId: 2, shipDate: '2026-12-31' }), item({ watchItemId: 3, region: { regionCode: '9002', name: 'b' } })]
    const { results, onResult } = collect()
    const out = await loadNearestPredictions(items, { getPredictions: api(calls, (q) => response({ region: q.region })), today: TODAY, onResult })
    assert.equal(out.requests, 2)
    assert.equal(calls.length, 2)
    assert.equal(results[1].date, '2026-12-23')
    assert.equal(results[2].date, '2026-12-30')
    assert.equal(results[3].date, '2026-12-23')
    assert.equal(nearestKey(items[0]), nearestKey(items[1]))
    assert.notEqual(nearestKey(items[0]), nearestKey(items[2]))
  })
  it('요청에는 itemId·region·signal만 담는다(기간을 정하지 않는다)', async () => {
    const calls = []
    const controller = new AbortController()
    await loadNearestPredictions([item()], { getPredictions: api(calls), today: TODAY, signal: controller.signal, onResult: () => {} })
    assert.deepEqual(Object.keys(calls[0]).sort(), ['itemId', 'region', 'signal'])
    assert.equal(calls[0].signal, controller.signal)
  })
  it('요청이 실패하면 결과를 만들지 않는다(오류 상자 없이 기존 문구)', async () => {
    const { results, onResult } = collect()
    const fail = async () => {
      throw new ApiError({ kind: 'http', status: 503, code: 'PRICE_API_UNAVAILABLE', problem: true })
    }
    const out = await loadNearestPredictions([item(), item({ watchItemId: 2, item: { itemId: 8, name: 'b' } })], { getPredictions: fail, today: TODAY, onResult })
    assert.equal(out.requests, 2)
    assert.deepEqual(results, {})
  })
  it('available:false·고를 값 없음이면 결과를 만들지 않는다', async () => {
    const { results, onResult } = collect()
    await loadNearestPredictions([item()], { getPredictions: api([], () => response({ available: false, predictions: [] })), today: TODAY, onResult })
    await loadNearestPredictions([item()], { getPredictions: api([], () => response({ predictions: [pt('2027-03-01')] })), today: TODAY, onResult })
    assert.deepEqual(results, {})
  })
  it('취소되면 결과를 넘기지 않는다', async () => {
    const controller = new AbortController()
    const { results, onResult } = collect()
    const slow = async () => {
      controller.abort()
      return response()
    }
    await loadNearestPredictions([item()], { getPredictions: slow, today: TODAY, signal: controller.signal, onResult })
    assert.deepEqual(results, {})
  })
  it('끝난 요청부터 채운다(느린 요청이 빠른 요청을 막지 않는다)', async () => {
    const order = []
    let release
    const gate = new Promise((resolve) => (release = resolve))
    const getPredictions = async (q) => {
      if (q.itemId === 7) await gate
      return response({ item: { itemId: q.itemId, name: 'x' } })
    }
    const items = [item({ watchItemId: 1 }), item({ watchItemId: 2, item: { itemId: 8, name: 'b' } })]
    const done = loadNearestPredictions(items, { getPredictions, today: TODAY, onResult: (id) => order.push(id) })
    await new Promise((r) => setTimeout(r, 10))
    assert.deepEqual(order, [2])
    release()
    await done
    assert.deepEqual(order, [2, 1])
  })
})
