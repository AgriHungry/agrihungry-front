import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createWatchApi } from '../src/features/watch/watchApi.js'
import { buildItemPatch } from '../src/features/watch/watchContract.js'
import { WATCH_FAIL_CODES, createWatchMockServer } from '../src/mocks/watch/watchMockServer.js'

/**
 * SCRUM-119: API 모듈(WG-1~WG-8)이 계약대로 요청을 보내고 응답을 검사하는지, 개발 mock이 계약의 규칙(검사 순서·소유권·상태 계산·오류 코드)을
 * 재현하는지 확인한다. 실제 BE와 연결한 검사가 아니다. 오늘은 2026-12-10(KST, 목요일)로 고정한다.
 * 가격 mock 표본 기준일은 어제(2026-12-09)다.
 */
const NOW = new Date('2026-12-10T03:00:00Z')
const TODAY = '2026-12-10'
const FARMER = { memberId: 100, nickname: '목업농부', role: 'USER' }
const OTHER = { memberId: 102, nickname: '목업농부둘', role: 'USER' }

function setup() {
  const tokens = { farmer: FARMER, other: OTHER }
  const authenticate = async (header) => {
    const me = tokens[String(header).replace('Bearer ', '')]
    return me ? { me } : { problem: 'AUTH_UNAUTHORIZED' }
  }
  const server = createWatchMockServer({ authenticate, now: () => NOW })
  const requests = []
  const spy = (url, init) => {
    requests.push({ url, method: init.method, body: init.body })
    return server.fetch(url, init)
  }
  const clientFor = (who) => createWatchApi(createHttpClient({ env: mockEnv(spy), headers: who ? { Authorization: `Bearer ${who}` } : undefined }))
  return { server, requests, guest: clientFor(null), farmer: clientFor('farmer'), other: clientFor('other') }
}
const rejects = (promise, status, code) =>
  assert.rejects(promise, (e) => e.kind === 'http' && e.status === status && (code === undefined || e.code === code), `${status} ${code ?? ''}`)

describe('API 모듈: 경로·메서드·본문 (WG-1~WG-8)', () => {
  it('여덟 경로를 계약의 메서드와 경로로 부르고, 본문은 JSON이다', async () => {
    const { farmer, requests } = setup()
    const created = await farmer.createGroup({ name: '  새 그룹  ', items: [{ regionCode: '3211', itemId: 1, shipDate: '2026-12-24', label: ' 1차 ' }] })
    const gid = created.groupId
    const wid = created.items[0].watchItemId
    await farmer.listGroups()
    await farmer.getGroup(gid)
    await farmer.renameGroup(gid, '바꾼 이름')
    const added = await farmer.addItem(gid, { regionCode: '3511', itemId: 4, shipDate: '2026-12-31', label: '' })
    await farmer.updateItem(gid, wid, { shipDate: '2026-12-26' })
    await farmer.removeItem(gid, added.watchItemId)
    await farmer.removeGroup(gid)
    assert.deepEqual(
      requests.map((r) => `${r.method} ${r.url}`),
      [
        'POST /api/v1/watch-groups',
        'GET /api/v1/watch-groups',
        `GET /api/v1/watch-groups/${gid}`,
        `PATCH /api/v1/watch-groups/${gid}`,
        `POST /api/v1/watch-groups/${gid}/items`,
        `PATCH /api/v1/watch-groups/${gid}/items/${wid}`,
        `DELETE /api/v1/watch-groups/${gid}/items/${added.watchItemId}`,
        `DELETE /api/v1/watch-groups/${gid}`,
      ],
    )
    assert.deepEqual(JSON.parse(requests[0].body), { name: '새 그룹', items: [{ regionCode: '3211', itemId: 1, shipDate: '2026-12-24', label: '1차' }] })
    assert.deepEqual(JSON.parse(requests[3].body), { name: '바꾼 이름' })
    assert.deepEqual(JSON.parse(requests[4].body), { regionCode: '3511', itemId: 4, shipDate: '2026-12-31' }, '빈 메모는 보내지 않는다')
    assert.deepEqual(JSON.parse(requests[5].body), { shipDate: '2026-12-26' })
  })
  it('빈 그룹은 items 없이 만든다. id가 양의 정수가 아니면 요청 전에 막는다. 바꿀 필드가 없으면 WG-7을 보내지 않는다', async () => {
    const { farmer, requests } = setup()
    const empty = await farmer.createGroup({ name: '빈 그룹' })
    assert.deepEqual(JSON.parse(requests[0].body), { name: '빈 그룹' })
    assert.deepEqual(empty.items, [])
    await assert.rejects(farmer.getGroup(0), TypeError)
    await assert.rejects(farmer.getGroup('3'), TypeError)
    await assert.rejects(farmer.updateItem(empty.groupId, 1, null), TypeError)
    await assert.rejects(farmer.updateItem(empty.groupId, 1, {}), TypeError)
    assert.equal(requests.length, 1)
  })
  it('응답 형식이 계약과 다르면 ApiError(kind parse)', async () => {
    const bad = (body) => createWatchApi(createHttpClient({ env: mockEnv(async () => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })) }))
    await assert.rejects(bad({ content: [] }).listGroups(), (e) => e.kind === 'parse')
    await assert.rejects(bad({ groups: [{ groupId: 'x', name: 'a', itemCount: 0 }] }).listGroups(), (e) => e.kind === 'parse')
    await assert.rejects(bad({ groupId: 1, name: 'a', items: [{ watchItemId: 1 }] }).getGroup(1), (e) => e.kind === 'parse')
    await assert.rejects(bad({ groupId: 1, name: 'a' }).getGroup(1), (e) => e.kind === 'parse')
  })
})

