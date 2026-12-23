import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import {
  CHECKIN_PHOTO_TYPES,
  IMAGE_MAX_BYTES,
  LIMITS,
  assertChallenge,
  assertChallengeDetail,
  buildCheckinForm,
  buildCheckinPatch,
  buildChallengeForm,
  canCheckIn,
  canEditCheckins,
  canJoin,
  canQuit,
  canReadCheckins,
  checkImageFile,
  checkMemo,
  describeChallengeError,
  formatDayLabel,
  formatPeriodShort,
  detailState,
  formatPeriod,
  homeCards,
  mapServerFieldErrors,
  myBadge,
  parseListQuery,
  periodDays,
  progressOf,
  statusBadge,
  tabLabel,
  lfCodePointCount,
  todayKst,
  toListQuery,
  validateChallengeForm,
  withRounds,
} from '../src/features/challenges/challengeContract.js'

/**
 * SCRUM-114: 챌린지 화면 규칙(상태·달성도·N회차·탭 개수·홈 카드 선별·오류 안내·입력 검사)의 모델 테스트.
 * 화면과 같은 순수 함수를 쓰므로 여기서 어긋나면 화면도 어긋난다.
 */
const base = {
  challengeId: 1,
  type: 'CHECKIN',
  title: '겨울 하우스 점검 8회',
  imageUrl: null,
  startDate: '2026-12-01',
  endDate: '2026-12-28',
  goalCount: 8,
  status: 'ONGOING',
  participantCount: 3,
  deleted: false,
  my: null,
}
const my = (status, checkinCount = 3, checkedInToday = false) => ({ status, checkinCount, checkedInToday, joinedAt: '2026-12-01T09:00:00+09:00' })
const ch = (patch) => ({ ...base, ...patch })
const file = (size, type, name = 'a') => ({ size, type, name })

describe('달성도 = min(인증 수, 목표) / 목표', () => {
  it('3 / 8회는 37%, 목표를 채우면 100%, 넘으면 100%에서 멈추고 숫자도 목표까지만 보인다', () => {
    assert.deepEqual(progressOf(8, 3), { goal: 8, count: 3, shown: 3, percent: 37, remaining: 5, reached: false })
    assert.equal(progressOf(8, 8).percent, 100)
    const over = progressOf(8, 11)
    assert.equal(over.percent, 100)
    assert.equal(over.shown, 8)
    assert.equal(over.count, 11)
    assert.equal(over.remaining, 0)
    assert.equal(over.reached, true)
  })
  it('0회, 잘못된 입력에도 0~100 안에 있다', () => {
    assert.equal(progressOf(8, 0).percent, 0)
    assert.equal(progressOf(0, 5).goal, 1)
    assert.equal(progressOf(5, -2).shown, 0)
  })
})

