import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import {
  ACTUAL_STATUSES,
  ACTUAL_TEXT,
  PREDICTION_STATUSES,
  WATCH_LIMITS,
  buildCreateGroupBody,
  buildItemBody,
  buildItemPatch,
  describeActual,
  describePrediction,
  describeWatchError,
  itemTitle,
  shipCountdown,
  shipDateBounds,
  summaryChips,
  trimmedCodePointCount,
  validateGroupName,
  validateLabel,
  validateShipDate,
} from '../src/features/watch/watchContract.js'

/**
 * SCRUM-119: 계약 v1.1의 상태 7종(6장)·예측 5종(7장) 문구, 입력 규칙(4장), 오류 코드별 문구(8장)를 고정한다.
 * 화면은 이 순수 함수의 결과를 그대로 그린다.
 */
const http = (status, code, errors = []) => new ApiError({ kind: 'http', status, code, errors, problem: true })

describe('실측 상태 7종 문구 (계약 6장)', () => {
  const base = { date: '2026-12-09', price: 2100 }
  const latest = { date: '2026-12-11', price: 2310 }
  const cases = {
    NO_PRICE: [{ status: 'NO_PRICE', base: null, latest: null, changeAmount: null, changeRate: null }, '가격 정보 없음'],
    NO_BASELINE: [{ status: 'NO_BASELINE', base: null, latest, changeAmount: null, changeRate: null }, '비교 기준 없음'],
    NO_NEW_OBSERVATION: [{ status: 'NO_NEW_OBSERVATION', base, latest: base, changeAmount: null, changeRate: null }, '등록 후 새 관측 없음'],
    UNCHANGED: [{ status: 'UNCHANGED', base, latest: { ...latest, price: 2100 }, changeAmount: 0, changeRate: 0 }, '변동 없음'],
    UP: [{ status: 'UP', base, latest, changeAmount: 210, changeRate: 10 }, '올랐어요'],
    DOWN: [{ status: 'DOWN', base, latest: { ...latest, price: 1890 }, changeAmount: -210, changeRate: -10 }, '내렸어요'],
    UNAVAILABLE: [{ status: 'UNAVAILABLE', base: null, latest: null, changeAmount: null, changeRate: null }, '시세를 지금 볼 수 없음'],
  }
  it('일곱 상태 모두에 문구가 있고 서로 다르다', () => {
    assert.deepEqual(Object.keys(ACTUAL_TEXT).sort(), [...ACTUAL_STATUSES].sort())
    assert.equal(ACTUAL_STATUSES.length, 7)
    assert.equal(new Set(Object.values(ACTUAL_TEXT).map((t) => t.label)).size, 7)
  })
  for (const [status, [actual, label]] of Object.entries(cases)) {
    it(`${status} → "${label}"`, () => {
      const view = describeActual(actual)
      assert.equal(view.status, status)
      assert.equal(view.label, label)
      assert.ok(view.message.length > 0)
    })
  }
  it('UP·DOWN은 화살표와 부호 있는 변화량·변화율, UNCHANGED는 0', () => {
    const up = describeActual(cases.UP[0])
    assert.equal(up.arrow, '▲')
    assert.equal(up.change.text, '+210원 (+10.0%)')
    assert.equal(up.base.priceText, '2,100원')
    assert.equal(up.base.dateText, '2026.12.09')
    assert.equal(up.latest.priceText, '2,310원')
    const down = describeActual(cases.DOWN[0])
    assert.equal(down.arrow, '▼')
    assert.equal(down.change.text, '−210원 (−10.0%)', '가격 화면과 같은 빼기 기호(U+2212)')
    assert.equal(describeActual(cases.UNCHANGED[0]).change.direction, 'flat')
  })
  it('새 관측 없음·기준 없음·가격 없음·볼 수 없음은 변화량을 보이지 않는다', () => {
    for (const status of ['NO_NEW_OBSERVATION', 'NO_BASELINE', 'NO_PRICE', 'UNAVAILABLE']) assert.equal(describeActual(cases[status][0]).change, null, status)
    assert.equal(describeActual(cases.NO_BASELINE[0]).base, null)
    assert.ok(describeActual(cases.NO_BASELINE[0]).latest)
    // 같은 가격이라도 새 관측이 없으면 "변동 없음"이 아니다(계약 6장 구분)
    assert.notEqual(describeActual(cases.NO_NEW_OBSERVATION[0]).label, describeActual(cases.UNCHANGED[0]).label)
  })
  it('변화율이 null(기준 표시가 0)이면 금액만', () => {
    assert.equal(describeActual({ ...cases.UP[0], changeRate: null }).change.text, '+210원')
  })
  it('알 수 없는 상태는 깨지지 않고 "알 수 없음"', () => {
    assert.equal(describeActual({ status: 'SOMETHING' }).label, '시세 상태를 알 수 없음')
  })
})