describe('mock: 목록·상세와 시드', () => {
  it('비로그인은 모든 경로가 401 AUTH_UNAUTHORIZED', async () => {
    const { guest } = setup()
    await rejects(guest.listGroups(), 401, 'AUTH_UNAUTHORIZED')
    await rejects(guest.getGroup(1), 401, 'AUTH_UNAUTHORIZED')
    await rejects(guest.createGroup({ name: 'a' }), 401, 'AUTH_UNAUTHORIZED')
  })
  it('시드 회원은 그룹 3개(updatedAt 내림차순), 다른 회원은 빈 목록', async () => {
    const { farmer, other } = setup()
    const { groups } = await farmer.listGroups()
    assert.deepEqual(groups.map((g) => g.name), ['1월 출하 (빈 그룹)', '12월 출하 예정', '지난 출하 정리'])
    const dec = groups[1]
    assert.equal(dec.itemCount, 6)
    assert.equal(dec.nextShipDate, '2026-12-17')
    assert.deepEqual(dec.summary, { up: 1, down: 1, unchanged: 1, noNewObservation: 1, noBaseline: 1, noPrice: 1 })
    assert.equal(groups[2].nextShipDate, null, '모든 출하일이 지났으면 null')
    assert.deepEqual((await other.listGroups()).groups, [])
  })
  it('상세: 출하일 오름차순, 실측 6종·예측 여러 상태, 지난 출하일·제공 안 함 표시', async () => {
    const { farmer } = setup()
    const { groups } = await farmer.listGroups()
    const dec = await farmer.getGroup(groups.find((g) => g.name === '12월 출하 예정').groupId)
    assert.equal(dec.priceType, 'RETAIL')
    assert.equal(dec.currency, 'KRW')
    const dates = dec.items.map((i) => i.shipDate)
    assert.deepEqual(dates, [...dates].sort())
    assert.deepEqual(new Set(dec.items.map((i) => i.actual.status)), new Set(['UP', 'DOWN', 'UNCHANGED', 'NO_NEW_OBSERVATION', 'NO_BASELINE', 'NO_PRICE']))
    const up = dec.items.find((i) => i.actual.status === 'UP')
    assert.equal(up.actual.changeAmount, up.actual.latest.price - up.actual.base.price)
    assert.equal(up.actual.changeRate, Math.round((up.actual.changeAmount / up.actual.base.price) * 1000) / 10)
    assert.ok(up.actual.latest.date > up.actual.base.date)
    assert.deepEqual(up.prediction.status, 'AVAILABLE')
    assert.equal(up.prediction.targetDate, up.shipDate)
    const noPrice = dec.items.find((i) => i.actual.status === 'NO_PRICE')
    assert.equal(noPrice.actual.base, null)
    assert.equal(noPrice.actual.latest, null)
    const noBase = dec.items.find((i) => i.actual.status === 'NO_BASELINE')
    assert.equal(noBase.actual.base, null)
    assert.ok(noBase.actual.latest)
    assert.ok(dec.items.every((i) => i.offered === true && i.shipDatePassed === false))
    const past = await farmer.getGroup(groups.find((g) => g.name === '지난 출하 정리').groupId)
    assert.ok(past.items.every((i) => i.shipDatePassed === true))
    assert.ok(past.items.some((i) => i.offered === false), '강릉 양파는 지금 제공하지 않는 조합')
  })
  it('다른 회원의 그룹·항목은 존재를 숨기고 404', async () => {
    const { farmer, other } = setup()
    const gid = (await farmer.listGroups()).groups[1].groupId
    const wid = (await farmer.getGroup(gid)).items[0].watchItemId
    await rejects(other.getGroup(gid), 404, 'WATCH_GROUP_NOT_FOUND')
    await rejects(other.renameGroup(gid, 'x'), 404, 'WATCH_GROUP_NOT_FOUND')
    await rejects(other.removeGroup(gid), 404, 'WATCH_GROUP_NOT_FOUND')
    await rejects(other.addItem(gid, { regionCode: '3211', itemId: 1, shipDate: TODAY }), 404, 'WATCH_GROUP_NOT_FOUND')
    await rejects(other.updateItem(gid, wid, { label: 'x' }), 404, 'WATCH_GROUP_NOT_FOUND')
    await rejects(other.removeItem(gid, wid), 404, 'WATCH_GROUP_NOT_FOUND')
    // 경로 그룹에 속하지 않은 항목
    const otherGroup = (await farmer.listGroups()).groups[0].groupId
    await rejects(farmer.removeItem(otherGroup, wid), 404, 'WATCH_ITEM_NOT_FOUND')
  })
})