describe('상세 화면 상태 (서버 값 my.status·status·checkedInToday)', () => {
  const state = (c, authenticated = true) => detailState(c, { authenticated })
  it('참여 전: 로그인 여부에 따라 join / guest, 종료됐으면 closed', () => {
    assert.equal(state(ch({})), 'join')
    assert.equal(state(ch({}), false), 'guest')
    assert.equal(state(ch({ status: 'UPCOMING' })), 'join', '시작 전에도 참여할 수 있다')
    assert.equal(state(ch({ status: 'ENDED' })), 'closed')
    assert.equal(state(ch({ status: 'ENDED' }), false), 'closed')
  })
  it('참여 중: 오늘 인증 전 / 인증 완료 / 시작 전', () => {
    assert.equal(state(ch({ my: my('JOINED') })), 'joined-open')
    assert.equal(state(ch({ my: my('JOINED', 4, true) })), 'joined-done')
    assert.equal(state(ch({ status: 'UPCOMING', my: my('JOINED', 0) })), 'upcoming')
  })
  it('달성·미달성·그만둠', () => {
    assert.equal(state(ch({ my: my('COMPLETED', 8) })), 'completed')
    assert.equal(state(ch({ status: 'ENDED', my: my('FAILED', 4) })), 'failed')
    assert.equal(state(ch({ my: my('QUIT', 2) })), 'quit')
  })
  it('가능한 동작: 인증은 진행 중인 참여 회원만, 수정·삭제도 같고, 그만둔 회원은 기록을 읽기만 한다', () => {
    const open = ch({ my: my('JOINED') })
    assert.ok(canCheckIn(open) && canEditCheckins(open) && canReadCheckins(open) && canQuit(open))
    assert.ok(!canCheckIn(ch({ status: 'UPCOMING', my: my('JOINED', 0) })), '시작 전에는 인증할 수 없다')
    assert.ok(canReadCheckins(ch({ status: 'UPCOMING', my: my('JOINED', 0) })))
    const ended = ch({ status: 'ENDED', my: my('FAILED', 4) })
    assert.ok(!canCheckIn(ended) && !canEditCheckins(ended) && canReadCheckins(ended) && !canQuit(ended))
    const quit = ch({ my: my('QUIT', 2) })
    assert.ok(!canCheckIn(quit) && !canEditCheckins(quit) && canReadCheckins(quit) && !canQuit(quit) && canJoin(quit), '종료 전이면 다시 참여할 수 있다')
    assert.ok(!canJoin(ch({ status: 'ENDED', my: my('QUIT', 2) })), '종료 뒤에는 다시 참여할 수 없다')
    assert.ok(canJoin(ch({})) && !canJoin(ch({ my: my('JOINED') })) && !canJoin(ch({ status: 'ENDED' })))
    assert.ok(canCheckIn(ch({ my: my('COMPLETED', 8) })), '달성해도 기간 안에는 인증을 이어갈 수 있다(BE는 막지 않는다)')
  })
  it('배지: 상태는 글자로, 예정은 시작일을 함께, 삭제된 것은 "삭제된 챌린지"', () => {
    assert.equal(statusBadge(ch({ status: 'UPCOMING', startDate: '2026-12-15' })).label, '예정 · 12월 15일 시작')
    assert.equal(statusBadge(ch({})).label, '진행 중')
    assert.equal(statusBadge(ch({ status: 'ENDED' })).label, '종료')
    assert.equal(myBadge(ch({})), null)
    assert.deepEqual([['JOINED', '참여 중'], ['COMPLETED', '달성'], ['FAILED', '미달성'], ['QUIT', '그만둠']].map(([s]) => myBadge(ch({ my: my(s) })).label), ['참여 중', '달성', '미달성', '그만둠'])
    assert.equal(myBadge(ch({ deleted: true, status: 'ENDED', my: my('FAILED') })).label, '삭제된 챌린지')
  })
})

describe('내 인증 기록의 "N회차" (저장 값이 아니라 날짜 오름차순으로 센다)', () => {
  const rows = [
    { checkinId: 30, date: '2026-12-07' },
    { checkinId: 20, date: '2026-12-04' },
    { checkinId: 10, date: '2026-12-01' },
  ]
  it('날짜 오름차순으로 1회차부터 붙이고 화면에는 날짜 내림차순으로 돌려준다', () => {
    assert.deepEqual(withRounds(rows).map((k) => [k.date, k.round]), [['2026-12-07', 3], ['2026-12-04', 2], ['2026-12-01', 1]])
  })
  it('입력 순서와 무관하다', () => {
    assert.deepEqual(withRounds([...rows].reverse()).map((k) => k.round), [3, 2, 1])
  })
  it('중간 인증을 지우면 번호가 당겨진다', () => {
    const after = withRounds(rows.filter((k) => k.checkinId !== 20))
    assert.deepEqual(after.map((k) => [k.date, k.round]), [['2026-12-07', 2], ['2026-12-01', 1]])
  })
  it('비어 있으면 빈 배열', () => assert.deepEqual(withRounds([]), []))
})

