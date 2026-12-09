import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createChallengeApi } from '../src/features/challenges/challengeApi.js'
import { buildChallengeForm, buildCheckinForm, buildCheckinPatch, homeCards, withRounds } from '../src/features/challenges/challengeContract.js'
import { FAIL_CODES, createChallengeMockServer } from '../src/mocks/challenge/challengeMockServer.js'

/**
 * SCRUM-114: 개발 mock이 계약(CH-1~CH-11, 인증 사진 읽기)과 오류를 재현하는지 확인한다.
 * 실제 BE·R2 저장소와 연결한 검사가 아니라, 화면이 기대는 mock의 규칙(판정 순서·상태 계산·오류 코드)을 고정한다.
 * 오늘은 2026-12-09(KST)로 고정한다.
 */
const NOW = new Date('2026-12-09T03:00:00Z')
const FARMER = { memberId: 100, nickname: '목업농부', role: 'USER' }
const ADMIN = { memberId: 901, nickname: '목업관리자', role: 'ADMIN' }
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])
const img = (bytes, name = 'a.png', type = 'image/png') => new File([bytes], name, { type })

function setup(as = FARMER) {
  const tokens = { farmer: FARMER, admin: ADMIN, other: { memberId: 102, nickname: '목업농부둘', role: 'USER' } }
  const authenticate = async (header) => {
    const me = tokens[String(header).replace('Bearer ', '')]
    return me ? { me } : { problem: 'AUTH_UNAUTHORIZED' }
  }
  const server = createChallengeMockServer({ authenticate, now: () => NOW, createObjectURL: () => 'blob:cover/1' })
  const clientFor = (who) =>
    createChallengeApi(createHttpClient({ env: mockEnv(server.fetch), headers: who ? { Authorization: `Bearer ${who}` } : undefined }))
  return { server, guest: clientFor(null), farmer: clientFor('farmer'), admin: clientFor('admin'), other: clientFor('other'), api: clientFor(as === ADMIN ? 'admin' : 'farmer') }
}
const rejects = (promise, status, code) =>
  assert.rejects(promise, (e) => e.kind === 'http' && e.status === status && (code === undefined || e.code === code), `${status} ${code ?? ''}`)

describe('목록·상세 (CH-2·CH-3·CH-7)', () => {
  it('비로그인도 목록을 본다: 삭제된 챌린지는 빠지고, 시작일 내림차순이며, my는 null이다', async () => {
    const { guest } = setup()
    const page = await guest.list({ size: 20 })
    assert.equal(page.totalElements, 8)
    assert.ok(page.content.every((c) => !c.deleted && c.my === null))
    const starts = page.content.map((c) => c.startDate)
    assert.deepEqual(starts, [...starts].sort().reverse())
    assert.equal(page.page, 1)
  })
  it('상태 필터와 쪽·size', async () => {
    const { guest } = setup()
    for (const status of ['UPCOMING', 'ONGOING', 'ENDED']) {
      const page = await guest.list({ status })
      assert.ok(page.content.length > 0 && page.content.every((c) => c.status === status), status)
    }
    const small = await guest.list({ page: 2, size: 3 })
    assert.equal(small.content.length, 3)
    assert.equal(small.totalPages, 3)
    assert.equal((await guest.list({ page: 99, size: 3 })).content.length, 0, '범위 밖은 200 + 빈 content')
    await rejects(guest.list({ size: 101 }), 400, 'INVALID_INPUT')
  })
  it('시드: 예정·진행 중·종료, 참여 전·참여 중·달성·미달성·그만둠·삭제됨이 모두 보인다', async () => {
    const { farmer } = setup()
    const mine = await farmer.listMine({ size: 50 })
    const kinds = mine.content.map((c) => (c.deleted ? 'deleted' : `${c.status}/${c.my.status}`))
    for (const k of ['ONGOING/JOINED', 'ONGOING/COMPLETED', 'ENDED/COMPLETED', 'ENDED/FAILED', 'ONGOING/QUIT', 'deleted']) assert.ok(kinds.includes(k), k)
    const deleted = mine.content.find((c) => c.deleted)
    assert.equal(deleted.status, 'ENDED')
    assert.equal(deleted.imageUrl, null)
    const all = await farmer.list({ size: 50 })
    assert.ok(all.content.some((c) => c.status === 'UPCOMING' && c.my === null))
    assert.ok(all.content.some((c) => c.status === 'ONGOING' && c.my === null))
  })
  it('내 챌린지는 로그인이 필요하고(401), 참여하지 않은 회원은 비어 있다', async () => {
    const { guest, other } = setup()
    await rejects(guest.listMine(), 401)
    assert.equal((await other.listMine()).totalElements, 0)
  })
  it('상세: 삭제된 챌린지는 404 CHALLENGE_NOT_FOUND, canDelete는 관리자에게만 true', async () => {
    const { guest, farmer, admin } = setup()
    await rejects(guest.get(6), 404, 'CHALLENGE_NOT_FOUND')
    await rejects(farmer.get(999), 404, 'CHALLENGE_NOT_FOUND')
    assert.equal((await guest.get(1)).canDelete, false)
    assert.equal((await farmer.get(1)).canDelete, false)
    assert.equal((await admin.get(1)).canDelete, true)
    const detail = await farmer.get(1)
    assert.equal(detail.my.checkinCount, 3)
    assert.equal(detail.my.checkedInToday, false)
  })
  it('홈 카드 입력(CH-7): 진행 중 + 참여 중 + 삭제 아님 → 2개 (인증 전 1, 인증 완료 1)', async () => {
    const { farmer } = setup()
    const cards = homeCards((await farmer.listMine({ size: 50 })).content)
    assert.deepEqual(cards.map((c) => [c.challenge.challengeId, c.needsCheckin]), [[7, false], [1, true]])
  })
})

