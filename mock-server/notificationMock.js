// 개발 전용 알림 mock 서버 (SCRUM-50). Node 미들웨어로 Vite 개발 서버에만 연결한다(viteAuthMockPlugin).
// - src/ 밖에 두어 브라우저 번들에 들어가지 않는다. `vite`(serve) + VITE_USE_MOCK=true에서만 등록된다.
// - 회원 식별은 인증 mock(authMock.authenticate)의 Bearer 확인을 그대로 쓴다. 계정별 데이터가 분리된다.
// - BE dev(7da2e6e) N-1~N-4 계약의 응답 형태를 흉내 낼 뿐이며 실제 BE 동작·권한·D15 결정을 검증한 것이 아니다.
//   데이터·문구는 화면 확인용 임의 값이다.
import { MOCK_ACCOUNT } from './authMock.js'

export const NOTIFICATION_MOCK_MARKER = 'AGRIHUNGRY_DEV_MOCK_NOTIFICATIONS'
export const NOTIFICATION_CONTROL_PATH = '/__mock-notifications'

const PROBLEMS = {
  INVALID_INPUT: [400, 'Bad Request', '요청 값이 올바르지 않습니다.'],
  INVALID_CURSOR: [400, 'Bad Request', '커서 값이 올바르지 않습니다.'],
  AUTH_UNAUTHORIZED: [401, 'Unauthorized', '인증이 필요합니다.'],
  AUTH_TOKEN_EXPIRED: [401, 'Unauthorized', '인증이 만료되었습니다.'],
  AUTH_FORBIDDEN: [403, 'Forbidden', '권한이 없습니다.'],
  NOTIFICATION_NOT_FOUND: [404, 'Not Found', '알림을 찾을 수 없습니다.'],
  RESOURCE_NOT_FOUND: [404, 'Not Found', '요청한 리소스를 찾을 수 없습니다.'],
  // detail에 내부 정보를 일부러 넣어 화면이 서버 원문을 노출하지 않는지 확인한다.
  AUTH_STATE_UNAVAILABLE: [503, 'Service Unavailable', 'mock-internal: redis unavailable'],
}

/** 조작 대상: list(N-1) | count(N-2) | read(N-3) | read-all(N-4) | any */
export const NOTIFICATION_CONTROL_ACTIONS = Object.freeze([
  'fail-503', // 다음 요청: 503 AUTH_STATE_UNAVAILABLE
  'fail-403', // 다음 요청: 403 AUTH_FORBIDDEN
  'fail-404', // 다음 요청: 404 NOTIFICATION_NOT_FOUND
  'fail-network', // 다음 요청: 연결 끊김
  'slow', // 다음 요청: 3초 늦게 응답 (늦은 응답·계정 전환 확인용)
  'add', // 기본 mock 계정에 새 미읽음 알림 1건 추가
  // 기본 mock 계정에 "늦게 커밋된" 미읽음 알림 1건 추가: createdAt은 가장 최근 알림보다 1ms 이른 과거 시각.
  // BE에서 원천 트랜잭션이 전체 읽음(N-4) 처리 뒤 커밋된 경우를 흉내 낸다(전체 읽음 뒤에도 미읽음으로 남는다).
  'add-late',
  'reset', // 데이터·조작 초기화
])
const TARGETS = new Set(['list', 'count', 'read', 'read-all', 'any'])