describe('탭 개수·주소', () => {
  it('"전체 챌린지 (6)", "내 챌린지 (2)"; 개수를 모르면 이름만', () => {
    // v5.1(SCRUM-133): 탭 이름이 "전체" → "전체 챌린지" (상태 필터의 "전체"와 구분)
    assert.equal(tabLabel('all', 6), '전체 챌린지 (6)')
    assert.equal(tabLabel('mine', 2), '내 챌린지 (2)')
    assert.equal(tabLabel('mine', 0), '내 챌린지 (0)')
    assert.equal(tabLabel('mine', null), '내 챌린지')
    assert.equal(tabLabel('all', undefined), '전체 챌린지')
  })
  it('좁은 칸의 기간은 올해면 연도를 빼고, 해가 다르면 그대로 보인다. 인증 기록 날짜에는 요일이 붙는다', () => {
    assert.equal(formatPeriodShort('2026-12-01', '2026-12-28', '2026-12-10'), '12.01 ~ 12.28')
    assert.equal(formatPeriodShort('2026-12-01', '2026-12-28', '2027-01-02'), '2026.12.01 ~ 12.28')
    assert.equal(formatPeriodShort('2026-12-20', '2027-01-05', '2026-12-10'), formatPeriod('2026-12-20', '2027-01-05'))
    assert.equal(formatDayLabel('2026-12-13', '2026-12-15'), '12.13 (일)')
    assert.equal(formatDayLabel('2025-12-13', '2026-12-15'), '2025.12.13 (토)')
    assert.equal(formatDayLabel('', '2026-12-15'), '')
  })
  it('query 해석: 탭·상태·쪽. 잘못된 값은 기본값', () => {
    assert.deepEqual(parseListQuery({}), { tab: 'all', status: '', page: 1 })
    assert.deepEqual(parseListQuery({ tab: 'mine', status: 'ONGOING', page: '3' }), { tab: 'mine', status: '', page: 3 }, '내 챌린지에는 상태 필터가 없다')
    assert.deepEqual(parseListQuery({ status: 'ONGOING', page: '2' }), { tab: 'all', status: 'ONGOING', page: 2 })
    assert.deepEqual(parseListQuery({ status: 'bogus', page: '0' }), { tab: 'all', status: '', page: 1 })
    assert.deepEqual(parseListQuery({ page: '2abc' }), { tab: 'all', status: '', page: 1 })
    assert.deepEqual(toListQuery({ tab: 'all', status: '', page: 1 }), {})
    assert.deepEqual(toListQuery({ tab: 'mine', page: 2 }), { tab: 'mine', page: '2' })
    assert.deepEqual(toListQuery({ tab: 'all', status: 'ENDED', page: 1 }), { status: 'ENDED' })
  })
})

describe('홈 카드 선별: 진행 중 + 참여 중 + 삭제되지 않음, 최대 2개', () => {
  const list = [
    ch({ challengeId: 1, my: my('JOINED', 3, false) }),
    ch({ challengeId: 2, status: 'UPCOMING', my: my('JOINED', 0) }),
    ch({ challengeId: 3, my: my('COMPLETED', 8) }),
    ch({ challengeId: 4, my: my('QUIT', 2) }),
    ch({ challengeId: 5, status: 'ENDED', my: my('FAILED', 4) }),
    ch({ challengeId: 6, deleted: true, status: 'ENDED', my: my('FAILED', 1) }),
    ch({ challengeId: 7, my: my('JOINED', 2, true) }),
    ch({ challengeId: 8, my: my('JOINED', 1, false) }),
    ch({ challengeId: 9, my: null }),
  ]
  it('조건에 맞는 것만, 입력 순서대로 최대 2개', () => {
    assert.deepEqual(homeCards(list).map((c) => c.challenge.challengeId), [1, 7])
    assert.deepEqual(homeCards(list, 3).map((c) => c.challenge.challengeId), [1, 7, 8])
  })
  it('오늘 인증 전이면 인증하러 가기(needsCheckin)이고, 달성도를 함께 담는다', () => {
    const [first, second] = homeCards(list)
    assert.equal(first.needsCheckin, true)
    assert.equal(second.needsCheckin, false)
    assert.equal(first.progress.percent, 37)
  })
  it('해당하는 것이 없으면 빈 배열(카드를 그리지 않는다)', () => {
    assert.deepEqual(homeCards([]), [])
    assert.deepEqual(homeCards(list.filter((c) => [2, 3, 4, 5, 6, 9].includes(c.challengeId))), [])
  })
})