describe('참여·그만두기 (CH-5·CH-6)', () => {
  it('참여: 진행 중·예정 모두 가능(200 상세), 참여자 수가 늘고 my가 생긴다', async () => {
    const { other } = setup()
    const before = await other.get(8)
    const joined = await other.join(8)
    assert.equal(joined.my.status, 'JOINED')
    assert.equal(joined.participantCount, before.participantCount + 1)
    assert.equal((await other.join(2)).status, 'UPCOMING', '시작 전에도 참여할 수 있다')
  })
  it('종료된 챌린지는 참여·그만두기가 409 CHALLENGE_ENDED', async () => {
    const { other, farmer } = setup()
    await rejects(other.join(3), 409, 'CHALLENGE_ENDED')
    await rejects(farmer.quit(3), 409, 'CHALLENGE_ENDED')
  })
  it('그만두기: 참여하지 않았으면 404 CHALLENGE_NOT_JOINED, 그만둔 뒤 다시 참여하면 이전 기록이 이어진다', async () => {
    const { other, farmer } = setup()
    await rejects(other.quit(8), 404, 'CHALLENGE_NOT_JOINED')
    await farmer.quit(1)
    assert.equal((await farmer.get(1)).my.status, 'QUIT')
    assert.equal((await farmer.get(1)).my.checkinCount, 3, '인증 수는 그대로')
    assert.equal((await farmer.listCheckins(1)).length, 3, '그만둔 회원도 자기 기록을 읽는다(CH-8)')
    await rejects(farmer.quit(1), 404, 'CHALLENGE_NOT_JOINED')
    await farmer.join(1)
    assert.equal((await farmer.listCheckins(1)).length, 3, '이전 인증 기록이 이어진다')
  })
  it('삭제된 챌린지는 참여·그만두기도 404 CHALLENGE_NOT_FOUND이고, 비로그인은 401', async () => {
    const { farmer, guest } = setup()
    await rejects(farmer.join(6), 404, 'CHALLENGE_NOT_FOUND')
    await rejects(farmer.quit(6), 404, 'CHALLENGE_NOT_FOUND')
    await rejects(guest.join(8), 401)
  })
})