const KST_OFFSET_MS = 9 * 3_600_000
/** BE와 같은 KST 오프셋 ISO 문자열 */
function kst(ms) {
  return new Date(ms + KST_OFFSET_MS).toISOString().replace('Z', '+09:00')
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const ACTORS = [
  { memberId: 5, nickname: '초보농부', profileImageUrl: null, withdrawn: false },
  { memberId: 3, nickname: '청양댁', profileImageUrl: null, withdrawn: false },
]
const WITHDRAWN = { memberId: null, nickname: '탈퇴한 회원', profileImageUrl: null, withdrawn: true }
const MESSAGES = {
  FOLLOW: (n) => `${n}님이 회원님을 팔로우했어요.`,
  FOLLOWING_POST: (n) => `${n}님이 새 게시글을 작성했어요.`,
  COMMENT: (n) => `${n}님이 회원님의 게시글에 댓글을 남겼어요.`,
  MENTION: (n) => `${n}님이 댓글에서 회원님을 언급했어요.`,
}
const TYPES = ['MENTION', 'COMMENT', 'FOLLOW', 'FOLLOWING_POST']

function targetOf(type, actor, i) {
  if (type === 'FOLLOW') return { type: 'MEMBER', memberId: actor.memberId }
  if (type === 'FOLLOWING_POST') return { type: 'POST', postId: 300 - i }
  return { type: 'POST', postId: 101, commentId: 500 + i, commentDeleted: false }
}

/**
 * @param {{ basePath?: string, authenticate: (req: any) => ({ memberId: number } | { code: string }),
 *   memberIdOf?: (email: string) => number | null, seedCount?: number, slowDelayMs?: number, now?: () => number }} options
 */
export function createNotificationMock(options) {
  const basePath = new URL(options.basePath ?? '/api/v1', 'http://mock.invalid').pathname.replace(/\/+$/, '')
  const { authenticate } = options
  const memberIdOf = options.memberIdOf ?? (() => null)
  const seedCount = options.seedCount ?? 25
  const slowDelayMs = options.slowDelayMs ?? 3000
  const now = options.now ?? (() => Date.now())

  let state
  function reset() {
    state = { byMember: new Map(), nextId: 900, queue: [], counters: { list: 0, count: 0, read: 0, 'read-all': 0 } }
    // 기본 mock 계정만 알림을 갖는다. 다른 계정(MOCK_ACCOUNT_2 등)은 빈 목록 → 계정 전환·빈 상태 확인용.
    const owner = memberIdOf(MOCK_ACCOUNT.email)
    if (owner !== null) state.byMember.set(owner, seed(seedCount))
  }

  function make(type, actor, target, createdMs, read) {
    return {
      notificationId: state.nextId++,
      type,
      actor,
      target,
      message: MESSAGES[type](actor.nickname),
      readAt: read ? createdMs : null,
      createdMs,
    }
  }

  function seed(count) {
    const base = now() - 60_000
    const rows = []
    for (let i = 0; i < count; i += 1) {
      const type = TYPES[i % TYPES.length]
      let actor = ACTORS[i % ACTORS.length]
      let target = targetOf(type, actor, i)
      // D15 가안 확인용: 탈퇴 회원의 팔로우(target.memberId null), 대상 정보가 없는 알림(target null)
      if (i === 2) {
        actor = WITHDRAWN
        target = { type: 'MEMBER', memberId: null }
      }
      // 글이 삭제됨(target null) / 글은 살아 있고 댓글만 삭제됨(commentId null, commentDeleted true)
      if (i === 5) target = null
      if (i === 4) target = { type: 'POST', postId: 101, commentId: null, commentDeleted: true }
      // 같은 시각 두 건(커서 동률 경계)
      const createdMs = base - Math.ceil(i / 2) * 7 * 60_000
      rows.push(make(type, actor, target, createdMs, i % 3 === 2))
    }
    return rows
  }
  reset()

  const listOf = (memberId) => {
    if (!state.byMember.has(memberId)) state.byMember.set(memberId, [])
    return state.byMember.get(memberId)
  }
  const sorted = (rows) => [...rows].sort((a, b) => b.createdMs - a.createdMs || b.notificationId - a.notificationId)
  const toResponse = (row) => ({
    notificationId: row.notificationId,
    type: row.type,
    actor: row.actor,
    target: row.target,
    message: row.message,
    read: row.readAt !== null,
    createdAt: kst(row.createdMs),
  })

  // BE와 같이 목록 종류·수신자에 묶인 불투명 커서(base64url JSON). 클라이언트는 해석하지 않는다.
  const encodeCursor = (memberId, row) =>
    Buffer.from(JSON.stringify({ v: 1, l: 'notifications', m: memberId, t: row.createdMs, id: row.notificationId })).toString(
      'base64url',
    )
  function decodeCursor(raw, memberId) {
    try {
      const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
      if (c?.v !== 1 || c.l !== 'notifications' || c.m !== memberId) return null
      if (!Number.isSafeInteger(c.t) || !Number.isSafeInteger(c.id)) return null
      return c
    } catch {
      return null
    }
  }

  function send(res, status, body) {
    res.statusCode = status
    res.setHeader('Cache-Control', 'private, no-store')
    if (body === undefined) return res.end()
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(body))
  }
  function problem(res, code, instance, errors) {
    const [status, title, detail] = PROBLEMS[code]
    const body = { type: 'about:blank', title, status, detail, instance, code }
    if (errors) body.errors = errors
    res.statusCode = status
    res.setHeader('Content-Type', 'application/problem+json')
    res.setHeader('Cache-Control', 'private, no-store')
    res.end(JSON.stringify(body))
  }

  async function readJson(req) {
    if (req.body !== undefined) return req.body
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const text = Buffer.concat(chunks).toString('utf8')
    if (!text) return undefined
    try {
      return JSON.parse(text)
    } catch {
      return Symbol.for('invalid-json')
    }
  }

  function takeControl(kind) {
    const index = state.queue.findIndex((q) => q.target === 'any' || q.target === kind)
    return index === -1 ? null : state.queue.splice(index, 1)[0].action
  }

  function handleList(res, memberId, query, instance) {
    const rawSize = query.get('size')
    const size = rawSize === null ? 20 : Number(rawSize)
    if (!Number.isInteger(size) || size < 1 || size > 100) {
      return problem(res, 'INVALID_INPUT', instance, [{ field: 'size', message: 'size는 1~100이어야 합니다.' }])
    }
    const rows = sorted(listOf(memberId))
    const rawCursor = query.get('cursor')
    let start = 0
    if (rawCursor !== null && rawCursor.trim() !== '') {
      const c = decodeCursor(rawCursor, memberId)
      if (!c) return problem(res, 'INVALID_CURSOR', instance)
      start = rows.findIndex((r) => r.createdMs < c.t || (r.createdMs === c.t && r.notificationId < c.id))
      if (start === -1) start = rows.length
    }
    const page = rows.slice(start, start + size)
    const hasNext = start + size < rows.length
    send(res, 200, {
      content: page.map(toResponse),
      nextCursor: hasNext ? encodeCursor(memberId, page[page.length - 1]) : null,
    })
  }

  /** connect 스타일 미들웨어 */
  async function handle(req, res, next) {
    const url = new URL(req.url ?? '/', 'http://mock.invalid')
    const { pathname } = url
    const method = (req.method ?? 'GET').toUpperCase()

    if (pathname === NOTIFICATION_CONTROL_PATH || pathname.startsWith(`${NOTIFICATION_CONTROL_PATH}/`)) {
      if (method === 'GET' && pathname === `${NOTIFICATION_CONTROL_PATH}/state`) {
        return send(res, 200, { marker: NOTIFICATION_MOCK_MARKER, queued: state.queue, counters: state.counters })
      }
      if (method === 'POST' && pathname === `${NOTIFICATION_CONTROL_PATH}/control`) {
        // 다른 사이트의 단순 POST로 mock 상태를 바꾸지 못하게 JSON·같은 Origin만 허용한다.
        if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return send(res, 403, { error: 'json only' })
        const origin = req.headers.origin
        try {
          if (origin && req.headers.host && new URL(origin).host !== req.headers.host) return send(res, 403, { error: 'origin' })
        } catch {
          return send(res, 403, { error: 'origin' })
        }
        const body = await readJson(req)
        return send(res, control(body?.action, body?.target) ? 200 : 400, { queued: state.queue })
      }
      return send(res, 404, { error: 'not found' })
    }

    if (!pathname.startsWith(`${basePath}/notifications`)) return next?.()
    const path = pathname.slice(basePath.length)
    let kind = null
    let m
    if (method === 'GET' && path === '/notifications') kind = 'list'
    else if (method === 'GET' && path === '/notifications/unread-count') kind = 'count'
    else if (method === 'POST' && path === '/notifications/read-all') kind = 'read-all'
    else if (method === 'PATCH' && (m = path.match(/^\/notifications\/(\d+)$/))) kind = 'read'
    if (!kind) return next?.()

    const auth = authenticate(req)
    if (auth.code) return problem(res, auth.code, pathname)
    state.counters[kind] += 1

    const action = takeControl(kind)
    if (action === 'slow') await sleep(slowDelayMs)
    if (res.destroyed || res.writableEnded) return
    if (action === 'fail-network') {
      req.socket?.destroy()
      return
    }
    if (action === 'fail-503') return problem(res, 'AUTH_STATE_UNAVAILABLE', pathname)
    if (action === 'fail-403') return problem(res, 'AUTH_FORBIDDEN', pathname)
    if (action === 'fail-404') return problem(res, 'NOTIFICATION_NOT_FOUND', pathname)

    const memberId = auth.memberId
    if (kind === 'list') return handleList(res, memberId, url.searchParams, pathname)
    if (kind === 'count') return send(res, 200, { count: listOf(memberId).filter((r) => r.readAt === null).length })
    if (kind === 'read-all') {
      const at = now()
      for (const row of listOf(memberId)) if (row.readAt === null && row.createdMs <= at) row.readAt = at
      return send(res, 204)
    }
    // N-3
    const body = await readJson(req)
    if (!body || typeof body !== 'object' || body.read !== true) {
      return problem(res, 'INVALID_INPUT', pathname, [{ field: 'read', message: 'read는 필수이며 true여야 합니다.' }])
    }
    // 없는·타인 알림은 같은 404 (본인 목록에서만 찾는다)
    const row = listOf(memberId).find((r) => r.notificationId === Number(m[1]))
    if (!row) return problem(res, 'NOTIFICATION_NOT_FOUND', pathname)
    if (row.readAt === null) row.readAt = now() // 반복 요청은 첫 읽음 시각 유지
    return send(res, 200, toResponse(row))
  }

  function control(action, target = 'any') {
    if (!NOTIFICATION_CONTROL_ACTIONS.includes(action)) return false
    if (action === 'reset') {
      reset()
      return true
    }
    if (action === 'add') {
      const owner = memberIdOf(MOCK_ACCOUNT.email)
      if (owner === null) return false
      const actor = ACTORS[0]
      listOf(owner).push(make('FOLLOWING_POST', actor, { type: 'POST', postId: 400 }, now(), false))
      return true
    }
    if (action === 'add-late') {
      const owner = memberIdOf(MOCK_ACCOUNT.email)
      if (owner === null) return false
      const rows = listOf(owner)
      const latest = rows.reduce((max, row) => Math.max(max, row.createdMs), -Infinity)
      const createdMs = Number.isFinite(latest) ? latest - 1 : now() - 60_000
      rows.push(make('COMMENT', ACTORS[1], { type: 'POST', postId: 101, commentId: 777, commentDeleted: false }, createdMs, false))
      return true
    }
    if (!TARGETS.has(target)) return false
    state.queue.push({ action, target })
    return true
  }

  return { handle, control, reset, basePath, marker: NOTIFICATION_MOCK_MARKER }
}