describe('오류 안내 (계약의 코드마다 한국어, 서버 원문은 쓰지 않는다)', () => {
  const http = (status, code, extra = {}) => new ApiError({ kind: 'http', status, code, detail: 'mock-internal: secret detail', ...extra })
  const cases = [
    [409, 'ALREADY_CHECKED_IN', { refresh: true }, /오늘은 이미 인증/],
    [409, 'CHALLENGE_ENDED', { refresh: true }, /종료된 챌린지/],
    [409, 'CHALLENGE_NOT_ONGOING', { refresh: true }, /진행 중일 때만/],
    [404, 'CHALLENGE_NOT_FOUND', { list: true }, /삭제/],
    [404, 'CHALLENGE_NOT_JOINED', { refresh: true }, /참여/],
    [404, 'CHECKIN_NOT_FOUND', { refresh: true }, /인증 기록/],
    [400, 'INVALID_IMAGE', {}, /JPEG, PNG/],
    [413, 'IMAGE_TOO_LARGE', {}, /20MB/],
    [503, 'IMAGE_STORAGE_UNAVAILABLE', { retry: true }, /저장소/],
    [403, 'AUTH_FORBIDDEN', {}, /관리자/],
    [400, 'INVALID_INPUT', {}, /표시된 칸/],
  ]
  for (const [status, code, flags, pattern] of cases) {
    it(`${status} ${code}`, () => {
      const info = describeChallengeError(http(status, code))
      assert.match(`${info.title} ${info.message}`, pattern)
      assert.equal(info.refresh, flags.refresh === true, 'refresh(서버 값으로 다시 맞춤)')
      assert.equal(info.list, flags.list === true, 'list(목록으로 가는 안내)')
      assert.equal(info.retry, flags.retry === true, 'retry')
      assert.doesNotMatch(`${info.title}${info.message}`, /mock-internal|secret/, '서버 원문 미노출')
      assert.match(info.message, /(요|어요|세요|예요|해요)[.!]?$/, '해요체')
      assert.doesNotMatch(`${info.title}${info.message}`, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, '이모지 없음')
    })
  }
  it('코드 없는 413·429·503과 연결 실패도 안내가 있고 다시 시도할 수 있다', () => {
    assert.match(describeChallengeError(http(413, null)).message, /20MB/)
    const busy = describeChallengeError(http(429, null))
    assert.match(busy.message, /몰려/)
    assert.equal(busy.retry, true)
    assert.equal(describeChallengeError(http(503, 'AUTH_STATE_UNAVAILABLE')).retry, true)
    const net = describeChallengeError(new ApiError({ kind: 'network' }))
    assert.equal(net.retry, true)
    assert.match(net.title, /연결/)
  })
  it('401은 새 안내를 만들지 않고 auth로 표시한다(세션 처리는 기존 방식)', () => {
    const info = describeChallengeError(http(401, 'AUTH_UNAUTHORIZED'))
    assert.equal(info.auth, true)
    assert.equal(info.refresh, false)
  })
  it('서버 필드 오류(errors)를 화면 필드로 옮기고 모르는 필드는 따로 모은다', () => {
    const error = http(400, 'INVALID_INPUT', { errors: [{ field: 'endDate', message: 'x' }, { field: 'goalCount', message: 'y' }, { field: 'type', message: 'z' }] })
    const { fields, other } = mapServerFieldErrors(error)
    assert.deepEqual(Object.keys(fields).sort(), ['endDate', 'goalCount'])
    assert.deepEqual(other, ['type'])
    assert.doesNotMatch(Object.values(fields).join(''), /^[xy]$/)
  })
})