describe('mock: 만들기·고치기·지우기', () => {
  it('새로 담은 항목은 기준가가 최신 실측이라 "등록 후 새 관측 없음", 미수집 지역은 "가격 정보 없음"', async () => {
    const { farmer } = setup()
    const g = await farmer.createGroup({ name: '새 그룹', items: [{ regionCode: '3211', itemId: 3, shipDate: TODAY }] })
    assert.equal(g.items[0].actual.status, 'NO_NEW_OBSERVATION')
    assert.equal(g.items[0].actual.base.date, '2026-12-09')
    assert.equal(g.items[0].prediction.status, 'DISABLED')
    const added = await farmer.addItem(g.groupId, { regionCode: '3711', itemId: 1, shipDate: '2027-12-10' })
    assert.equal(added.actual.status, 'NO_PRICE')
  })
  it('검증 400: 이름 1~30자(공백 제거·코드포인트), 출하일 오늘~+365일, 메모 20자, items 31개', async () => {
    const { farmer } = setup()
    await rejects(farmer.createGroup({ name: '   ' }), 400, 'INVALID_INPUT')
    await rejects(farmer.createGroup({ name: 'a'.repeat(31) }), 400, 'INVALID_INPUT')
    assert.ok(await farmer.createGroup({ name: '가'.repeat(30) }))
    const gid = (await farmer.createGroup({ name: '검증' })).groupId
    await rejects(farmer.addItem(gid, { regionCode: '3211', itemId: 1, shipDate: '2026-12-09' }), 400, 'INVALID_INPUT')
    await rejects(farmer.addItem(gid, { regionCode: '3211', itemId: 1, shipDate: '2027-12-11' }), 400, 'INVALID_INPUT')
    assert.ok(await farmer.addItem(gid, { regionCode: '3211', itemId: 1, shipDate: '2027-12-10' }))
    await rejects(farmer.addItem(gid, { regionCode: '3211', itemId: 1, shipDate: TODAY, label: 'x'.repeat(21) }), 400, 'INVALID_INPUT')
    const items = Array.from({ length: 31 }, (_, i) => ({ regionCode: '3211', itemId: 1, shipDate: `2027-01-${String((i % 28) + 1).padStart(2, '0')}` }))
    await rejects(farmer.createGroup({ name: '많음', items }), 400, 'INVALID_INPUT')
  })
  it('400 errors의 필드 이름: items[0].shipDate', async () => {
    const { farmer } = setup()
    await assert.rejects(farmer.createGroup({ name: 'x', items: [{ regionCode: '3211', itemId: 1, shipDate: '2020-01-01' }] }), (e) => e.errors.some((f) => f.field === 'items[0].shipDate'))
  })
  it('409: 같은 이름, 같은 (지역·품목·출하일), 그룹 20개·항목 30개', async () => {
    const { farmer } = setup()
    await rejects(farmer.createGroup({ name: '12월 출하 예정' }), 409, 'WATCH_GROUP_NAME_DUPLICATED')
    const g = await farmer.createGroup({ name: '중복 확인', items: [{ regionCode: '3211', itemId: 1, shipDate: TODAY }] })
    await rejects(farmer.addItem(g.groupId, { regionCode: '3211', itemId: 1, shipDate: TODAY, label: '다른 메모' }), 409, 'WATCH_ITEM_DUPLICATED')
    assert.ok(await farmer.addItem(g.groupId, { regionCode: '3211', itemId: 1, shipDate: '2026-12-11' }), '출하일이 다르면 따로 담는다')
    await rejects(farmer.renameGroup(g.groupId, '지난 출하 정리'), 409, 'WATCH_GROUP_NAME_DUPLICATED')
    assert.equal((await farmer.renameGroup(g.groupId, '중복 확인')).name, '중복 확인', '같은 이름으로 바꾸면 변경 없음 200')
    for (let i = 0; i < 16; i += 1) await farmer.createGroup({ name: `그룹 ${i}` })
    await rejects(farmer.createGroup({ name: '스물한 번째' }), 409, 'WATCH_GROUP_LIMIT_EXCEEDED')
    for (let i = 2; i < 30; i += 1) await farmer.addItem(g.groupId, { regionCode: '3211', itemId: 2, shipDate: `2027-0${1 + Math.floor(i / 28)}-${String((i % 28) + 1).padStart(2, '0')}` })
    await rejects(farmer.addItem(g.groupId, { regionCode: '3211', itemId: 3, shipDate: TODAY }), 409, 'WATCH_ITEM_LIMIT_EXCEEDED')
  })
  it('카탈로그 404: 없는 지역·품목, 지역에서 제공하지 않는 조합. WG-2 실패는 그룹을 만들지 않는다', async () => {
    const { farmer } = setup()
    const gid = (await farmer.createGroup({ name: '카탈로그' })).groupId
    await rejects(farmer.addItem(gid, { regionCode: '9999', itemId: 1, shipDate: TODAY }), 404, 'REGION_NOT_FOUND')
    await rejects(farmer.addItem(gid, { regionCode: '3211', itemId: 99, shipDate: TODAY }), 404, 'ITEM_NOT_FOUND')
    await rejects(farmer.addItem(gid, { regionCode: '3214', itemId: 3, shipDate: TODAY }), 404, 'ITEM_NOT_AVAILABLE_IN_REGION')
    const before = (await farmer.listGroups()).groups.length
    await rejects(farmer.createGroup({ name: '실패', items: [{ regionCode: '3211', itemId: 1, shipDate: TODAY }, { regionCode: '3214', itemId: 3, shipDate: TODAY }] }), 404, 'ITEM_NOT_AVAILABLE_IN_REGION')
    assert.equal((await farmer.listGroups()).groups.length, before)
  })
  it('WG-7: 출하일·메모만 바꾸고 기준가는 그대로. label null은 메모 지우기, 빈 본문은 400', async () => {
    const { farmer } = setup()
    const g = await farmer.createGroup({ name: '수정', items: [{ regionCode: '3211', itemId: 1, shipDate: TODAY, label: '메모' }] })
    const item = g.items[0]
    const patch = buildItemPatch(item, { shipDate: '2026-12-20', label: '' })
    assert.deepEqual(patch, { shipDate: '2026-12-20', label: null })
    const updated = await farmer.updateItem(g.groupId, item.watchItemId, patch)
    assert.equal(updated.shipDate, '2026-12-20')
    assert.equal(updated.label, null)
    assert.deepEqual(updated.actual.base, item.actual.base)
    await rejects(farmer.updateItem(g.groupId, item.watchItemId, { shipDate: '2026-12-01' }), 400, 'INVALID_INPUT')
  })
  it('목록 정렬은 변경이 생긴 그룹이 위로 온다(이름 변경·항목 변경)', async () => {
    const { farmer } = setup()
    const { groups } = await farmer.listGroups()
    const last = groups.at(-1)
    await farmer.renameGroup(last.groupId, '맨 위로')
    assert.equal((await farmer.listGroups()).groups[0].groupId, last.groupId)
    const middle = (await farmer.listGroups()).groups[2]
    const wid = (await farmer.getGroup(middle.groupId)).items[0].watchItemId
    await farmer.removeItem(middle.groupId, wid)
    assert.equal((await farmer.listGroups()).groups[0].groupId, middle.groupId)
  })
  it('WG-5: 그룹과 항목을 지우고 다른 그룹은 그대로', async () => {
    const { farmer } = setup()
    const { groups } = await farmer.listGroups()
    const target = groups.find((g) => g.name === '12월 출하 예정')
    await farmer.removeGroup(target.groupId)
    await rejects(farmer.getGroup(target.groupId), 404, 'WATCH_GROUP_NOT_FOUND')
    const after = (await farmer.listGroups()).groups
    assert.equal(after.length, 2)
    assert.equal(after.find((g) => g.name === '지난 출하 정리').itemCount, 2)
  })
})