describe('인증 (CH-8~CH-11)', () => {
  it('CH-8: 날짜 내림차순, 본인 것만. N회차는 화면이 센다', async () => {
    const { farmer, other } = setup()
    const rows = await farmer.listCheckins(1)
    assert.deepEqual(rows.map((r) => r.date), [...rows.map((r) => r.date)].sort().reverse())
    assert.deepEqual(withRounds(rows).map((r) => r.round), [3, 2, 1])
    assert.equal(rows.filter((r) => r.imageUrl).length, 2)
    await rejects(other.listCheckins(1), 404, 'CHALLENGE_NOT_JOINED')
  })
  it('그만둔 회원: 기록·사진은 읽고(200), 인증·수정·삭제는 404 CHALLENGE_NOT_JOINED. 참여한 적이 없으면 읽기도 404', async () => {
    const { farmer, other } = setup()
    const before = await farmer.listCheckins(1)
    const photo = before.find((r) => r.imageUrl)
    await farmer.quit(1)
    const rows = await farmer.listCheckins(1)
    assert.deepEqual(rows.map((r) => r.checkinId), before.map((r) => r.checkinId))
    assert.ok((await farmer.checkinImage(1, photo.checkinId)).size > 0)
    await rejects(farmer.checkIn(1, buildCheckinForm()), 404, 'CHALLENGE_NOT_JOINED')
    await rejects(farmer.updateCheckin(1, rows[0].checkinId, buildCheckinPatch({ original: rows[0], memo: '수정' })), 404, 'CHALLENGE_NOT_JOINED')
    await rejects(farmer.removeCheckin(1, rows[0].checkinId), 404, 'CHALLENGE_NOT_JOINED')
    await rejects(other.checkinImage(1, photo.checkinId), 404, 'CHALLENGE_NOT_JOINED')
    assert.equal((await farmer.listCheckins(1)).length, before.length, '삭제되지 않았다')
  })
  it('CH-9: 메모·사진 없이 한 번 눌러 201, 같은 날 두 번째는 409 ALREADY_CHECKED_IN', async () => {
    const { farmer } = setup()
    const first = await farmer.checkIn(1, buildCheckinForm())
    assert.equal(first.date, '2026-12-09')
    assert.equal(first.memo, null)
    assert.equal(first.imageUrl, null)
    const detail = await farmer.get(1)
    assert.equal(detail.my.checkedInToday, true)
    assert.equal(detail.my.checkinCount, 4)
    await rejects(farmer.checkIn(1, buildCheckinForm()), 409, 'ALREADY_CHECKED_IN')
  })
  it('CH-9: 시작 전·종료 뒤는 409 CHALLENGE_NOT_ONGOING, 참여하지 않았으면 404', async () => {
    const { farmer, other } = setup()
    await farmer.join(2)
    await rejects(farmer.checkIn(2, buildCheckinForm()), 409, 'CHALLENGE_NOT_ONGOING')
    await rejects(farmer.checkIn(3, buildCheckinForm()), 409, 'CHALLENGE_NOT_ONGOING')
    await rejects(other.checkIn(1, buildCheckinForm()), 404, 'CHALLENGE_NOT_JOINED')
  })
  it('CH-9: 메모 200자 초과 400, 사진은 JPEG·PNG만(WebP는 400 INVALID_IMAGE), 20,000,000바이트 초과 413', async () => {
    const { farmer } = setup()
    await assert.rejects(farmer.checkIn(1, buildCheckinForm({ memo: '가'.repeat(201) })), (e) => e.status === 400 && e.errors[0].field === 'memo')
    await rejects(farmer.checkIn(1, buildCheckinForm({ image: img(WEBP, 'a.webp', 'image/webp') })), 400, 'INVALID_IMAGE')
    await rejects(farmer.checkIn(1, buildCheckinForm({ image: img(new Uint8Array([1, 2, 3, 4]), 'a.png') })), 400, 'INVALID_IMAGE')
    const big = new Uint8Array(20_000_001)
    big.set(PNG)
    await rejects(farmer.checkIn(1, buildCheckinForm({ image: img(big) })), 413, 'IMAGE_TOO_LARGE')
    const exact = new Uint8Array(20_000_000)
    exact.set(PNG)
    const ok = await farmer.checkIn(1, buildCheckinForm({ memo: '메모', image: img(exact) }))
    assert.equal(ok.memo, '메모')
    assert.ok(ok.imageUrl)
  })
  it('인증 사진 읽기: Bearer가 있어야 하고 본인 것만, 이미지 Blob으로 받는다', async () => {
    const { farmer, other, guest, server } = setup()
    const rows = await farmer.listCheckins(1)
    const withPhoto = rows.find((r) => r.imageUrl)
    assert.match(withPhoto.imageUrl, /\/challenges\/1\/checkins\/\d+\/image$/)
    const blob = await farmer.checkinImage(1, withPhoto.checkinId)
    assert.equal(blob.type, 'image/png')
    assert.ok(blob.size > 0)
    await rejects(guest.checkinImage(1, withPhoto.checkinId), 401)
    await rejects(other.checkinImage(1, withPhoto.checkinId), 404, 'CHALLENGE_NOT_JOINED')
    const noPhoto = rows.find((r) => !r.imageUrl)
    await rejects(farmer.checkinImage(1, noPhoto.checkinId), 404, 'CHECKIN_NOT_FOUND')
    assert.ok(server.log.some((e) => e.path.endsWith('/image') && e.status === 200))
  })
  it('CH-10: 메모를 바꾸고 비우고, 사진을 올리고 빼고, 바뀐 것이 없으면 본문을 보내지 않는다', async () => {
    const { farmer } = setup()
    const [latest] = await farmer.listCheckins(1)
    const edited = await farmer.updateCheckin(1, latest.checkinId, buildCheckinPatch({ original: latest, memo: '고친 메모', image: img(JPG, 'p.jpg', 'image/jpeg') }))
    assert.equal(edited.memo, '고친 메모')
    assert.ok(edited.imageUrl)
    assert.notEqual(edited.updatedAt, undefined)
    const cleared = await farmer.updateCheckin(1, latest.checkinId, buildCheckinPatch({ original: edited, memo: '', removeImage: true }))
    assert.equal(cleared.memo, null)
    assert.equal(cleared.imageUrl, null)
    assert.equal(buildCheckinPatch({ original: cleared, memo: '' }), null)
    await rejects(farmer.updateCheckin(1, 99999, buildCheckinPatch({ original: cleared, memo: 'x' })), 404, 'CHECKIN_NOT_FOUND')
  })
  it('CH-10·CH-11은 진행 중일 때만(409 CHALLENGE_NOT_ONGOING), 삭제하면 달성도가 줄고 N회차가 당겨진다', async () => {
    const { farmer } = setup()
    const rows = await farmer.listCheckins(1)
    const middle = withRounds(rows).find((r) => r.round === 2)
    await farmer.removeCheckin(1, middle.checkinId)
    assert.deepEqual(withRounds(await farmer.listCheckins(1)).map((r) => r.round), [2, 1])
    assert.equal((await farmer.get(1)).my.checkinCount, 2)
    const [ended] = await farmer.listCheckins(3)
    await rejects(farmer.updateCheckin(3, ended.checkinId, buildCheckinPatch({ original: ended, memo: 'x' })), 409, 'CHALLENGE_NOT_ONGOING')
    await rejects(farmer.removeCheckin(3, ended.checkinId), 409, 'CHALLENGE_NOT_ONGOING')
  })
  it('달성도: 달성 후 인증이 목표를 넘어도 my.checkinCount는 그대로 늘고 상태는 COMPLETED', async () => {
    const { farmer } = setup()
    const before = await farmer.get(9)
    assert.equal(before.my.status, 'COMPLETED')
    assert.ok(before.my.checkinCount > before.goalCount)
  })
})

