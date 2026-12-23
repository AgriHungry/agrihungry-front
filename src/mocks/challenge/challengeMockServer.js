/**
 * 개발·테스트 전용 챌린지 mock (SCRUM-114). fetch와 같은 시그니처로 CH-1~CH-11과 인증 사진 읽기를 흉내 낸다.
 * 운영 번들에는 포함되지 않는다 (check:build의 AGRIHUNGRY_DEV_MOCK 표식). 실제 BE·R2 저장소와 연결한 것이 아니다.
 *
 * BE 근거: Notion 35 API 명세 6-2, BE docs/db/challenge.md (SCRUM-112).
 *   GET    /challenges                                 CH-2  (누구나, 시작일 내림차순, 삭제된 챌린지는 빠진다)
 *   POST   /challenges                                 CH-1  (ADMIN, multipart) 201
 *   GET    /challenges/{id}                            CH-3  (없거나 삭제됨 404 CHALLENGE_NOT_FOUND)
 *   DELETE /challenges/{id}                            CH-4  (ADMIN) 204
 *   PUT    /challenges/{id}/participation              CH-5  200 상세 (종료 뒤 409 CHALLENGE_ENDED)
 *   DELETE /challenges/{id}/participation              CH-6  204 (409 CHALLENGE_ENDED, 404 CHALLENGE_NOT_JOINED)
 *   GET    /members/me/challenges                      CH-7  (삭제된 챌린지는 deleted:true, status:ENDED로 남는다)
 *   GET    /challenges/{id}/checkins                   CH-8  { content } 날짜 내림차순, 본인 것만
 *   POST   /challenges/{id}/checkins                   CH-9  (multipart memo·image) 201
 *   PATCH  /challenges/{id}/checkins/{checkinId}       CH-10 (multipart memo·removeImage·image) 200
 *   DELETE /challenges/{id}/checkins/{checkinId}       CH-11 204
 *   GET    /challenges/{id}/checkins/{checkinId}/image 본인 사진 (Bearer)
 * 판정 순서(BE): 챌린지 존재 → 종료(참여·그만두기 409) → 참여 여부(404) → 진행 중 여부(인증 작성·수정·삭제 409).
 *
 * 인증: options.authenticate(authorization, signal) → { me } | { problem }. me.role이 ADMIN이면 관리자.
 * 날짜는 오늘(KST)을 기준으로 시드를 만든다(예정·진행 중·종료가 항상 보인다). 저장은 탭 메모리뿐이다.
 */
import { MOCK_IMAGE_MAX_BYTES, sniffImage } from '../post/postMockServer.js'
import { LIMITS, addDays, isValidDate, periodDays, lfCodePointCount, todayKst } from '../../features/challenges/challengeContract.js'

export const MOCK_CHALLENGE_MARKER = 'AGRIHUNGRY_DEV_MOCK_CHALLENGE'
/** 개발 인증 mock(mock-server/authMock.js)의 계정 회원 ID. 시드 참여가 이 회원들에게 붙어 있다. */
export const MOCK_MEMBER_IDS = Object.freeze({ farmer: 100, farmer2: 102, admin: 901 })

const PROBLEMS = {
  INVALID_INPUT: [400, '요청 값이 올바르지 않습니다.'],
  INVALID_IMAGE: [400, '올바른 이미지 파일이 아닙니다.'],
  AUTH_UNAUTHORIZED: [401, '인증이 필요합니다.'],
  AUTH_TOKEN_EXPIRED: [401, '인증이 만료되었습니다.'],
  AUTH_FORBIDDEN: [403, '허용되지 않은 요청입니다.'],
  RESOURCE_NOT_FOUND: [404, '요청한 리소스를 찾을 수 없습니다.'],
  CHALLENGE_NOT_FOUND: [404, 'mock-internal: challenge not found or deleted'],
  CHALLENGE_NOT_JOINED: [404, 'mock-internal: not participating'],
  CHECKIN_NOT_FOUND: [404, 'mock-internal: checkin not found'],
  CHALLENGE_ENDED: [409, 'mock-internal: challenge ended'],
  CHALLENGE_NOT_ONGOING: [409, 'mock-internal: challenge not ongoing'],
  ALREADY_CHECKED_IN: [409, 'mock-internal: already checked in today'],
  IMAGE_TOO_LARGE: [413, '이미지 파일이 너무 큽니다.'],
  TOO_MANY_REQUESTS: [429, 'mock-internal: photo processing busy'],
  IMAGE_STORAGE_UNAVAILABLE: [503, 'mock-internal: image storage unavailable'],
  AUTH_STATE_UNAVAILABLE: [503, 'mock-internal: auth state unavailable'],
}