describe('mock: 가격 기능 꺼짐·표시 모드·오류 주입', () => {
  it('가격 기능 꺼짐: UNAVAILABLE·offered null·summary null, 항목 추가만 503(그룹 미생성), 나머지 CRUD 동작', async () => {
    const { farmer, other, server } = setup()
    server.setPriceApi(false)
    const { groups } = await farmer.listGroups()
    assert.ok(groups.every((g) => g.summary === null))
    const dec = await farmer.getGroup(groups.find((g) => g.name === '12월 출하 예정').groupId)
    assert.ok(dec.items.every((i) => i.actual.status === 'UNAVAILABLE' && i.offered === null && i.actual.base === null))
    await rejects(farmer.addItem(dec.groupId, { regionCode: '3211', itemId: 1, shipDate: '2027-01-05' }), 503, 'PRICE_API_UNAVAILABLE')
    await rejects(farmer.createGroup({ name: '꺼짐', items: [{ regionCode: '3211', itemId: 1, shipDate: TODAY }] }), 503, 'PRICE_API_UNAVAILABLE')
    assert.equal((await farmer.listGroups()).groups.length, 3)
    assert.ok(await farmer.createGroup({ name: '빈 그룹은 된다' }))
    assert.ok(await farmer.renameGroup(dec.groupId, '이름 변경은 된다'))
    assert.ok(await farmer.updateItem(dec.groupId, dec.items[0].watchItemId, { label: '수정은 된다' }))
    // 검사 순서: 다른 회원 그룹은 가격 기능과 무관하게 404
    await rejects(other.addItem(dec.groupId, { regionCode: '3211', itemId: 1, shipDate: TODAY }), 404, 'WATCH_GROUP_NOT_FOUND')
  })
  it('실측·예측 표시 모드는 모든 항목을 한 상태로 바꾼다', async () => {
    const { farmer, server } = setup()
    const gid = (await farmer.listGroups()).groups[1].groupId
    server.setActualMode('DOWN')
    server.setPredictionMode('NO_DATA')
    const dec = await farmer.getGroup(gid)
    assert.ok(dec.items.every((i) => i.actual.status === 'DOWN' && i.actual.changeAmount < 0))
    assert.ok(dec.items.every((i) => i.prediction.status === 'NO_DATA' && i.prediction.baseDate && i.prediction.price === null))
    assert.throws(() => server.setActualMode('UNAVAILABLE'), TypeError)
  })
  it('오류 주입: 그룹 없음은 그룹을 지운 뒤 진짜 404, 그 밖의 코드는 그대로 응답하고 한 번만 걸린다', async () => {
    const { farmer, server } = setup()
    assert.ok(WATCH_FAIL_CODES.includes('WATCH_ITEM_DUPLICATED'))
    const gid = (await farmer.listGroups()).groups[1].groupId
    server.failNext('WATCH_GROUP_NOT_FOUND', 'detail')
    await rejects(farmer.getGroup(gid), 404, 'WATCH_GROUP_NOT_FOUND')
    await rejects(farmer.getGroup(gid), 404, 'WATCH_GROUP_NOT_FOUND')
    server.failNext('PRICE_API_UNAVAILABLE', 'write')
    const g = (await farmer.listGroups()).groups[0]
    await rejects(farmer.addItem(g.groupId, { regionCode: '3211', itemId: 1, shipDate: TODAY }), 503, 'PRICE_API_UNAVAILABLE')
    assert.ok(await farmer.addItem(g.groupId, { regionCode: '3211', itemId: 1, shipDate: TODAY }))
    server.failNext('INTERNAL_ERROR', 'list')
    await rejects(farmer.listGroups(), 500)
  })
  it('응답에 Cache-Control: private, no-store와 생성 시 Location이 있다', async () => {
    const { server } = setup()
    const res = await server.fetch('/api/v1/watch-groups', { method: 'POST', headers: { Authorization: 'Bearer farmer', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '헤더' }) })
    assert.equal(res.status, 201)
    assert.equal(res.headers.get('Cache-Control'), 'private, no-store')
    assert.match(res.headers.get('Location'), /^\/api\/v1\/watch-groups\/\d+$/)
  })
})