describe('예측 상태 5종 (계약 7장)', () => {
  it('다섯 상태 모두 제목이 있고 AVAILABLE만 예측가를 보인다', () => {
    assert.equal(PREDICTION_STATUSES.length, 5)
    const titles = new Set()
    for (const status of PREDICTION_STATUSES) {
      const view = describePrediction({ status, baseDate: status === 'AVAILABLE' || status === 'OUT_OF_RANGE' || status === 'NO_DATA' ? '2026-12-09' : null, targetDate: status === 'AVAILABLE' ? '2026-12-24' : null, price: status === 'AVAILABLE' ? 2205 : null })
      titles.add(view.title)
      assert.equal(view.available, status === 'AVAILABLE', status)
    }
    assert.equal(titles.size, 5)
  })
  it('AVAILABLE: 예측가·기준일·대상일', () => {
    const view = describePrediction({ status: 'AVAILABLE', baseDate: '2026-12-09', targetDate: '2026-12-24', price: 2205.4, modelVersion: 'v1' })
    assert.equal(view.priceText, '2,205원')
    assert.equal(view.baseDateText, '2026.12.09')
    assert.equal(view.targetDateText, '2026.12.24')
  })
  it('범위 밖·값 없음은 기준일을 문구에 넣고, 꺼짐은 준비 중', () => {
    assert.match(describePrediction({ status: 'OUT_OF_RANGE', baseDate: '2026-12-09' }).message, /기준일 2026\.12\.09/)
    assert.match(describePrediction({ status: 'NO_DATA', baseDate: '2026-12-09' }).message, /출하 예정일 값이 없어요/)
    assert.doesNotMatch(describePrediction({ status: 'NO_DATA', baseDate: '2026-12-09' }).message, /계산하지 않아요/, '가까운 날짜 예측을 보이는 동작과 어긋나는 문구를 쓰지 않는다')
    assert.equal(describePrediction({ status: 'DISABLED' }).title, '예측 준비 중')
    assert.equal(describePrediction({ status: 'AVAILABLE', price: null }).available, false, '값이 없으면 예측가를 만들지 않는다')
  })
})

describe('그룹 요약 (WG-1 summary)', () => {
  it('0이 아닌 칸만 순서대로, null이면 null(화면은 숨긴다)', () => {
    assert.equal(summaryChips(null), null)
    assert.deepEqual(summaryChips({ up: 1, down: 0, unchanged: 0, noNewObservation: 2, noBaseline: 0, noPrice: 1 }), [
      { key: 'up', label: '▲ 올랐어요', count: 1 },
      { key: 'noNewObservation', label: '새 관측 없음', count: 2 },
      { key: 'noPrice', label: '가격 없음', count: 1 },
    ])
    assert.deepEqual(summaryChips({ up: 0, down: 0, unchanged: 0, noNewObservation: 0, noBaseline: 0, noPrice: 0 }), [])
  })
})