describe('등록 입력 검사 (날짜·목표·글자 수·이미지)', () => {
  const today = '2026-12-09'
  const ok = { title: '봄맞이 전정 10회', description: '설명', startDate: '2026-12-20', endDate: '2026-12-31', goalCount: '10', image: null }
  const errorsOf = (patch) => validateChallengeForm({ ...ok, ...patch }, today)
  it('올바른 입력은 오류가 없다 (시작일은 오늘 포함)', () => {
    assert.deepEqual(errorsOf({}), {})
    assert.deepEqual(errorsOf({ startDate: today, endDate: today, goalCount: '1' }), {})
  })
  it('시작일이 오늘보다 앞이면 오류', () => assert.match(errorsOf({ startDate: '2026-12-08' }).startDate, /오늘/))
  it('종료일이 시작일보다 빠르면 종료일 오류(날짜를 보여 준다)', () => {
    const e = errorsOf({ startDate: '2026-12-20', endDate: '2026-12-15' })
    assert.match(e.endDate, /시작일\(2026-12-20\)보다 빨라요/)
  })
  it('기간은 366일까지: 366일은 통과, 367일은 오류', () => {
    assert.equal(periodDays('2026-12-20', '2027-12-20'), 366)
    assert.equal(errorsOf({ startDate: '2026-12-20', endDate: '2027-12-20', goalCount: '10' }).endDate, undefined)
    assert.match(errorsOf({ startDate: '2026-12-20', endDate: '2027-12-21', goalCount: '10' }).endDate, /366일/)
  })
  it('목표는 1 이상 정수이고 기간 일수 이하', () => {
    assert.match(errorsOf({ goalCount: '' }).goalCount, /적어/)
    assert.match(errorsOf({ goalCount: '0' }).goalCount, /1 이상/)
    assert.match(errorsOf({ goalCount: '-3' }).goalCount, /1 이상/)
    assert.match(errorsOf({ goalCount: '2.5' }).goalCount, /1 이상/)
    assert.match(errorsOf({ goalCount: '10회' }).goalCount, /1 이상/)
    assert.equal(errorsOf({ startDate: '2026-12-20', endDate: '2026-12-29', goalCount: '10' }).goalCount, undefined, '10일 기간에 10회는 통과')
    assert.match(errorsOf({ startDate: '2026-12-20', endDate: '2026-12-28', goalCount: '10' }).goalCount, /기간\(9일\)보다 목표 횟수가 많을 수 없어요/)
  })
  it('날짜 형식: 비었거나 달력에 없는 날짜는 오류', () => {
    assert.match(errorsOf({ startDate: '' }).startDate, /골라/)
    assert.match(errorsOf({ endDate: '2026-02-30' }).endDate, /날짜/)
    assert.match(errorsOf({ startDate: '2026-1-5' }).startDate, /날짜/)
  })
  it('제목 50자·설명 1000자·공백만 입력은 오류 (코드 포인트 기준)', () => {
    assert.equal(errorsOf({ title: '가'.repeat(LIMITS.title) }).title, undefined)
    assert.match(errorsOf({ title: '가'.repeat(LIMITS.title + 1) }).title, /50자/)
    assert.match(errorsOf({ title: '   ' }).title, /적어/)
    assert.match(errorsOf({ description: '나'.repeat(1001) }).description, /1000자/)
    assert.equal(errorsOf({ description: '나'.repeat(1000) }).description, undefined)
    assert.equal(lfCodePointCount('가\r\n나'), 3, 'CRLF는 한 글자')
    assert.equal(lfCodePointCount('😀'.repeat(50)), 50, '이모지 한 개는 한 글자')
  })
  it('메모는 200자까지', () => {
    assert.equal(checkMemo('가'.repeat(200)), null)
    assert.match(checkMemo('가'.repeat(201)), /200자/)
    assert.equal(checkMemo(''), null)
  })
  it('대표 이미지 검사가 등록 검사에 포함된다', () => {
    assert.match(errorsOf({ image: file(10, 'image/gif') }).image, /형식/)
    assert.equal(errorsOf({ image: file(10, 'image/webp') }).image, undefined)
  })
  it('todayKst는 한국 시간 기준 날짜', () => {
    assert.equal(todayKst(new Date('2026-12-09T14:59:59Z')), '2026-12-09')
    assert.equal(todayKst(new Date('2026-12-09T15:00:00Z')), '2026-12-10')
  })
  it('기간 표기', () => {
    assert.equal(formatPeriod('2026-12-01', '2026-12-28'), '2026.12.01 ~ 12.28')
    assert.equal(formatPeriod('2026-12-20', '2027-01-10'), '2026.12.20 ~ 2027.01.10')
  })
})