/**
 * 시나리오 화면이 고르는 "다음 요청의 오류".
 * PREPARED 코드는 서버 상태를 먼저 그 오류가 나는 값으로 바꾼 뒤 규칙대로 처리해 진짜 오류를 낸다(화면이 다시 읽으면 서버 값이 맞다).
 * 나머지는 그 코드로 바로 응답한다.
 */
export const FAIL_CODES = Object.freeze([
  'ALREADY_CHECKED_IN',
  'CHALLENGE_ENDED',
  'CHALLENGE_NOT_ONGOING',
  'CHALLENGE_NOT_FOUND',
  'CHALLENGE_NOT_JOINED',
  'CHECKIN_NOT_FOUND',
  'INVALID_IMAGE',
  'IMAGE_TOO_LARGE',
  'IMAGE_STORAGE_UNAVAILABLE',
  'TOO_MANY_REQUESTS',
  'AUTH_STATE_UNAVAILABLE',
  'AUTH_FORBIDDEN',
])
const PREPARED = new Set(['ALREADY_CHECKED_IN', 'CHALLENGE_ENDED', 'CHALLENGE_NOT_ONGOING', 'CHALLENGE_NOT_FOUND', 'CHALLENGE_NOT_JOINED', 'CHECKIN_NOT_FOUND'])

function problem(code, instance, errors) {
  const [status, detail] = PROBLEMS[code]
  const body = { type: 'about:blank', title: code, status, detail, instance, code }
  if (errors) body.errors = errors
  const headers = { 'Content-Type': 'application/problem+json' }
  if (status === 429) headers['Retry-After'] = '5'
  return new Response(JSON.stringify(body), { status, headers })
}
const PRIVATE = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' }
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...PRIVATE } })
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

// ---------------------------------------------------------------- 그림 (시드 이미지)