describe('관리자 등록·삭제 (CH-1·CH-4)', () => {
  const form = (patch = {}) => buildChallengeForm({ title: '봄맞이 전정 10회', description: '전정한 날 인증해요.', startDate: '2026-12-20', endDate: '2026-12-31', goalCount: '10', image: null, ...patch })
  it('일반 회원은 403 AUTH_FORBIDDEN, 비로그인은 401', async () => {
    const { farmer, guest } = setup()
    await rejects(farmer.create(form()), 403, 'AUTH_FORBIDDEN')
    await rejects(guest.create(form()), 401)
    await rejects(farmer.remove(1), 403, 'AUTH_FORBIDDEN')
  })
  it('관리자 등록: 201 상세, 전체 목록에 나타나고 참여자는 0명', async () => {
    const { admin, guest } = setup()
    const created = await admin.create(form({ image: img(PNG) }))
    assert.equal(created.status, 'UPCOMING')
    assert.equal(created.participantCount, 0)
    assert.equal(created.canDelete, true)
    assert.equal(created.imageUrl, 'blob:cover/1')
    assert.equal((await guest.list({ size: 50 })).totalElements, 9)
  })
  it('입력 오류는 400 INVALID_INPUT + errors(필드), 서버 규칙은 FE 검사와 같다', async () => {
    const { admin } = setup()
    const fieldsOf = async (patch) => {
      try {
        await admin.create(form(patch))
        return []
      } catch (e) {
        assert.equal(e.code, 'INVALID_INPUT')
        return e.errors.map((x) => x.field)
      }
    }
    assert.deepEqual(await fieldsOf({ startDate: '2026-12-08' }), ['startDate'], '시작일은 오늘 이후(오늘 포함)')
    assert.deepEqual(await fieldsOf({ startDate: '2026-12-09', endDate: '2026-12-09', goalCount: '1' }), [])
    assert.deepEqual(await fieldsOf({ endDate: '2026-12-15' }), ['endDate'])
    assert.deepEqual(await fieldsOf({ endDate: '2027-12-21', startDate: '2026-12-20' }), ['endDate'], '기간 최대 366일')
    assert.deepEqual(await fieldsOf({ goalCount: '12' }), [], '12일 기간에 12회는 통과')
    assert.deepEqual(await fieldsOf({ goalCount: '13' }), ['goalCount'], '목표는 기간 일수(12일) 이하')
  })
  it('대표 이미지: WebP 허용, 형식 오류 400 INVALID_IMAGE, 20,000,001바이트 413 IMAGE_TOO_LARGE', async () => {
    const { admin } = setup()
    assert.ok((await admin.create(form({ image: img(WEBP, 'c.webp', 'image/webp') }))).imageUrl)
    await rejects(admin.create(form({ image: img(new Uint8Array([1, 2, 3, 4])) })), 400, 'INVALID_IMAGE')
    const big = new Uint8Array(20_000_001)
    big.set(PNG)
    await rejects(admin.create(form({ image: img(big) })), 413, 'IMAGE_TOO_LARGE')
  })
  it('삭제: 204 뒤 전체 목록·상세에서 사라지고, 참여자의 내 챌린지에는 deleted:true·ENDED로 남는다', async () => {
    const { admin, farmer, guest } = setup()
    await admin.remove(1)
    assert.ok(!(await guest.list({ size: 50 })).content.some((c) => c.challengeId === 1))
    await rejects(guest.get(1), 404, 'CHALLENGE_NOT_FOUND')
    const mine = (await farmer.listMine({ size: 50 })).content.find((c) => c.challengeId === 1)
    assert.equal(mine.deleted, true)
    assert.equal(mine.status, 'ENDED')
    assert.equal(mine.my.checkinCount, 3, '참여자의 기록은 남는다')
    await rejects(farmer.listCheckins(1), 404, 'CHALLENGE_NOT_FOUND')
    await rejects(admin.remove(1), 404, 'CHALLENGE_NOT_FOUND')
  })
})