describe('이미지 사전 검사 (대표 JPEG·PNG·WebP, 인증 사진 JPEG·PNG, 20,000,000바이트)', () => {
  it('대표 이미지는 WebP까지, 인증 사진은 WebP를 미리 막는다', () => {
    assert.equal(checkImageFile(file(1000, 'image/webp'), 'cover'), null)
    assert.match(checkImageFile(file(1000, 'image/webp'), 'photo'), /JPEG, PNG/)
    for (const type of CHECKIN_PHOTO_TYPES) assert.equal(checkImageFile(file(1000, type), 'photo'), null)
    assert.match(checkImageFile(file(1000, 'image/gif'), 'cover'), /형식/)
    assert.match(checkImageFile(file(1000, 'application/pdf'), 'photo'), /형식/)
  })
  it('크기: 20,000,000바이트는 통과, 1바이트 넘으면 안내, 빈 파일은 거절', () => {
    assert.equal(IMAGE_MAX_BYTES, 20_000_000)
    assert.equal(checkImageFile(file(20_000_000, 'image/png'), 'photo'), null)
    assert.match(checkImageFile(file(20_000_001, 'image/png'), 'photo'), /20MB/)
    assert.match(checkImageFile(file(0, 'image/png'), 'photo'), /빈 파일/)
  })
  it('안내 문구에 10MB 같은 다른 한도가 없다', () => {
    for (const kind of ['cover', 'photo']) assert.doesNotMatch(checkImageFile(file(30_000_000, 'image/png'), kind), /10MB/)
  })
  it('선언 형식이 비어 있으면 서버(파일 내용 판정)에 맡긴다', () => {
    assert.equal(checkImageFile(file(1000, ''), 'photo'), null)
  })
})

describe('요청 본문(multipart)', () => {
  it('CH-1: 필드와 선택 이미지, 목표는 문자열', () => {
    const image = new File([new Uint8Array([1])], 'c.png', { type: 'image/png' })
    const body = buildChallengeForm({ title: 't', description: 'd', startDate: '2026-12-20', endDate: '2026-12-31', goalCount: ' 10 ', image })
    assert.equal(body.get('goalCount'), '10')
    assert.equal(body.get('title'), 't')
    assert.ok(body.get('image') instanceof File)
    assert.equal(buildChallengeForm({ title: 't', description: 'd', startDate: 'a', endDate: 'b', goalCount: '1', image: null }).has('image'), false)
  })
  it('CH-9: 한 번 눌러 인증하면 본문이 비어 있다', () => {
    const empty = buildCheckinForm()
    assert.deepEqual([...empty.keys()], [])
    assert.equal(buildCheckinForm({ memo: '  ' }).has('memo'), false)
    assert.equal(buildCheckinForm({ memo: '점검함' }).get('memo'), '점검함')
  })
  it('CH-10: 바뀐 것만 보낸다. 메모 비우기는 빈 값을 보내고, 사진 빼기는 removeImage=true', () => {
    const original = { memo: '첫 메모', imageUrl: '/x' }
    assert.equal(buildCheckinPatch({ original, memo: '첫 메모' }), null, '변경 없음')
    assert.equal(buildCheckinPatch({ original, memo: '' }).get('memo'), '')
    assert.deepEqual([...buildCheckinPatch({ original, memo: '첫 메모', removeImage: true }).keys()], ['removeImage'])
    const image = new File([new Uint8Array([1])], 'p.png', { type: 'image/png' })
    const both = buildCheckinPatch({ original, memo: '새', image })
    assert.equal(both.get('memo'), '새')
    assert.ok(both.get('image') instanceof File)
    assert.equal(buildCheckinPatch({ original: { memo: null, imageUrl: null }, memo: '', removeImage: true }), null, '사진이 없으면 뺄 것도 없다')
  })
})

describe('응답 검사', () => {
  it('목록 항목·상세의 형식을 검사하고 my 없으면 null로 채운다', () => {
    assert.equal(assertChallenge({ ...base }).my, null)
    assert.throws(() => assertChallenge({ ...base, status: 'WAT' }), (e) => e.kind === 'parse')
    assert.throws(() => assertChallenge({ ...base, my: { status: 'JOINED' } }), (e) => e.kind === 'parse')
    assert.throws(() => assertChallengeDetail({ ...base }), (e) => e.kind === 'parse', '상세는 description·canDelete가 있어야 한다')
    assert.equal(assertChallengeDetail({ ...base, description: 'd', canDelete: false, createdAt: 'x' }).title, base.title)
  })
})