describe('입력 규칙 (계약 4장)', () => {
  it('이름: 공백 제거 뒤 1~30자(코드포인트)', () => {
    assert.ok(validateGroupName(''))
    assert.ok(validateGroupName('   '))
    assert.equal(validateGroupName('  12월  '), null)
    assert.equal(validateGroupName('가'.repeat(30)), null)
    assert.ok(validateGroupName('가'.repeat(31)))
    assert.equal(trimmedCodePointCount('🌱'.repeat(30)), 30, '이모지 하나는 한 글자')
    assert.equal(WATCH_LIMITS.name, 30)
  })
  it('메모: 선택, 20자 이하', () => {
    assert.equal(validateLabel(''), null)
    assert.equal(validateLabel('a'.repeat(20)), null)
    assert.ok(validateLabel('a'.repeat(21)))
  })
  it('출하 예정일: 오늘 ~ 오늘+365일(KST)', () => {
    const today = '2026-12-10'
    assert.deepEqual(shipDateBounds(today), { min: '2026-12-10', max: '2027-12-10' })
    assert.equal(validateShipDate('2026-12-10', today), null)
    assert.equal(validateShipDate('2027-12-10', today), null)
    assert.ok(validateShipDate('2026-12-09', today))
    assert.ok(validateShipDate('2027-12-11', today))
    assert.ok(validateShipDate('', today))
    assert.ok(validateShipDate('2026-02-30', today))
  })
  it('본문: 메모는 앞뒤 공백을 빼고 비면 보내지 않는다, 빈 그룹은 items 없음', () => {
    assert.deepEqual(buildItemBody({ regionCode: '1101', itemId: 101, shipDate: '2026-12-24', label: '  ' }), { regionCode: '1101', itemId: 101, shipDate: '2026-12-24' })
    assert.deepEqual(buildItemBody({ regionCode: '1101', itemId: 101, shipDate: '2026-12-24', label: ' 1차 ' }).label, '1차')
    assert.deepEqual(buildCreateGroupBody(' 12월 '), { name: '12월' })
  })
  it('WG-7: 바뀐 필드만, 메모 비우기는 null, 바뀐 것이 없으면 null', () => {
    const original = { shipDate: '2026-12-24', label: '1차' }
    assert.equal(buildItemPatch(original, { shipDate: '2026-12-24', label: ' 1차 ' }), null)
    assert.deepEqual(buildItemPatch(original, { shipDate: '2026-12-31', label: '1차' }), { shipDate: '2026-12-31' })
    assert.deepEqual(buildItemPatch(original, { shipDate: '2026-12-24', label: '' }), { label: null })
    assert.deepEqual(buildItemPatch({ shipDate: '2026-12-24', label: null }, { shipDate: '2026-12-24', label: '새 메모' }), { label: '새 메모' })
  })
})

describe('화면 표시 도우미', () => {
  it('품목 이름: 이름 · 품종(이름과 다를 때) · 등급', () => {
    assert.equal(itemTitle({ name: '사과', kind: '후지', grade: '상품', unit: '10개' }), '사과 · 후지 · 상품')
    assert.equal(itemTitle({ name: '양파', kind: '양파', grade: '상품' }), '양파 · 상품')
  })
  it('남은 날', () => {
    assert.equal(shipCountdown('2026-12-17', '2026-12-10'), 'D-7')
    assert.equal(shipCountdown('2026-12-10', '2026-12-10'), '오늘 출하')
    assert.equal(shipCountdown('2026-12-09', '2026-12-10'), '출하일 지남')
  })
})

describe('오류 코드별 문구 (계약 8장)', () => {
  it('409 중복·제한, 404 그룹 없음(목록으로), 항목 없음(다시 맞춤), 503 항목 추가 불가', () => {
    const name = describeWatchError(http(409, 'WATCH_GROUP_NAME_DUPLICATED'))
    assert.equal(name.field, 'name')
    assert.match(name.title, /같은 이름/)
    assert.equal(describeWatchError(http(409, 'WATCH_ITEM_DUPLICATED')).field, 'shipDate')
    assert.match(describeWatchError(http(409, 'WATCH_GROUP_LIMIT_EXCEEDED')).message, /20개/)
    assert.match(describeWatchError(http(409, 'WATCH_ITEM_LIMIT_EXCEEDED')).message, /30개/)
    const gone = describeWatchError(http(404, 'WATCH_GROUP_NOT_FOUND'))
    assert.equal(gone.list, true)
    assert.equal(describeWatchError(http(404, 'WATCH_ITEM_NOT_FOUND')).refresh, true)
    const off = describeWatchError(http(503, 'PRICE_API_UNAVAILABLE'))
    assert.match(off.title, /작물을 추가할 수 없어요/)
    assert.equal(off.retry, true)
    assert.match(describeWatchError(http(404, 'ITEM_NOT_AVAILABLE_IN_REGION')).title, /제공하지 않는/)
  })
  it('400은 errors의 필드(items[0].shipDate → shipDate)를 고칠 칸으로 넘긴다', () => {
    assert.equal(describeWatchError(http(400, 'INVALID_INPUT', [{ field: 'items[0].shipDate', message: 'x' }])).field, 'shipDate')
    assert.equal(describeWatchError(http(400, 'INVALID_INPUT', [{ field: 'name', message: 'x' }])).field, 'name')
  })
  it('서버 원문(detail)은 쓰지 않고, 모르는 코드는 공통 문구, 401은 auth', () => {
    const error = new ApiError({ kind: 'http', status: 409, code: 'SOMETHING_NEW', detail: '서버 원문', problem: true })
    const info = describeWatchError(error)
    assert.ok(!info.message.includes('서버 원문'))
    assert.equal(describeWatchError(http(401, 'AUTH_UNAUTHORIZED')).auth, true)
    assert.equal(describeWatchError(new ApiError({ kind: 'network' })).retry, true)
  })
})