describe('시나리오: 계약의 오류를 다음 요청에 걸기 (failNext)', () => {
  it('고를 수 있는 오류 목록은 계약의 코드들이다', () => {
    for (const code of ['ALREADY_CHECKED_IN', 'CHALLENGE_ENDED', 'CHALLENGE_NOT_ONGOING', 'CHALLENGE_NOT_FOUND', 'CHALLENGE_NOT_JOINED', 'CHECKIN_NOT_FOUND', 'INVALID_IMAGE', 'IMAGE_TOO_LARGE', 'IMAGE_STORAGE_UNAVAILABLE', 'TOO_MANY_REQUESTS', 'AUTH_FORBIDDEN']) assert.ok(FAIL_CODES.includes(code), code)
  })
  it('ALREADY_CHECKED_IN: 서버 상태가 이미 인증한 것이 되고, 다시 읽으면 checkedInToday가 true', async () => {
    const { farmer, server } = setup()
    server.failNext('ALREADY_CHECKED_IN')
    await rejects(farmer.checkIn(1, buildCheckinForm()), 409, 'ALREADY_CHECKED_IN')
    assert.equal((await farmer.get(1)).my.checkedInToday, true)
  })
  it('CHALLENGE_ENDED·CHALLENGE_NOT_ONGOING: 챌린지가 종료된 상태가 된다', async () => {
    const { farmer, server } = setup()
    server.failNext('CHALLENGE_ENDED')
    await rejects(farmer.quit(1), 409, 'CHALLENGE_ENDED')
    assert.equal((await farmer.get(1)).status, 'ENDED')
    const second = setup()
    second.server.failNext('CHALLENGE_NOT_ONGOING')
    await rejects(second.farmer.checkIn(1, buildCheckinForm()), 409, 'CHALLENGE_NOT_ONGOING')
  })
  it('CHALLENGE_NOT_FOUND·CHALLENGE_NOT_JOINED·CHECKIN_NOT_FOUND', async () => {
    const a = setup()
    a.server.failNext('CHALLENGE_NOT_FOUND')
    await rejects(a.farmer.checkIn(1, buildCheckinForm()), 404, 'CHALLENGE_NOT_FOUND')
    await rejects(a.farmer.get(1), 404, 'CHALLENGE_NOT_FOUND')
    const b = setup()
    b.server.failNext('CHALLENGE_NOT_JOINED')
    await rejects(b.farmer.checkIn(1, buildCheckinForm()), 404, 'CHALLENGE_NOT_JOINED')
    assert.equal((await b.farmer.get(1)).my.status, 'QUIT')
    const c = setup()
    const [row] = await c.farmer.listCheckins(1)
    c.server.failNext('CHECKIN_NOT_FOUND')
    await rejects(c.farmer.removeCheckin(1, row.checkinId), 404, 'CHECKIN_NOT_FOUND')
    assert.ok(!(await c.farmer.listCheckins(1)).some((r) => r.checkinId === row.checkinId))
  })
  it('바로 응답하는 오류(INVALID_IMAGE·IMAGE_TOO_LARGE·IMAGE_STORAGE_UNAVAILABLE·429·503)는 한 번만 걸리고 다음은 정상', async () => {
    const { farmer, server } = setup()
    for (const [code, status] of [['INVALID_IMAGE', 400], ['IMAGE_TOO_LARGE', 413], ['IMAGE_STORAGE_UNAVAILABLE', 503], ['TOO_MANY_REQUESTS', 429], ['AUTH_STATE_UNAVAILABLE', 503]]) {
      server.failNext(code)
      await rejects(farmer.checkIn(1, buildCheckinForm()), status, code)
    }
    assert.equal((await farmer.checkIn(1, buildCheckinForm())).date, '2026-12-09')
  })
  it('429에는 Retry-After가 있고, 상세·목록 읽기에도 걸 수 있다', async () => {
    const { farmer, server } = setup()
    server.failNext('TOO_MANY_REQUESTS')
    await assert.rejects(farmer.join(8), (e) => e.status === 429 && e.retryAfterSeconds === 5)
    server.failNext('CHALLENGE_NOT_FOUND', 'detail')
    await rejects(farmer.get(1), 404, 'CHALLENGE_NOT_FOUND')
    server.failNext('AUTH_STATE_UNAVAILABLE', 'list')
    await rejects(farmer.list(), 503)
    // 상세에 건 CHALLENGE_NOT_FOUND는 서버 상태를 삭제된 것으로 바꾸므로 전체 목록에서 하나 빠진다(7).
    assert.equal((await farmer.list()).totalElements, 7)
  })
  it('알 수 없는 코드는 거절하고, reset은 시드로 되돌린다', async () => {
    const { server, admin, guest } = setup()
    assert.throws(() => server.failNext('NOPE'), TypeError)
    await admin.remove(1)
    server.reset()
    assert.equal((await guest.get(1)).title, '겨울 하우스 점검 8회')
  })
})