const COVER_SVG = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 160"><rect width="320" height="160" fill="#e6f1eb"/><rect x="30" y="112" width="260" height="30" fill="#cfe0d6"/><path d="M60 112V84a100 56 0 0 1 200 0v28z" fill="#fbf6ee" stroke="#23533d" stroke-width="3"/><path d="M110 112V60M160 112V48M210 112V60" stroke="#8fb3a0" stroke-width="2"/><rect x="146" y="88" width="28" height="24" rx="4" fill="#cfe0d6" stroke="#23533d" stroke-width="3"/></svg>',
)}`
// 1x1 PNG (캔버스가 없는 환경의 대체 그림)
const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const tinyPng = () => new Blob([Uint8Array.from(atob(TINY_PNG), (c) => c.charCodeAt(0))], { type: 'image/png' })

/** 시드 인증 사진: 브라우저에서는 캔버스로 작은 그림을 그리고, 그 밖에서는 1x1 PNG. */
async function placeholderPhoto(seed) {
  if (typeof document === 'undefined') return tinyPng()
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 240
    const ctx = canvas.getContext('2d')
    const hue = 120 + (seed % 5) * 14
    ctx.fillStyle = `hsl(${hue} 30% 88%)`
    ctx.fillRect(0, 0, 320, 240)
    ctx.fillStyle = `hsl(${hue} 28% 74%)`
    ctx.fillRect(0, 170, 320, 70)
    ctx.strokeStyle = '#23533d'
    ctx.lineWidth = 4
    ctx.fillStyle = '#fbf6ee'
    ctx.beginPath()
    ctx.moveTo(60, 170)
    ctx.lineTo(60, 120)
    ctx.quadraticCurveTo(160, 20, 260, 120)
    ctx.lineTo(260, 170)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    return blob ?? tinyPng()
  } catch {
    return tinyPng()
  }
}

// ---------------------------------------------------------------- 서버

/**
 * @param {{ basePath?: string, log?: any[], delayMs?: number, authenticate?: Function, now?: () => Date,
 *   createObjectURL?: (b: Blob) => string }} [options]
 */
export function createChallengeMockServer(options = {}) {
  const basePath = new URL(options.basePath ?? '/api/v1', 'http://mock.invalid').pathname.replace(/\/+$/, '')
  const log = options.log ?? []
  const delayMs = options.delayMs ?? 0
  const authenticate = options.authenticate ?? (async () => ({ problem: 'AUTH_UNAUTHORIZED' }))
  const now = options.now ?? (() => new Date())
  const createObjectURL = options.createObjectURL ?? ((blob) => URL.createObjectURL(blob))
  const today = () => todayKst(now())
  const stamp = () => `${new Date(now().getTime() + 9 * 3_600_000).toISOString().slice(0, 19)}+09:00`

  let state
  let pending = null // { code, scope }

  function reset() {
    const t = today()
    state = { nextChallengeId: 1, nextCheckinId: 1, challenges: [], participations: new Map(), checkins: [] }
    const add = (c) => {
      const row = { id: state.nextChallengeId++, deleted: false, createdAt: `${addDays(t, -20)}T09:00:00+09:00`, imageUrl: COVER_SVG, baseParticipants: 10, ...c }
      state.challenges.push(row)
      return row
    }
    const join = (c, memberId, { quit = false, dates = [], memos = [], photos = [] } = {}) => {
      state.participations.set(`${c.id}:${memberId}`, { joinedAt: `${c.startDate}T08:00:00+09:00`, quit })
      dates.forEach((date, i) => {
        state.checkins.push({
          checkinId: state.nextCheckinId++,
          challengeId: c.id,
          memberId,
          date,
          memo: memos[i] ?? null,
          image: photos[i] ? { seed: i + c.id } : null,
          createdAt: `${date}T18:00:00+09:00`,
          updatedAt: `${date}T18:00:00+09:00`,
        })
      })
    }
    const F = MOCK_MEMBER_IDS.farmer
    // 1 진행 중 · 참여 중(오늘 인증 전, 3회/8회, 사진 2장)
    const c1 = add({ title: '겨울 하우스 점검 8회', description: '하우스 비닐과 환기창, 보온 커튼을 점검한 날 하루 한 번 인증해요. 메모와 사진은 선택이고 본인에게만 보여요.', startDate: addDays(t, -8), endDate: addDays(t, 19), goalCount: 8, baseParticipants: 47 })
    join(c1, F, { dates: [addDays(t, -7), addDays(t, -4), addDays(t, -1)], memos: ['첫날 비닐 고정끈 점검', '보온 커튼 여밈 상태 확인', '북쪽 환기창 개폐기 줄 점검'], photos: [true, false, true] })
    // 2 예정 · 참여 전 · 대표 이미지 없음
    add({ title: '아침 물주기 14일', description: '아침에 작물에 물을 준 날 인증해요. 시작일 전에도 미리 참여할 수 있어요.', startDate: addDays(t, 6), endDate: addDays(t, 19), goalCount: 14, baseParticipants: 18, imageUrl: null })
    // 3 종료 · 달성
    const c3 = add({ title: '4주 동안 주 2회 밭 사진 올리기', description: '밭 사진을 주 2회 올리는 챌린지였어요.', startDate: addDays(t, -50), endDate: addDays(t, -23), goalCount: 4, baseParticipants: 63 })
    join(c3, F, { dates: [addDays(t, -48), addDays(t, -41), addDays(t, -34), addDays(t, -25)], memos: ['첫 사진', null, '두 번째 주', '마지막 주'] })
    // 4 종료 · 미달성
    const c4 = add({ title: '가을 배수로 점검 6회', description: '배수로 막힘을 점검한 날 인증해요.', startDate: addDays(t, -40), endDate: addDays(t, -12), goalCount: 6, baseParticipants: 22 })
    join(c4, F, { dates: [addDays(t, -38), addDays(t, -30), addDays(t, -22), addDays(t, -15)] })
    // 5 진행 중 · 그만둠
    const c5 = add({ title: '아침 온도 기록 10회', description: '아침마다 하우스 온도를 기록해요.', startDate: addDays(t, -10), endDate: addDays(t, 10), goalCount: 10, baseParticipants: 30 })
    join(c5, F, { quit: true, dates: [addDays(t, -9), addDays(t, -6)], memos: ['영상 3도', null] })
    // 6 삭제됨 · 참여했었음 (전체 목록에서 빠지고 내 챌린지에만 남는다)
    const c6 = add({ title: '농기계 점검 5회', description: '삭제된 챌린지입니다.', startDate: addDays(t, -30), endDate: addDays(t, 30), goalCount: 5, baseParticipants: 9, deleted: true, imageUrl: null })
    join(c6, F, { dates: [addDays(t, -20), addDays(t, -10)] })
    // 7 진행 중 · 참여 중(오늘 인증 완료, 2회/3회)
    const c7 = add({ title: '퇴비 뒤집기 3회', description: '퇴비를 뒤집은 날 하루 한 번 인증해요.', startDate: addDays(t, -3), endDate: addDays(t, 11), goalCount: 3, baseParticipants: 12, imageUrl: null })
    join(c7, F, { dates: [addDays(t, -2), t], memos: [null, '오전에 뒤집음'] })
    // 8 진행 중 · 참여 전
    add({ title: '봄 파종 준비 점검 12회', description: '파종 전 토양 상태와 장비를 점검해요.', startDate: addDays(t, -1), endDate: addDays(t, 29), goalCount: 12, baseParticipants: 5 })
    // 9 진행 중 · 달성(3회/2회, 목표를 넘음)
    const c9 = add({ title: '비닐하우스 환기 2회', description: '환기를 한 날 인증해요. 목표를 채워도 기간 안에는 계속 인증할 수 있어요.', startDate: addDays(t, -5), endDate: addDays(t, 5), goalCount: 2, baseParticipants: 25 })
    join(c9, F, { dates: [addDays(t, -4), addDays(t, -2), addDays(t, -1)], memos: [null, '문 열어 둠', null] })
  }
  reset()

  // ------------------------------------------------------------ 계산 (저장하지 않는 값)

  const statusOf = (c) => (c.deleted ? 'ENDED' : today() < c.startDate ? 'UPCOMING' : today() <= c.endDate ? 'ONGOING' : 'ENDED')
  const participantCount = (c) => c.baseParticipants + [...state.participations].filter(([key, p]) => key.startsWith(`${c.id}:`) && !p.quit).length
  const myCheckins = (cid, mid) => state.checkins.filter((k) => k.challengeId === cid && k.memberId === mid)

  function myOf(c, memberId) {
    if (memberId === null) return null
    const p = state.participations.get(`${c.id}:${memberId}`)
    if (!p) return null
    const rows = myCheckins(c.id, memberId)
    const status = p.quit ? 'QUIT' : rows.length >= c.goalCount ? 'COMPLETED' : statusOf(c) === 'ENDED' ? 'FAILED' : 'JOINED'
    return { status, checkinCount: rows.length, checkedInToday: rows.some((k) => k.date === today()), joinedAt: p.joinedAt }
  }
  const summaryOf = (c, member) => ({
    challengeId: c.id,
    type: 'CHECKIN',
    title: c.title,
    imageUrl: c.deleted ? null : c.imageUrl,
    startDate: c.startDate,
    endDate: c.endDate,
    goalCount: c.goalCount,
    status: statusOf(c),
    participantCount: participantCount(c),
    deleted: c.deleted,
    my: myOf(c, member?.memberId ?? null),
  })
  const detailOf = (c, member) => ({ ...summaryOf(c, member), description: c.description, canDelete: member?.role === 'ADMIN', createdAt: c.createdAt })
  const checkinOf = (k, challengeId) => ({
    checkinId: k.checkinId,
    date: k.date,
    memo: k.memo,
    imageUrl: k.image ? `${basePath}/challenges/${challengeId}/checkins/${k.checkinId}/image` : null,
    createdAt: k.createdAt,
    updatedAt: k.updatedAt,
  })

  // ------------------------------------------------------------ 오류 주입

  /** 다음 요청에 걸 오류. scope: 'write'(참여·그만두기·인증·수정·삭제) | 'detail'(CH-3) | 'list'(CH-2·CH-7). */
  function failNext(code, scope = 'write') {
    if (!FAIL_CODES.includes(code)) throw new TypeError(`알 수 없는 오류 코드: ${code}`)
    pending = { code, scope }
  }
  const clearFail = () => {
    pending = null
  }

  function prepare(code, c, { member, checkinId }) {
    if (code === 'ALREADY_CHECKED_IN') {
      const joined = member && state.participations.has(`${c.id}:${member.memberId}`)
      if (joined && !myCheckins(c.id, member.memberId).some((k) => k.date === today())) {
        state.checkins.push({ checkinId: state.nextCheckinId++, challengeId: c.id, memberId: member.memberId, date: today(), memo: null, image: null, createdAt: stamp(), updatedAt: stamp() })
      }
    } else if (code === 'CHALLENGE_ENDED' || code === 'CHALLENGE_NOT_ONGOING') {
      c.endDate = addDays(today(), -1)
      if (c.startDate > c.endDate) c.startDate = c.endDate
    } else if (code === 'CHALLENGE_NOT_FOUND') {
      c.deleted = true
    } else if (code === 'CHALLENGE_NOT_JOINED') {
      const p = member && state.participations.get(`${c.id}:${member.memberId}`)
      if (p) p.quit = true
    } else if (code === 'CHECKIN_NOT_FOUND' && checkinId) {
      state.checkins = state.checkins.filter((k) => k.checkinId !== checkinId)
    }
  }

  // ------------------------------------------------------------ 입력

  const isForm = (body) => typeof FormData !== 'undefined' && body instanceof FormData
  const text = (body, name) => (isForm(body) && typeof body.get(name) === 'string' ? body.get(name) : null)

  /** multipart image 검사. 필드가 없으면 { image: null }. allowed: 허용 형식 */
  async function readImage(body, allowed, instance) {
    const file = isForm(body) ? body.get('image') : null
    if (!(file instanceof Blob)) return { image: null }
    if (file.size === 0) return { problem: problem('INVALID_IMAGE', instance) }
    // BE 순서: 형식(시그니처) 판정 뒤 크기. 선언 Content-Type·파일 이름은 믿지 않는다.
    const type = sniffImage(new Uint8Array(await file.slice(0, 12).arrayBuffer()))
    if (!type || !allowed.includes(type)) return { problem: problem('INVALID_IMAGE', instance) }
    if (file.size > MOCK_IMAGE_MAX_BYTES) return { problem: problem('IMAGE_TOO_LARGE', instance) }
    return { image: new Blob([file], { type }) }
  }

  function validateCreate(body) {
    const errors = []
    const title = text(body, 'title')
    const description = text(body, 'description')
    const startDate = text(body, 'startDate')
    const endDate = text(body, 'endDate')
    const goalRaw = text(body, 'goalCount')
    if (!title || !title.trim() || lfCodePointCount(title) > LIMITS.title) errors.push({ field: 'title', message: `title은 1~${LIMITS.title}자여야 합니다.` })
    if (!description || !description.trim() || lfCodePointCount(description) > LIMITS.description) errors.push({ field: 'description', message: `description은 1~${LIMITS.description}자여야 합니다.` })
    const startOk = isValidDate(startDate)
    const endOk = isValidDate(endDate)
    if (!startOk) errors.push({ field: 'startDate', message: 'startDate는 yyyy-MM-dd여야 합니다.' })
    if (!endOk) errors.push({ field: 'endDate', message: 'endDate는 yyyy-MM-dd여야 합니다.' })
    const goal = /^\d{1,9}$/.test(goalRaw ?? '') ? Number(goalRaw) : null
    if (goal === null || goal < 1) errors.push({ field: 'goalCount', message: 'goalCount는 1 이상이어야 합니다.' })
    if (startOk && startDate < today()) errors.push({ field: 'startDate', message: 'startDate는 오늘 이후여야 합니다.' })
    if (startOk && endOk) {
      if (startDate > endDate) errors.push({ field: 'endDate', message: 'endDate는 startDate와 같거나 이후여야 합니다.' })
      else if (periodDays(startDate, endDate) > LIMITS.periodMaxDays) errors.push({ field: 'endDate', message: `기간은 최대 ${LIMITS.periodMaxDays}일입니다.` })
      else if (goal !== null && goal > periodDays(startDate, endDate)) errors.push({ field: 'goalCount', message: 'goalCount는 기간의 날 수 이하여야 합니다.' })
    }
    return { errors, value: { title, description, startDate, endDate, goal } }
  }
  const memoProblem = (memo, instance) =>
    memo !== null && lfCodePointCount(memo) > LIMITS.memo
      ? problem('INVALID_INPUT', instance, [{ field: 'memo', message: `memo는 ${LIMITS.memo}자 이하여야 합니다.` }])
      : null

  // ------------------------------------------------------------ 라우터

  async function route(method, path, url, init, instance) {
    const write = method !== 'GET'
    const authorization = new Headers(init.headers).get('Authorization')
    let member = null
    if (authorization !== null) {
      const auth = await authenticate(authorization, init.signal)
      if (!auth?.me) return problem(PROBLEMS[auth?.problem] ? auth.problem : 'AUTH_UNAUTHORIZED', instance)
      member = auth.me
    }
    const need = () => (member ? null : problem('AUTH_UNAUTHORIZED', instance))
    const query = url.searchParams
    const parts = path.split('/').filter(Boolean) // challenges, :id, ...
    const idPart = parts[0] === 'challenges' && /^[1-9]\d{0,14}$/.test(parts[1] ?? '') ? Number(parts[1]) : null
    const challenge = idPart === null ? null : (state.challenges.find((c) => c.id === idPart) ?? null)
    const checkinId = parts[2] === 'checkins' && /^[1-9]\d{0,14}$/.test(parts[3] ?? '') ? Number(parts[3]) : null

    // 시나리오: 다음 요청의 오류 (failNext). 주입할 수 없는 요청(대상 챌린지가 없는 등)에는 걸지 않고 남겨 둔다.
    if (pending) {
      const { code, scope } = pending
      const isDetail = !write && idPart !== null && parts.length === 2
      const isList = !write && (path === '/challenges' || path === '/members/me/challenges') && query.get('size') !== '1'
      const applies = (scope === 'write' && write && (challenge || !PREPARED.has(code))) || (scope === 'detail' && isDetail) || (scope === 'list' && isList)
      if (applies) {
        pending = null
        if (PREPARED.has(code) && challenge) prepare(code, challenge, { member, checkinId })
        else return problem(PREPARED.has(code) ? 'AUTH_STATE_UNAVAILABLE' : code, instance)
      }
    }

    // CH-2 / CH-7
    if (method === 'GET' && (path === '/challenges' || path === '/members/me/challenges')) {
      const mine = path === '/members/me/challenges'
      if (mine) {
        const denied = need()
        if (denied) return denied
      }
      const page = Number(query.get('page') ?? '1')
      const size = Number(query.get('size') ?? '20')
      const status = query.get('status')
      if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(size) || size < 1 || size > 100 || (status && !['UPCOMING', 'ONGOING', 'ENDED'].includes(status))) {
        return problem('INVALID_INPUT', instance)
      }
      let rows = state.challenges.filter((c) => (mine ? state.participations.has(`${c.id}:${member.memberId}`) : !c.deleted))
      if (status && !mine) rows = rows.filter((c) => statusOf(c) === status)
      rows.sort((a, b) => (a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : b.id - a.id))
      const totalElements = rows.length
      const content = rows.slice((page - 1) * size, page * size).map((c) => summaryOf(c, member))
      return json(200, { content, page, size, totalElements, totalPages: Math.ceil(totalElements / size) })
    }

    // CH-1
    if (method === 'POST' && path === '/challenges') {
      const denied = need()
      if (denied) return denied
      if (member.role !== 'ADMIN') return problem('AUTH_FORBIDDEN', instance)
      const { errors, value } = validateCreate(init.body)
      if (errors.length > 0) return problem('INVALID_INPUT', instance, errors)
      const cover = await readImage(init.body, ['image/jpeg', 'image/png', 'image/webp'], instance)
      if (cover.problem) return cover.problem
      const row = {
        id: state.nextChallengeId++,
        title: value.title,
        description: value.description,
        startDate: value.startDate,
        endDate: value.endDate,
        goalCount: value.goal,
        deleted: false,
        createdAt: stamp(),
        baseParticipants: 0,
        imageUrl: cover.image ? createObjectURL(cover.image) : null,
      }
      state.challenges.push(row)
      return json(201, detailOf(row, member))
    }

    if (idPart === null) return problem('RESOURCE_NOT_FOUND', instance)

    // CH-4 삭제는 ADMIN만 (존재 확인보다 먼저)
    if (method === 'DELETE' && parts.length === 2) {
      const denied = need()
      if (denied) return denied
      if (member.role !== 'ADMIN') return problem('AUTH_FORBIDDEN', instance)
    }
    // 챌린지 존재: 삭제된 챌린지는 CH-3·CH-5·CH-6·CH-8~CH-11이 모두 CHALLENGE_NOT_FOUND다 (회원 전용 요청은 로그인 확인이 먼저).
    if (!challenge || challenge.deleted) {
      if (parts.length >= 3) {
        const denied = need()
        if (denied) return denied
      }
      return problem('CHALLENGE_NOT_FOUND', instance)
    }

    // CH-3
    if (method === 'GET' && parts.length === 2) return json(200, detailOf(challenge, member))
    // CH-4
    if (method === 'DELETE' && parts.length === 2) {
      challenge.deleted = true
      challenge.imageUrl = null
      return noContent()
    }

    // 이하 회원 전용
    const denied = need()
    if (denied) return denied
    const mid = member.memberId
    const key = `${challenge.id}:${mid}`
    const participation = state.participations.get(key)
    const ended = statusOf(challenge) === 'ENDED'

    if (parts[2] === 'participation' && parts.length === 3) {
      // CH-5
      if (method === 'PUT') {
        if (ended) return problem('CHALLENGE_ENDED', instance)
        if (participation) participation.quit = false
        else state.participations.set(key, { joinedAt: stamp(), quit: false })
        return json(200, detailOf(challenge, member))
      }
      // CH-6
      if (method === 'DELETE') {
        if (ended) return problem('CHALLENGE_ENDED', instance)
        if (!participation || participation.quit) return problem('CHALLENGE_NOT_JOINED', instance)
        participation.quit = true
        return noContent()
      }
      return problem('RESOURCE_NOT_FOUND', instance)
    }

    if (parts[2] === 'checkins') {
      const everJoined = Boolean(participation) // 읽기(CH-8·사진)는 그만둔 회원에게도 열려 있다
      const joined = everJoined && !participation.quit // 인증·수정·삭제는 참여 중일 때만
      // CH-8
      if (method === 'GET' && parts.length === 3) {
        if (!everJoined) return problem('CHALLENGE_NOT_JOINED', instance)
        const rows = myCheckins(challenge.id, mid).sort((a, b) => (a.date < b.date ? 1 : -1))
        return json(200, { content: rows.map((k) => checkinOf(k, challenge.id)) })
      }
      // CH-9
      if (method === 'POST' && parts.length === 3) {
        if (!joined) return problem('CHALLENGE_NOT_JOINED', instance)
        if (statusOf(challenge) !== 'ONGOING') return problem('CHALLENGE_NOT_ONGOING', instance)
        const memo = text(init.body, 'memo')
        const bad = memoProblem(memo, instance)
        if (bad) return bad
        const photo = await readImage(init.body, ['image/jpeg', 'image/png'], instance)
        if (photo.problem) return photo.problem
        if (myCheckins(challenge.id, mid).some((k) => k.date === today())) return problem('ALREADY_CHECKED_IN', instance)
        const row = { checkinId: state.nextCheckinId++, challengeId: challenge.id, memberId: mid, date: today(), memo: memo && memo.trim() ? memo : null, image: photo.image, createdAt: stamp(), updatedAt: stamp() }
        state.checkins.push(row)
        return json(201, checkinOf(row, challenge.id))
      }
      if (checkinId !== null) {
        const reading = method === 'GET' && parts[4] === 'image' && parts.length === 5
        if (!(reading ? everJoined : joined)) return problem('CHALLENGE_NOT_JOINED', instance)
        const row = state.checkins.find((k) => k.checkinId === checkinId && k.challengeId === challenge.id && k.memberId === mid)
        if (!row) return problem('CHECKIN_NOT_FOUND', instance)
        // 사진 읽기 (남의 것·없는 사진은 404 CHECKIN_NOT_FOUND)
        if (method === 'GET' && parts[4] === 'image' && parts.length === 5) {
          if (!row.image) return problem('CHECKIN_NOT_FOUND', instance)
          const blob = row.image instanceof Blob ? row.image : await placeholderPhoto(row.image.seed)
          return new Response(blob, { status: 200, headers: { 'Content-Type': blob.type, ...PRIVATE } })
        }
        if (parts.length !== 4) return problem('RESOURCE_NOT_FOUND', instance)
        if (statusOf(challenge) !== 'ONGOING') return problem('CHALLENGE_NOT_ONGOING', instance)
        // CH-10
        if (method === 'PATCH') {
          const memo = text(init.body, 'memo')
          const bad = memoProblem(memo, instance)
          if (bad) return bad
          const photo = await readImage(init.body, ['image/jpeg', 'image/png'], instance)
          if (photo.problem) return photo.problem
          if (memo !== null) row.memo = memo.trim() ? memo : null
          if (text(init.body, 'removeImage') === 'true') row.image = null
          if (photo.image) row.image = photo.image
          row.updatedAt = stamp()
          return json(200, checkinOf(row, challenge.id))
        }
        // CH-11
        if (method === 'DELETE') {
          state.checkins = state.checkins.filter((k) => k !== row)
          return noContent()
        }
      }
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
    const response = await route(method, url.pathname.slice(basePath.length), url, init, url.pathname)
    entry.status = response.status
    return response
  }

  return { marker: MOCK_CHALLENGE_MARKER, basePath, fetch: mockFetch, log, failNext, clearFail, reset, today }
}
