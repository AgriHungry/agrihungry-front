// 개발 전용 인증 mock 서버 (SCRUM-23). Node 미들웨어로 Vite 개발 서버에만 연결한다.
// - src/ 밖에 두어 브라우저 번들에 들어가지 않는다. vite.config.js가 `vite`(serve) + VITE_USE_MOCK=true에서만 등록한다.
// - 세션은 개발 서버 프로세스 메모리에 있어 같은 브라우저의 여러 탭이 같은 mock 세션·HttpOnly 쿠키를 공유한다.
// - 계정·토큰은 모두 임의 값이다. 실제 백엔드·Redis·외부 제공자를 호출하지 않는다.
// - 이 mock은 명세의 응답 형태를 흉내 낼 뿐이며, 실제 백엔드(W07/W08) 동작을 검증한 것이 아니다.
import { createHash, randomBytes } from 'node:crypto'

export const AUTH_MOCK_MARKER = 'AGRIHUNGRY_DEV_MOCK_AUTH'
export const CONTROL_PATH = '/__mock-auth'
export const REFRESH_COOKIE = 'agrihungry_mock_refresh'

/** 화면 확인용 가짜 계정 (실제 계정 아님) */
export const MOCK_ACCOUNT = Object.freeze({
  email: 'mock-farmer@example.test',
  password: 'mock-pass-1234',
  nickname: '목업농부',
})
/** 계정 전환 확인용 두 번째 가짜 계정 (SCRUM-50 알림 mock: 알림이 없는 계정) */
export const MOCK_ACCOUNT_2 = Object.freeze({
  email: 'mock-farmer2@example.test',
  password: 'mock-pass-5678',
  nickname: '목업농부둘',
})
/** 관리자(role ADMIN) 확인용 가짜 계정 (SCRUM-114 챌린지 등록·삭제 mock). 회원 ID는 고정(901)이라 다른 계정의 ID를 밀지 않는다. */
export const MOCK_ADMIN_ACCOUNT = Object.freeze({
  email: 'mock-admin@example.test',
  password: 'mock-pass-9012',
  nickname: '목업관리자',
})
const ADMIN_MEMBER_ID = 901

/** A-1/A-2는 사용 가능이라고 답하지만 A-3에서 중복으로 거절되는 값 (가입 직전 다른 사람이 먼저 가입한 경우) */
export const RACE_EMAIL = 'race@example.test'
export const RACE_NICKNAME = '경합닉네임'
/** A-1 응답을 늦게 돌려주는 값 (입력 변경 중 늦은 응답 확인용) */
export const SLOW_EMAIL = 'slow@example.test'
/** A-1이 429 TOO_MANY_REQUESTS를 돌려주는 값 */
export const LIMITED_EMAIL = 'limit@example.test'
/** 비밀번호 재설정 mock(A-10~A-12)이 보내 준 것으로 치는 인증 코드. 실제 메일은 보내지 않는다. 계정이 없는 이메일은 BE처럼 어떤 코드도 맞지 않는다. */
export const MOCK_RESET_CODE = '123456'

/** 소셜 전용 계정(hasPassword:false) 확인용 가짜 계정 (SCRUM-28). mock에는 소셜 로그인이 없어 이메일 로그인으로 들어간다. */
export const MOCK_SOCIAL_ACCOUNT = Object.freeze({
  email: 'mock-social@example.test',
  password: 'mock-pass-1234',
  nickname: '목업소셜',
})
/** 소셜 탈퇴 재인증 mock(M-18)이 보내 준 것으로 치는 인증 코드. 실제 메일은 보내지 않는다. */
export const MOCK_REAUTH_CODE = '654321'
export const REAUTH_STATE_COOKIE = 'agrihungry_mock_reauth_state'
export const REAUTH_PENDING_COOKIE = 'agrihungry_mock_reauth_pending'
const SOCIAL_MEMBER_ID = 900

const NICKNAME_PATTERN = /^[가-힣A-Za-z0-9]{2,12}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const PROBLEMS = {
  INVALID_INPUT: [400, 'Bad Request', '요청 값이 올바르지 않습니다.'],
  TERMS_REQUIRED: [400, 'Bad Request', '필수 약관 동의가 필요합니다.'],
  TERMS_VERSION_MISMATCH: [400, 'Bad Request', '가입 문서 버전을 확인할 수 없습니다.'],
  INVALID_CURRENT_PASSWORD: [400, 'Bad Request', '현재 비밀번호가 올바르지 않습니다.'],
  AUTH_UNAUTHORIZED: [401, 'Unauthorized', '인증이 필요합니다.'],
  AUTH_TOKEN_EXPIRED: [401, 'Unauthorized', '인증이 만료되었습니다.'],
  AUTH_REFRESH_REUSED: [401, 'Unauthorized', '재사용된 refresh token입니다.'],
  AUTH_INVALID_CREDENTIALS: [401, 'Unauthorized', '이메일 또는 비밀번호가 올바르지 않습니다.'],
  AUTH_FORBIDDEN: [403, 'Forbidden', '허용되지 않은 요청입니다.'],
  RESOURCE_NOT_FOUND: [404, 'Not Found', '요청한 리소스를 찾을 수 없습니다.'],
  EMAIL_DUPLICATED: [409, 'Conflict', '이미 가입된 이메일입니다.'],
  NICKNAME_DUPLICATED: [409, 'Conflict', '이미 사용 중인 닉네임입니다.'],
  TOO_MANY_REQUESTS: [429, 'Too Many Requests', '요청이 너무 많습니다.'],
  // detail에 내부 정보를 일부러 넣어 화면이 서버 원문을 노출하지 않는지 확인한다.
  AUTH_STATE_UNAVAILABLE: [503, 'Service Unavailable', 'mock-internal: redis unavailable'],
  PASSWORD_CHANGE_OUTCOME_UNKNOWN: [503, 'Service Unavailable', 'mock-internal: commit outcome unknown'],
  // M-6: 비밀번호가 없는 소셜 전용 계정, 재인증 토큰(M-17이 발급한 것이 아니면 거절)
  REAUTH_REQUIRED: [400, 'Bad Request', '본인 재인증이 필요합니다.'],
  REAUTH_TOKEN_INVALID: [400, 'Bad Request', '재인증 정보가 올바르지 않거나 만료되었습니다.'],
  // A-10~A-12 비밀번호 재설정 (detail은 화면에 노출하지 않는지 확인하려고 내부 표시를 넣는다)
  RESET_CODE_INVALID: [400, 'Bad Request', 'mock-internal: reset code mismatch'],
  RESET_CODE_EXPIRED: [400, 'Bad Request', 'mock-internal: reset code expired'],
  RESET_TOKEN_INVALID: [400, 'Bad Request', 'mock-internal: reset token invalid'],
  PASSWORD_RESET_UNAVAILABLE: [503, 'Service Unavailable', 'mock-internal: mail dispatch disabled'],
  PASSWORD_RESET_OUTCOME_UNKNOWN: [503, 'Service Unavailable', 'mock-internal: reset commit outcome unknown'],
  // M-15~M-18 소셜 탈퇴 재인증
  UNSUPPORTED_PROVIDER: [400, 'Bad Request', 'mock-internal: unsupported provider'],
  REAUTH_UNAVAILABLE: [503, 'Service Unavailable', 'mock-internal: reauth unavailable'],
  EMAIL_CODE_INVALID: [400, 'Bad Request', 'mock-internal: email code mismatch'],
  EMAIL_CODE_EXPIRED: [400, 'Bad Request', 'mock-internal: email code expired'],
}

export const CONTROL_ACTIONS = Object.freeze([
  'expire-access', // 모든 access token을 만료 처리 → 보호 요청이 AUTH_TOKEN_EXPIRED
  'refresh-503', // 다음 A-5: 회전 전 503 AUTH_STATE_UNAVAILABLE (problem+json)
  'refresh-503-proxy', // 다음 A-5: 코드 없는 503 HTML (회전 여부 불명확으로 취급해야 함)
  'refresh-timeout', // 다음 A-5: 회전은 끝내고 응답을 늦게 보냄 (FE 제한 시간 초과 → 응답 유실)
  'refresh-slow', // 다음 A-5: 3초 늦게 처리 (두 탭 동시 만료 확인용)
  'rotate-elsewhere', // 서버에서 refresh를 먼저 회전 → 브라우저 쿠키가 소비된 토큰이 됨 → 다음 A-5는 REUSED
  'revoke-all', // 모든 세션 폐기 (다른 기기 탈퇴 등) → AUTH_UNAUTHORIZED
  'logout-503', // 다음 A-6: 503 AUTH_STATE_UNAVAILABLE (폐기하지 않음)
  'login-503', // 다음 A-4: 503 AUTH_STATE_UNAVAILABLE
  'password-503', // 다음 M-5: 503 AUTH_STATE_UNAVAILABLE (변경 없음)
  'password-reauth', // 다음 M-5: 변경 확정 + 200 재로그인 필요 (쿠키 삭제)
  'password-unknown', // 다음 M-5: 503 PASSWORD_CHANGE_OUTCOME_UNKNOWN, 실제로는 변경 안 됨
  'password-unknown-committed', // 다음 M-5: 503 PASSWORD_CHANGE_OUTCOME_UNKNOWN, 실제로는 변경됨 (쿠키 유지)
  'password-lost', // 다음 M-5: 변경·쿠키 회전은 끝났지만 FE는 코드 없는 502만 받음 (응답 유실)
  'password-slow', // 다음 M-5: 변경을 먼저 확정하고 3초 늦게 응답 (그동안 이전 access는 401)
  'withdrawal-503', // 다음 M-6: 503 AUTH_STATE_UNAVAILABLE (탈퇴하지 않음)
  'withdrawal-429', // 다음 M-6: 429 TOO_MANY_REQUESTS + Retry-After 30초 (탈퇴하지 않음)
  'withdrawal-reauth', // 다음 M-6: 400 REAUTH_REQUIRED (비밀번호 없는 소셜 전용 계정처럼, 탈퇴하지 않음)
  'withdrawal-lost', // 다음 M-6: 탈퇴는 확정(세션 폐기)했지만 FE는 코드 없는 502만 받음 (응답 유실)
  'pwreset-unavailable', // 다음 A-10: 503 PASSWORD_RESET_UNAVAILABLE (발송 수단 없음, 운영과 같은 상태)
  'pwreset-429', // 다음 A-10: 429 TOO_MANY_REQUESTS + Retry-After 30초 (코드를 만들지 않음)
  'pwreset-expired', // 다음 A-11: 400 RESET_CODE_EXPIRED (코드가 만료됨. 다시 보내기로 새 코드를 받는다)
  'pwreset-token-invalid', // 다음 A-12: 400 RESET_TOKEN_INVALID (토큰 만료·사용됨, 비밀번호는 바뀌지 않음)
  'pwreset-503', // 다음 A-12: 503 AUTH_STATE_UNAVAILABLE, 토큰을 소비하기 전의 실패 (바뀌지 않음, 같은 토큰으로 다시 시도 가능)
  'pwreset-503-consumed', // 다음 A-12: 503 AUTH_STATE_UNAVAILABLE, 토큰을 소비한 뒤 DB 단계의 실패 (바뀌지 않음, 같은 토큰은 RESET_TOKEN_INVALID)
  'pwreset-unknown', // 다음 A-12: 503 PASSWORD_RESET_OUTCOME_UNKNOWN, 실제로는 바뀌지 않음 (토큰은 소비됨)
  'pwreset-unknown-committed', // 다음 A-12: 503 PASSWORD_RESET_OUTCOME_UNKNOWN, 실제로는 바뀜 (새 비밀번호로 로그인됨)
  'reauth-unavailable', // 다음 M-15: 503 REAUTH_UNAVAILABLE
  'reauth-429', // 다음 M-15: 429 + Retry-After 30초
  'reauth-email-unavailable', // 다음 M-18: 503 REAUTH_UNAVAILABLE (확인된 이메일·발송 수단 없음)
  'reauth-email-429', // 다음 M-18: 429 + Retry-After 30초
  'reauth-code-expired', // 다음 M-17(코드): 400 EMAIL_CODE_EXPIRED
  'reauth-required', // 다음 M-17: 400 REAUTH_REQUIRED
  'reauth-short-proof', // 다음 M-17: 증명 수명 10초 (만료 안내 확인용)
  'withdrawal-token-invalid', // 다음 M-6(reauthToken): 400 REAUTH_TOKEN_INVALID
  'reset', // mock 상태 초기화 (탈퇴한 mock 계정도 되살아난다)
])

const hash = (value) => createHash('sha256').update(String(value)).digest('hex')
const token = (prefix) => `${prefix}.${randomBytes(24).toString('base64url')}`
const iso = (ms) => new Date(ms).toISOString().replace('Z', '+00:00')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function parseCookies(header) {
  const out = {}
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i <= 0) continue
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
    } catch {
      // 잘못된 쿠키 값은 무시한다
    }
  }
  return out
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

/**
 * @param {{ basePath?: string, accessTtlSec?: number, timeoutDelayMs?: number, slowDelayMs?: number,
 *   availabilityDelayMs?: number, slowAvailabilityDelayMs?: number,
 *   signupDocumentVersion?: string, signupDocumentVersionRequired?: boolean }} [options]
 *   signupDocument*는 BE의 가입 문서 버전 설정을 흉내 낸다. 기본은 BE 기본값과 같이 승인 버전 없음·필수 아님.
 */
export function createAuthMock(options = {}) {
  const basePath = new URL(options.basePath ?? '/api/v1', 'http://mock.invalid').pathname.replace(/\/+$/, '')
  const authPath = `${basePath}/auth`
  const accessTtlSec = options.accessTtlSec ?? 1800
  const timeoutDelayMs = options.timeoutDelayMs ?? 10_000
  const slowDelayMs = options.slowDelayMs ?? 3000
  const availabilityDelayMs = options.availabilityDelayMs ?? 300
  const slowAvailabilityDelayMs = options.slowAvailabilityDelayMs ?? 2000
  // BE PasswordResetStore·AuthRateLimiter와 같은 기본값: 코드 5분, 증명 10분, 발급별 실패 5회, 재발급 간격 60초
  const resetCodeTtlMs = options.resetCodeTtlMs ?? 5 * 60_000
  const resetProofTtlMs = options.resetProofTtlMs ?? 10 * 60_000
  const resetResendMs = options.resetResendMs ?? 60_000
  const RESET_MAX_FAILURES = 5

  let state
  function reset() {
    state = {
      users: new Map(),
      withdrawnMembers: new Set(), // 탈퇴한 회원 ID (이메일·닉네임은 users에서 풀려 같은 값으로 다시 가입할 수 있다)
      nextMemberId: 100,
      sessions: new Map(),
      refreshIndex: new Map(), // hash(refresh) → sessionId (현재·소비된 토큰 모두)
      accessTokens: new Map(), // access → { sessionId, expiresAt }
      nextSessionNo: 1,
      queue: {
        refresh: [], logout: [], login: [], password: [], withdrawal: [], pwresetCode: [], pwresetVerify: [], pwresetReset: [],
        reauthStart: [], reauthEmail: [], reauthVerify: [],
      },
      // M-15~M-18: 시작 기록(state), 확인 기록(pending), 일회용 증명(proof). 모두 시작한 로그인 세션에 묶는다.
      reauth: { starts: new Map(), pendings: new Map(), proofs: new Map() },
      // A-10~A-12: 이메일별 코드(발급 시각·만료·실패 횟수), 일회용 증명(토큰 해시 → 이메일), 재발급 간격
      pwreset: { codes: new Map(), proofs: new Map(), resendUntil: new Map() },
      counters: {
        login: 0, refresh: 0, logout: 0, me: 0, password: 0, withdrawal: 0, pwresetCode: 0, pwresetVerify: 0, pwresetReset: 0,
        reauthStart: 0, reauthEmail: 0, reauthVerify: 0,
      },
      events: [],
    }
    addUser(MOCK_ACCOUNT)
    addUser({ email: 'taken@example.test', password: randomBytes(12).toString('hex'), nickname: '중복닉네임' })
    addUser(MOCK_ACCOUNT_2)
    // 회원 ID를 따로 두어 위 계정·가입 계정의 ID가 밀리지 않게 한다
    state.users.set(MOCK_SOCIAL_ACCOUNT.email, {
      memberId: SOCIAL_MEMBER_ID,
      email: MOCK_SOCIAL_ACCOUNT.email,
      nickname: MOCK_SOCIAL_ACCOUNT.nickname,
      passwordHash: hash(MOCK_SOCIAL_ACCOUNT.password), // mock 로그인 전용. 화면·M-6에는 비밀번호가 없는 계정이다
      createdAt: Date.now(),
      seeded: true,
      socialProviders: ['GOOGLE', 'NAVER'],
    })
    state.users.set(MOCK_ADMIN_ACCOUNT.email, {
      memberId: ADMIN_MEMBER_ID,
      email: MOCK_ADMIN_ACCOUNT.email,
      nickname: MOCK_ADMIN_ACCOUNT.nickname,
      passwordHash: hash(MOCK_ADMIN_ACCOUNT.password),
      createdAt: Date.now(),
      seeded: true,
      role: 'ADMIN',
    })
  }
  function addUser({ email, password, nickname }, { seeded = true } = {}) {
    const user = {
      memberId: state.nextMemberId++,
      email,
      nickname,
      passwordHash: hash(password),
      createdAt: Date.now(),
      seeded,
    }
    state.users.set(email.toLowerCase(), user)
    return user
  }
  reset()

  const findByNickname = (nickname) => [...state.users.values()].find((u) => u.nickname === nickname)

  function record(method, path, status, code = null) {
    state.events.push({ at: iso(Date.now()), method, path, status, code })
    if (state.events.length > 40) state.events.shift()
  }

  function send(res, status, body, headers = {}) {
    res.statusCode = status
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v)
    if (body === undefined) return res.end()
    res.setHeader('Content-Type', headers['Content-Type'] ?? 'application/json')
    res.setHeader('Cache-Control', 'no-store')
    res.end(JSON.stringify(body))
  }
  function problem(res, code, instance, extra = {}) {
    const [status, title, detail] = PROBLEMS[code]
    const body = { type: 'about:blank', title, status, detail, instance, code }
    if (extra.errors) body.errors = extra.errors
    send(res, status, body, { 'Content-Type': 'application/problem+json', ...(extra.headers ?? {}) })
    return { status, code }
  }

  const cookieAttrs = `HttpOnly; SameSite=Lax; Path=${authPath}`
  const setRefreshCookie = (value) => `${REFRESH_COOKIE}=${encodeURIComponent(value)}; ${cookieAttrs}; Max-Age=1209600`
  const clearRefreshCookie = () => `${REFRESH_COOKIE}=; ${cookieAttrs}; Max-Age=0`

  function issueAccess(sessionId) {
    const access = token('mock-at')
    state.accessTokens.set(access, { sessionId, expiresAt: Date.now() + accessTtlSec * 1000 })
    return { accessToken: access, tokenType: 'Bearer', expiresIn: accessTtlSec }
  }
  function rotate(session) {
    if (session.refreshHash) session.consumed.add(session.refreshHash)
    const refresh = token('mock-rt')
    session.refreshHash = hash(refresh)
    state.refreshIndex.set(session.refreshHash, session.id)
    return refresh
  }
  function dropAccess(sessionId) {
    for (const [access, info] of state.accessTokens) if (info.sessionId === sessionId) state.accessTokens.delete(access)
  }
  function revoke(session, reason) {
    session.revoked = reason
    dropAccess(session.id)
  }

  function bearer(req) {
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')
    return m ? m[1] : null
  }

  /** 쿠키로 인증하는 변경 요청: JSON 요청 규칙과 Origin 검사 (명세 §1 토큰 및 세션) */
  function cookieRequestRejected(req) {
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return 'INVALID_INPUT'
    const origin = req.headers.origin
    if (!origin) return null
    try {
      if (req.headers.host && new URL(origin).host !== req.headers.host) return 'AUTH_FORBIDDEN'
    } catch {
      return 'AUTH_FORBIDDEN' // "null" 등 해석할 수 없는 Origin
    }
    return null
  }

  async function handleRefresh(req, res, instance) {
    state.counters.refresh += 1
    const rejected = cookieRequestRejected(req)
    if (rejected) return problem(res, rejected, instance)
    const control = state.queue.refresh.shift()
    if (control === 'refresh-503') return problem(res, 'AUTH_STATE_UNAVAILABLE', instance)
    if (control === 'refresh-503-proxy') {
      res.statusCode = 503
      res.setHeader('Content-Type', 'text/html')
      res.end('<html><body>503 Service Unavailable (mock proxy)</body></html>')
      return { status: 503, code: null }
    }
    if (control === 'refresh-slow') await sleep(slowDelayMs)

    const presented = parseCookies(req.headers.cookie)[REFRESH_COOKIE]
    const sessionId = presented ? state.refreshIndex.get(hash(presented)) : undefined
    const session = sessionId ? state.sessions.get(sessionId) : undefined
    if (!session || session.revoked) {
      return problem(res, 'AUTH_UNAUTHORIZED', instance, { headers: { 'Set-Cookie': clearRefreshCookie() } })
    }
    if (session.refreshHash !== hash(presented)) {
      // 소비된 refresh 재사용: 같은 세션을 즉시 폐기 (유예 0)
      revoke(session, 'refresh-reused')
      return problem(res, 'AUTH_REFRESH_REUSED', instance, { headers: { 'Set-Cookie': clearRefreshCookie() } })
    }
    const refresh = rotate(session)
    const body = issueAccess(session.id)
    if (control === 'refresh-timeout') {
      // 회전은 이미 끝났다. 응답이 FE 제한 시간 뒤에 도착하므로 FE는 새 쿠키·토큰을 받지 못한다.
      await sleep(timeoutDelayMs)
    }
    if (res.destroyed || res.writableEnded) return { status: 'lost', code: null }
    send(res, 200, body, { 'Set-Cookie': setRefreshCookie(refresh) })
    return { status: 200, code: null }
  }

  async function handleLogin(req, res, instance) {
    state.counters.login += 1
    const body = await readJson(req)
    if (state.queue.login.shift() === 'login-503') return problem(res, 'AUTH_STATE_UNAVAILABLE', instance)
    if (!body || typeof body !== 'object' || typeof body.email !== 'string' || typeof body.password !== 'string') {
      return problem(res, 'INVALID_INPUT', instance)
    }
    const user = state.users.get(body.email.trim().toLowerCase())
    if (!user || user.passwordHash !== hash(body.password)) return problem(res, 'AUTH_INVALID_CREDENTIALS', instance)
    const session = {
      id: `S${state.nextSessionNo++}`,
      memberId: user.memberId,
      refreshHash: null,
      consumed: new Set(),
      revoked: null,
    }
    state.sessions.set(session.id, session)
    const refresh = rotate(session)
    send(res, 200, issueAccess(session.id), { 'Set-Cookie': setRefreshCookie(refresh) })
    return { status: 200, code: null }
  }

  /**
   * M-5 (BE 개발 기준의 응답 형태). 커밋하면 이전 access는 모두 무효이고 다른 기기 세션은 폐기한다. 현재 세션은 새 refresh로 승격한다.
   * 입력 오류·503은 쿠키를 건드리지 않는다.
   */
  async function handlePasswordChange(req, res, instance) {
    state.counters.password += 1
    const body = await readJson(req)
    const auth = authenticate(req)
    if (auth.code) return problem(res, auth.code, instance)
    const session = state.sessions.get(state.accessTokens.get(bearer(req)).sessionId)
    const user = [...state.users.values()].find((u) => u.memberId === auth.memberId)
    const { currentPassword, newPassword } = body && typeof body === 'object' ? body : {}
    const errors = []
    if (typeof currentPassword !== 'string' || !currentPassword) errors.push({ field: 'currentPassword', message: '필수' })
    if (typeof newPassword !== 'string' || [...newPassword].length < 10 || Buffer.byteLength(newPassword) > 72) {
      errors.push({ field: 'newPassword', message: '10자 이상 72바이트 이하' })
    }
    if (errors.length) return problem(res, 'INVALID_INPUT', instance, { errors })
    const control = state.queue.password.shift()
    if (control === 'password-503') return problem(res, 'AUTH_STATE_UNAVAILABLE', instance)
    if (user.passwordHash !== hash(currentPassword)) return problem(res, 'INVALID_CURRENT_PASSWORD', instance)
    if (control === 'password-unknown') return problem(res, 'PASSWORD_CHANGE_OUTCOME_UNKNOWN', instance)

    // 커밋
    user.passwordHash = hash(newPassword)
    for (const other of state.sessions.values()) {
      if (other.memberId === user.memberId && other !== session && !other.revoked) revoke(other, 'password-changed')
    }
    if (control === 'password-unknown-committed') {
      revoke(session, 'password-changed') // 승격하지 않은 세션은 버전 불일치로 거절된다
      return problem(res, 'PASSWORD_CHANGE_OUTCOME_UNKNOWN', instance)
    }
    if (control === 'password-reauth') {
      revoke(session, 'password-changed')
      send(res, 200, { passwordChanged: true, reauthenticationRequired: true }, { 'Set-Cookie': clearRefreshCookie() })
      return { status: 200, code: null }
    }
    dropAccess(session.id)
    const refresh = rotate(session)
    const issued = issueAccess(session.id)
    if (control === 'password-lost') {
      res.statusCode = 502
      res.setHeader('Content-Type', 'text/html')
      res.end('<html><body>502 Bad Gateway (mock proxy)</body></html>')
      return { status: 502, code: null }
    }
    if (control === 'password-slow') await sleep(slowDelayMs)
    if (res.destroyed || res.writableEnded) return { status: 'lost', code: null }
    send(res, 200, issued, { 'Set-Cookie': setRefreshCookie(refresh) })
    return { status: 200, code: null }
  }

  /**
   * M-6 회원 탈퇴 (BE WithdrawalController·WithdrawalService 기준). 인증(401) → 본문 검사(400 INVALID_INPUT) → 증명 방식별 처리:
   * reauthToken은 어떤 값이든 REAUTH_TOKEN_INVALID(M-15~M-18 미구현), 비밀번호 없는 계정은 REAUTH_REQUIRED, 비밀번호는 공백을 다듬지 않고 그대로
   * 대조(72바이트 초과는 불일치). 성공은 본문 없는 204 + refresh 쿠키 삭제이고, 그 회원의 모든 세션을 폐기한다. 오류 응답은 쿠키를 건드리지 않는다.
   * 탈퇴한 계정은 로그인(A-4)·재발급(A-5)·보호 요청이 모두 거절되고, 같은 이메일·닉네임으로 다시 가입할 수 있다(이전 회원과 이어지지 않음).
   */
  async function handleWithdrawal(req, res, instance) {
    state.counters.withdrawal += 1
    const body = await readJson(req)
    const auth = authenticate(req)
    if (auth.code) return problem(res, auth.code, instance)
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
    const { agreed, password, reauthToken } = input
    const has = (value) => value !== undefined && value !== null
    const errors = []
    if (agreed !== true) errors.push({ field: 'agreed', message: '탈퇴에 동의해 주세요.' })
    const validProof = (value) => typeof value === 'string' && value.length >= 1 && value.length <= 1000
    if (has(password) && !validProof(password)) errors.push({ field: 'password', message: '비밀번호 길이가 올바르지 않습니다.' })
    if (has(reauthToken) && !validProof(reauthToken)) errors.push({ field: 'reauthToken', message: '재인증 정보 길이가 올바르지 않습니다.' })
    if (has(password) === has(reauthToken)) errors.push({ field: 'singleProof', message: 'password와 reauthToken 중 하나만 보내 주세요.' })
    if (errors.length) return problem(res, 'INVALID_INPUT', instance, { errors })
    const control = state.queue.withdrawal.shift()
    if (control === 'withdrawal-503') return problem(res, 'AUTH_STATE_UNAVAILABLE', instance)
    const user = [...state.users.values()].find((u) => u.memberId === auth.memberId)
    if (!user) return problem(res, 'AUTH_UNAUTHORIZED', instance)
    if (has(reauthToken)) {
      const key = hash(reauthToken)
      const proof = state.reauth.proofs.get(key)
      const sessionId = state.accessTokens.get(bearer(req)).sessionId
      if (control === 'withdrawal-token-invalid' || !proof || proof.sessionId !== sessionId || Date.now() >= proof.expiresAt) {
        return problem(res, 'REAUTH_TOKEN_INVALID', instance)
      }
      state.reauth.proofs.delete(key) // 한 번만 쓴다
    } else {
      if (control === 'withdrawal-reauth' || user.passwordHash === null || user.socialProviders) {
        return problem(res, 'REAUTH_REQUIRED', instance)
      }
      if (control === 'withdrawal-429') {
        return problem(res, 'TOO_MANY_REQUESTS', instance, { headers: { 'Retry-After': '30' } })
      }
      if (Buffer.byteLength(password) > 72 || user.passwordHash !== hash(password)) {
        return problem(res, 'INVALID_CURRENT_PASSWORD', instance)
      }
    }

    // 커밋: 계정 비활성화(이메일·닉네임 해제), 모든 기기의 세션 폐기
    state.users.delete(user.email.toLowerCase())
    state.withdrawnMembers.add(user.memberId)
    for (const session of state.sessions.values()) {
      if (session.memberId === user.memberId && !session.revoked) revoke(session, 'withdrawn')
    }
    if (control === 'withdrawal-lost') {
      res.statusCode = 502
      res.setHeader('Content-Type', 'text/html')
      res.end('<html><body>502 Bad Gateway (mock proxy)</body></html>')
      return { status: 502, code: null }
    }
    send(res, 204, undefined, { 'Set-Cookie': clearRefreshCookie(), 'Cache-Control': 'no-store' })
    return { status: 204, code: null }
  }

  /*
   * M-15~M-18 소셜 탈퇴 재인증 (BE WithdrawalReauthController·docs SCRUM-27 §1·§4 기준의 응답 형태).
   * 제공자는 없다: authorizationUrl은 같은 origin의 mock 화면(/__mock-auth/reauth/authorize)이고 거기서 M-16의 결과를 고른다.
   */
  const reauthPath = `${basePath}/members/me/withdrawal-verifications`
  const reauthCookie = (name, value, path, maxAge) => `${name}=${value}; HttpOnly; SameSite=Lax; Path=${path}; Max-Age=${maxAge}`
  const tooMany = (res, instance, seconds) =>
    problem(res, 'TOO_MANY_REQUESTS', instance, { headers: { 'Retry-After': String(Math.max(1, Math.ceil(seconds))) } })

  function reauthSession(req) {
    const auth = authenticate(req)
    if (auth.code) return auth
    const sessionId = state.accessTokens.get(bearer(req)).sessionId
    return { sessionId, user: [...state.users.values()].find((u) => u.memberId === auth.memberId) }
  }

  async function handleReauthStart(req, res, instance, provider) {
    state.counters.reauthStart += 1
    const { code, sessionId, user } = reauthSession(req)
    if (code) return problem(res, code, instance)
    if (provider !== 'google' && provider !== 'naver') return problem(res, 'UNSUPPORTED_PROVIDER', instance)
    const control = state.queue.reauthStart.shift()
    if (control === 'reauth-429') return tooMany(res, instance, 30)
    if (control === 'reauth-unavailable' || !user.socialProviders?.includes(provider.toUpperCase())) {
      return problem(res, 'REAUTH_UNAVAILABLE', instance)
    }
    const attempt = randomBytes(18).toString('base64url')
    state.reauth.starts.set(attempt, { sessionId, provider })
    const origin = req.headers.origin ?? `http://${req.headers.host}`
    send(
      res,
      200,
      { authorizationUrl: `${origin}${CONTROL_PATH}/reauth/authorize?attempt=${attempt}` },
      { 'Set-Cookie': reauthCookie(REAUTH_STATE_COOKIE, attempt, CONTROL_PATH, 600) },
    )
    return { status: 200, code: null }
  }

  /** 가짜 제공자 화면: M-16이 돌려줄 결과를 고른다 */
  function handleReauthAuthorize(res, attempt) {
    const link = (result, text) =>
      `<p><a style="display:block;padding:16px;border:1px solid #333;border-radius:8px;text-align:center" href="${CONTROL_PATH}/reauth/callback?attempt=${encodeURIComponent(attempt)}&amp;result=${result}">${text}</a></p>`
    res.statusCode = 200
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.end(
      '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>mock 소셜 본인 확인</title><body style="font-family:sans-serif;margin:16px"><h1>mock 소셜 본인 확인</h1><p>실제 Google·네이버가 아닙니다.</p>' +
        link('SUCCESS', '확인 성공 (SUCCESS)') +
        link('NEED_EMAIL_CODE', '메일 확인 필요 (NEED_EMAIL_CODE)') +
        link('FAILED', '실패·취소 (FAILED)') +
        '</body></html>',
    )
  }

  /** M-16: 시작 쿠키와 attempt가 맞아야 확인 기록을 만든다. 고정 FE 경로로 status만 붙여 보낸다. */
  function handleReauthCallback(req, res, attempt, result) {
    const start = parseCookies(req.headers.cookie)[REAUTH_STATE_COOKIE] === attempt ? state.reauth.starts.get(attempt) : undefined
    if (start) state.reauth.starts.delete(attempt)
    const status = start && (result === 'SUCCESS' || result === 'NEED_EMAIL_CODE') ? result : 'FAILED'
    const cookies = [reauthCookie(REAUTH_STATE_COOKIE, '', CONTROL_PATH, 0)]
    if (status !== 'FAILED') {
      const pending = randomBytes(18).toString('base64url')
      state.reauth.pendings.set(pending, {
        sessionId: start.sessionId,
        needsCode: status === 'NEED_EMAIL_CODE',
        expiresAt: Date.now() + 600_000,
        codeExpiresAt: 0,
        resendAt: 0,
        failCount: 0,
      })
      cookies.push(reauthCookie(REAUTH_PENDING_COOKIE, pending, reauthPath, 600))
    }
    res.statusCode = 302
    res.setHeader('Set-Cookie', cookies)
    res.setHeader('Location', `/auth/oauth/reauth?status=${status}`)
    res.setHeader('Cache-Control', 'no-store')
    res.end()
  }

  function pendingOf(req) {
    const key = parseCookies(req.headers.cookie)[REAUTH_PENDING_COOKIE]
    const pending = key ? state.reauth.pendings.get(key) : undefined
    return pending && Date.now() < pending.expiresAt ? { key, pending } : {}
  }
  const plainObject = (body) => body !== null && typeof body === 'object' && !Array.isArray(body)

  async function handleReauthEmailCode(req, res, instance) {
    state.counters.reauthEmail += 1
    const body = await readJson(req)
    const { code, sessionId } = reauthSession(req)
    if (code) return problem(res, code, instance)
    if (!plainObject(body) || Object.keys(body).length) return problem(res, 'INVALID_INPUT', instance)
    const { pending } = pendingOf(req)
    if (!pending || pending.sessionId !== sessionId || !pending.needsCode) return problem(res, 'REAUTH_REQUIRED', instance)
    const control = state.queue.reauthEmail.shift()
    if (control === 'reauth-email-unavailable') return problem(res, 'REAUTH_UNAVAILABLE', instance)
    if (control === 'reauth-email-429') return tooMany(res, instance, 30)
    const wait = pending.resendAt - Date.now()
    if (wait > 0) return tooMany(res, instance, wait / 1000)
    Object.assign(pending, { codeExpiresAt: Date.now() + 300_000, resendAt: Date.now() + resetResendMs, failCount: 0 })
    send(res, 202, { expiresIn: 300 })
    return { status: 202, code: null }
  }

  async function handleReauthVerify(req, res, instance) {
    state.counters.reauthVerify += 1
    const body = await readJson(req)
    const { code, sessionId } = reauthSession(req)
    if (code) return problem(res, code, instance)
    const keys = plainObject(body) ? Object.keys(body) : null
    const withCode = keys?.length === 1 && typeof body.code === 'string' && /^[0-9]{6}$/.test(body.code)
    if (!keys || (keys.length && !withCode)) return problem(res, 'INVALID_INPUT', instance)
    const { key, pending } = pendingOf(req)
    const control = state.queue.reauthVerify.shift()
    if (control === 'reauth-required' || !pending) return problem(res, 'REAUTH_REQUIRED', instance)
    if (pending.sessionId !== sessionId) return problem(res, 'REAUTH_TOKEN_INVALID', instance)
    if (pending.needsCode !== withCode) return problem(res, 'EMAIL_CODE_INVALID', instance)
    if (withCode) {
      if (!pending.codeExpiresAt) return problem(res, 'EMAIL_CODE_INVALID', instance)
      if (pending.failCount >= RESET_MAX_FAILURES) return tooMany(res, instance, (pending.resendAt - Date.now()) / 1000)
      if (control === 'reauth-code-expired' || Date.now() >= pending.codeExpiresAt) return problem(res, 'EMAIL_CODE_EXPIRED', instance)
      if (body.code !== MOCK_REAUTH_CODE) {
        pending.failCount += 1
        if (pending.failCount >= RESET_MAX_FAILURES) return tooMany(res, instance, (pending.resendAt - Date.now()) / 1000)
        return problem(res, 'EMAIL_CODE_INVALID', instance)
      }
    }
    const reauthToken = randomBytes(32).toString('base64url')
    const expiresIn = control === 'reauth-short-proof' ? 10 : 300
    state.reauth.pendings.delete(key)
    state.reauth.proofs.set(hash(reauthToken), { sessionId, expiresAt: Date.now() + expiresIn * 1000 })
    send(res, 200, { reauthToken, expiresIn }, { 'Set-Cookie': reauthCookie(REAUTH_PENDING_COOKIE, '', reauthPath, 0) })
    return { status: 200, code: null }
  }

  /**
   * A-10~A-12 비밀번호 재설정 (BE PasswordResetController·Service·Store·AuthRateLimiter 기준). 쿠키·세션을 읽거나 바꾸지 않는다.
   * - A-10: 가입 여부와 무관하게 202 { expiresIn }(계정이 없으면 어떤 코드도 맞지 않는 코드를 저장). 같은 이메일은 재발급 간격(60초) 안에 429 + Retry-After.
   *   새로 발급하면 이전 코드는 무효(실패 횟수 0). 코드는 항상 MOCK_RESET_CODE다.
   * - A-11: 코드 형식 오류는 400 INVALID_INPUT(횟수에 넣지 않음). 만료는 RESET_CODE_EXPIRED, 틀림·없음은 RESET_CODE_INVALID이며
   *   실패가 5번째이면 코드를 지운다(그때도 응답은 RESET_CODE_INVALID). 맞으면 일회용 토큰(10분)을 만들고 코드를 지운다.
   * - A-12: 비밀번호 규칙 검사는 토큰을 쓰기 전에, 토큰은 먼저 소비한다(어떤 실패에도 되살리지 않는다). 성공은 204이며 그 회원의 모든 세션을 폐기한다.
   */
  async function handlePasswordResetCode(req, res, instance) {
    state.counters.pwresetCode += 1
    const body = await readJson(req)
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
    const control = state.queue.pwresetCode.shift()
    if (typeof input.email !== 'string' || !EMAIL_PATTERN.test(input.email.trim())) {
      return problem(res, 'INVALID_INPUT', instance, { errors: [{ field: 'email', message: '이메일 형식이 올바르지 않습니다.' }] })
    }
    if (control === 'pwreset-unavailable') return problem(res, 'PASSWORD_RESET_UNAVAILABLE', instance)
    if (control === 'pwreset-429') return problem(res, 'TOO_MANY_REQUESTS', instance, { headers: { 'Retry-After': '30' } })
    const email = input.email.trim().toLowerCase()
    const wait = (state.pwreset.resendUntil.get(email) ?? 0) - Date.now()
    if (wait > 0) {
      return problem(res, 'TOO_MANY_REQUESTS', instance, { headers: { 'Retry-After': String(Math.ceil(wait / 1000)) } })
    }
    const now = Date.now()
    state.pwreset.resendUntil.set(email, now + resetResendMs)
    state.pwreset.codes.set(email, { target: state.users.has(email), issuedAt: now, expiresAt: now + resetCodeTtlMs, failCount: 0 })
    send(res, 202, { expiresIn: Math.round(resetCodeTtlMs / 1000) })
    return { status: 202, code: null }
  }

  async function handlePasswordResetVerify(req, res, instance) {
    state.counters.pwresetVerify += 1
    const body = await readJson(req)
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
    const control = state.queue.pwresetVerify.shift()
    const errors = []
    if (typeof input.email !== 'string' || !EMAIL_PATTERN.test(input.email.trim())) errors.push({ field: 'email', message: '이메일 형식이 올바르지 않습니다.' })
    if (typeof input.code !== 'string' || !/^[0-9]{6}$/.test(input.code)) errors.push({ field: 'code', message: '인증 코드는 6자리 숫자입니다.' })
    if (errors.length) return problem(res, 'INVALID_INPUT', instance, { errors })
    const email = input.email.trim().toLowerCase()
    const entry = state.pwreset.codes.get(email)
    if (!entry) return problem(res, 'RESET_CODE_INVALID', instance)
    if (control === 'pwreset-expired' || Date.now() >= entry.expiresAt) return problem(res, 'RESET_CODE_EXPIRED', instance)
    if (!entry.target || input.code !== MOCK_RESET_CODE) {
      entry.failCount += 1
      if (entry.failCount >= RESET_MAX_FAILURES) state.pwreset.codes.delete(email)
      return problem(res, 'RESET_CODE_INVALID', instance)
    }
    state.pwreset.codes.delete(email)
    const resetToken = randomBytes(32).toString('base64url')
    state.pwreset.proofs.set(hash(resetToken), { email, expiresAt: Date.now() + resetProofTtlMs })
    send(res, 200, { resetToken, expiresIn: Math.round(resetProofTtlMs / 1000) })
    return { status: 200, code: null }
  }

  async function handlePasswordReset(req, res, instance) {
    state.counters.pwresetReset += 1
    const body = await readJson(req)
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
    const control = state.queue.pwresetReset.shift()
    const { resetToken, newPassword } = input
    if (typeof resetToken !== 'string' || resetToken.length === 0 || resetToken.length > 200) {
      return problem(res, 'INVALID_INPUT', instance, { errors: [{ field: 'resetToken', message: '재설정 토큰이 필요합니다.' }] })
    }
    if (typeof newPassword !== 'string' || [...newPassword].length < 10 || Buffer.byteLength(newPassword) > 72) {
      return problem(res, 'INVALID_INPUT', instance, { errors: [{ field: 'newPassword', message: '10자 이상 72바이트 이하' }] })
    }
    if (control === 'pwreset-503') return problem(res, 'AUTH_STATE_UNAVAILABLE', instance)
    // 증명을 먼저 소비한다. 어떤 실패에도 되살리지 않는다.
    const key = hash(resetToken)
    const proof = /^[A-Za-z0-9_-]{43}$/.test(resetToken) ? state.pwreset.proofs.get(key) : undefined
    state.pwreset.proofs.delete(key)
    if (!proof || Date.now() >= proof.expiresAt || control === 'pwreset-token-invalid') return problem(res, 'RESET_TOKEN_INVALID', instance)
    const user = state.users.get(proof.email)
    if (!user) return problem(res, 'RESET_TOKEN_INVALID', instance)
    // BE는 증명을 소비한 뒤 DB 단계(트랜잭션 시작·갱신)가 실패해도 AUTH_STATE_UNAVAILABLE을 준다. 비밀번호는 바뀌지 않았고 토큰은 이미 없다.
    if (control === 'pwreset-503-consumed') return problem(res, 'AUTH_STATE_UNAVAILABLE', instance)
    if (control === 'pwreset-unknown') return problem(res, 'PASSWORD_RESET_OUTCOME_UNKNOWN', instance)
    user.passwordHash = hash(newPassword)
    for (const session of state.sessions.values()) {
      if (session.memberId === user.memberId && !session.revoked) revoke(session, 'password-reset')
    }
    if (control === 'pwreset-unknown-committed') return problem(res, 'PASSWORD_RESET_OUTCOME_UNKNOWN', instance)
    send(res, 204, undefined, { 'Cache-Control': 'no-store' }) // 쿠키는 건드리지 않는다
    return { status: 204, code: null }
  }

  async function handleLogout(req, res, instance) {
    state.counters.logout += 1
    const rejected = cookieRequestRejected(req)
    if (rejected) return problem(res, rejected, instance)
    if (state.queue.logout.shift() === 'logout-503') return problem(res, 'AUTH_STATE_UNAVAILABLE', instance)
    const access = bearer(req)
    const accessInfo = access ? state.accessTokens.get(access) : undefined
    // 엄격한 서버 변형: 만료된 access를 보내면 거절한다 (FE는 refresh 쿠키만으로 다시 보내야 한다).
    if (accessInfo && accessInfo.expiresAt <= Date.now()) return problem(res, 'AUTH_TOKEN_EXPIRED', instance)
    const fromAccess = accessInfo?.sessionId
    const presented = parseCookies(req.headers.cookie)[REFRESH_COOKIE]
    const fromCookie = presented ? state.refreshIndex.get(hash(presented)) : undefined
    const session = state.sessions.get(fromAccess ?? fromCookie)
    if (session && !session.revoked) revoke(session, 'logged-out')
    // 이미 종료된 세션이어도 204와 쿠키 삭제
    send(res, 204, undefined, { 'Set-Cookie': clearRefreshCookie() })
    return { status: 204, code: null }
  }

  /**
   * 보호 요청의 Bearer 확인 (M-1과 같은 규칙). 다른 개발 mock(알림 등)도 이 함수로 회원을 정한다.
   * @returns {{ memberId: number } | { code: 'AUTH_UNAUTHORIZED' | 'AUTH_TOKEN_EXPIRED' }}
   */
  function authenticate(req) {
    const access = bearer(req)
    const info = access ? state.accessTokens.get(access) : undefined
    const session = info ? state.sessions.get(info.sessionId) : undefined
    if (!info || !session || session.revoked) return { code: 'AUTH_UNAUTHORIZED' }
    if (info.expiresAt <= Date.now()) return { code: 'AUTH_TOKEN_EXPIRED' }
    return { memberId: session.memberId }
  }

  function handleMe(req, res, instance) {
    state.counters.me += 1
    const auth = authenticate(req)
    if (auth.code) return problem(res, auth.code, instance)
    const session = { memberId: auth.memberId }
    const user = [...state.users.values()].find((u) => u.memberId === session.memberId)
    send(res, 200, {
      memberId: user.memberId,
      nickname: user.nickname,
      bio: null,
      profileImageUrl: null,
      postCount: 0,
      receivedLikeCount: 0,
      followingCount: 0,
      followerCount: 0,
      email: user.email,
      socialProviders: user.socialProviders ?? [],
      hasPassword: !user.socialProviders && user.passwordHash !== null,
      role: user.role ?? 'USER',
      createdAt: iso(user.createdAt),
      // EXP-subscription: 구독 mock을 함께 연결한 때만 등급을 더한다.
      ...(options.tierOf ? { tier: options.tierOf(user.memberId) } : {}),
    })
    return { status: 200, code: null }
  }

  async function handleAvailability(kind, value, res, instance) {
    if (kind === 'email') {
      if (!value || !EMAIL_PATTERN.test(value)) {
        return problem(res, 'INVALID_INPUT', instance, { errors: [{ field: 'email', message: '이메일 형식' }] })
      }
      if (value.toLowerCase() === LIMITED_EMAIL) return problem(res, 'TOO_MANY_REQUESTS', instance)
      await sleep(value.toLowerCase() === SLOW_EMAIL ? slowAvailabilityDelayMs : availabilityDelayMs)
      const taken = state.users.has(value.toLowerCase())
      send(res, 200, { available: !taken, reason: taken ? 'DUPLICATED' : null })
      return { status: 200, code: null }
    }
    if (!value || !NICKNAME_PATTERN.test(value)) {
      return problem(res, 'INVALID_INPUT', instance, { errors: [{ field: 'nickname', message: '닉네임 형식' }] })
    }
    await sleep(availabilityDelayMs)
    const taken = Boolean(findByNickname(value))
    send(res, 200, { available: !taken, reason: taken ? 'DUPLICATED' : null })
    return { status: 200, code: null }
  }

  async function handleSignup(req, res, instance) {
    const body = await readJson(req)
    if (!body || typeof body !== 'object') return problem(res, 'INVALID_INPUT', instance)
    const { email, password, nickname, agreements } = body
    const errors = []
    if (typeof email !== 'string' || !EMAIL_PATTERN.test(email)) errors.push({ field: 'email', message: '이메일 형식' })
    if (typeof nickname !== 'string' || !NICKNAME_PATTERN.test(nickname)) {
      errors.push({ field: 'nickname', message: '닉네임 형식' })
    }
    if (typeof password !== 'string' || [...password].length < 10) {
      errors.push({ field: 'password', message: '비밀번호 10자 이상' })
    }
    if (errors.length) return problem(res, 'INVALID_INPUT', instance, { errors })
    if (!agreements || agreements.terms !== true || agreements.privacy !== true) {
      return problem(res, 'TERMS_REQUIRED', instance)
    }
    const version = agreements.documentVersion ?? null
    if (version !== null && typeof version !== 'string') return problem(res, 'INVALID_INPUT', instance)
    if (version === null ? options.signupDocumentVersionRequired : version !== options.signupDocumentVersion) {
      return problem(res, 'TERMS_VERSION_MISMATCH', instance)
    }
    if (state.users.has(email.toLowerCase()) || email.toLowerCase() === RACE_EMAIL) {
      return problem(res, 'EMAIL_DUPLICATED', instance)
    }
    if (findByNickname(nickname) || nickname === RACE_NICKNAME) return problem(res, 'NICKNAME_DUPLICATED', instance)
    await sleep(availabilityDelayMs)
    const user = addUser({ email: email.trim(), password, nickname }, { seeded: false })
    send(
      res,
      201,
      { memberId: user.memberId, email: user.email, nickname: user.nickname, createdAt: iso(user.createdAt) },
      { Location: `${basePath}/members/${user.memberId}` },
    )
    return { status: 201, code: null }
  }

  /** 화면 확인용 상태. 토큰·쿠키·비밀번호 값은 포함하지 않는다. */
  function snapshot() {
    return {
      marker: AUTH_MOCK_MARKER,
      sessions: [...state.sessions.values()].map((s) => ({
        id: s.id,
        active: !s.revoked,
        endedBy: s.revoked,
        rotations: s.consumed.size,
      })),
      counters: { ...state.counters },
      queued: { ...state.queue },
      events: state.events.slice(-15),
      signedUpUsers: [...state.users.values()].filter((u) => !u.seeded).length,
      withdrawnMembers: state.withdrawnMembers.size,
    }
  }

  function control(action) {
    switch (action) {
      case 'expire-access':
        for (const info of state.accessTokens.values()) info.expiresAt = 0
        break
      case 'refresh-503':
      case 'refresh-503-proxy':
      case 'refresh-timeout':
      case 'refresh-slow':
        state.queue.refresh.push(action)
        break
      case 'logout-503':
        state.queue.logout.push(action)
        break
      case 'login-503':
        state.queue.login.push(action)
        break
      case 'password-503':
      case 'password-reauth':
      case 'password-unknown':
      case 'password-unknown-committed':
      case 'password-lost':
      case 'password-slow':
        state.queue.password.push(action)
        break
      case 'withdrawal-503':
      case 'withdrawal-429':
      case 'withdrawal-reauth':
      case 'withdrawal-lost':
      case 'withdrawal-token-invalid':
        state.queue.withdrawal.push(action)
        break
      case 'reauth-unavailable':
      case 'reauth-429':
        state.queue.reauthStart.push(action)
        break
      case 'reauth-email-unavailable':
      case 'reauth-email-429':
        state.queue.reauthEmail.push(action)
        break
      case 'reauth-code-expired':
      case 'reauth-required':
      case 'reauth-short-proof':
        state.queue.reauthVerify.push(action)
        break
      case 'pwreset-unavailable':
      case 'pwreset-429':
        state.queue.pwresetCode.push(action)
        break
      case 'pwreset-expired':
        state.queue.pwresetVerify.push(action)
        break
      case 'pwreset-token-invalid':
      case 'pwreset-503':
      case 'pwreset-503-consumed':
      case 'pwreset-unknown':
      case 'pwreset-unknown-committed':
        state.queue.pwresetReset.push(action)
        break
      case 'rotate-elsewhere':
        for (const s of state.sessions.values()) if (!s.revoked) rotate(s)
        break
      case 'revoke-all':
        for (const s of state.sessions.values()) if (!s.revoked) revoke(s, 'revoked-by-server')
        break
      case 'reset':
        reset()
        break
      default:
        return false
    }
    return true
  }

  /** connect 스타일 미들웨어 */
  async function handle(req, res, next) {
    const url = new URL(req.url ?? '/', 'http://mock.invalid')
    const { pathname } = url
    const method = (req.method ?? 'GET').toUpperCase()

    if (pathname === CONTROL_PATH || pathname.startsWith(`${CONTROL_PATH}/`)) {
      if (method === 'GET' && pathname === `${CONTROL_PATH}/state`) return send(res, 200, snapshot())
      if (method === 'POST' && pathname === `${CONTROL_PATH}/control`) {
        // 다른 사이트의 단순 POST로 mock 상태를 바꾸지 못하게 JSON·같은 Origin만 허용한다.
        const rejected = cookieRequestRejected(req)
        if (rejected) return send(res, 403, { error: rejected })
        const body = await readJson(req)
        const ok = control(body?.action)
        return send(res, ok ? 200 : 400, ok ? snapshot() : { error: 'unknown action', actions: CONTROL_ACTIONS })
      }
      if (method === 'GET' && pathname === `${CONTROL_PATH}/reauth/authorize`) {
        return handleReauthAuthorize(res, url.searchParams.get('attempt') ?? '')
      }
      if (method === 'GET' && pathname === `${CONTROL_PATH}/reauth/callback`) {
        return handleReauthCallback(req, res, url.searchParams.get('attempt') ?? '', url.searchParams.get('result'))
      }
      return send(res, 404, { error: 'not found' })
    }

    if (!pathname.startsWith(`${basePath}/`)) return next?.()
    const path = pathname.slice(basePath.length)
    let result = null
    try {
      if (method === 'POST' && path === '/auth/login') result = await handleLogin(req, res, pathname)
      else if (method === 'POST' && path === '/auth/refresh') result = await handleRefresh(req, res, pathname)
      else if (method === 'POST' && path === '/auth/logout') result = await handleLogout(req, res, pathname)
      else if (method === 'POST' && path === '/auth/password-reset/codes') result = await handlePasswordResetCode(req, res, pathname)
      else if (method === 'POST' && path === '/auth/password-reset/verifications') result = await handlePasswordResetVerify(req, res, pathname)
      else if (method === 'PATCH' && path === '/auth/password-reset') result = await handlePasswordReset(req, res, pathname)
      else if (method === 'GET' && path === '/members/me') result = handleMe(req, res, pathname)
      else if (method === 'PATCH' && path === '/members/me/password') result = await handlePasswordChange(req, res, pathname)
      else if (method === 'POST' && path === '/members/me/withdrawal') result = await handleWithdrawal(req, res, pathname)
      else if (method === 'POST' && /^\/auth\/oauth2\/[^/]+\/reauth$/.test(path)) {
        result = await handleReauthStart(req, res, pathname, path.split('/')[3])
      } else if (method === 'POST' && path === '/members/me/withdrawal-verifications') result = await handleReauthVerify(req, res, pathname)
      else if (method === 'POST' && path === '/members/me/withdrawal-verifications/email-codes') result = await handleReauthEmailCode(req, res, pathname)
      else if (method === 'GET' && path === '/members/email-availability') {
        result = await handleAvailability('email', url.searchParams.get('email'), res, pathname)
      } else if (method === 'GET' && path === '/members/nickname-availability') {
        result = await handleAvailability('nickname', url.searchParams.get('nickname'), res, pathname)
      } else if (method === 'POST' && path === '/members') result = await handleSignup(req, res, pathname)
      else return next?.()
    } finally {
      // 요청 기록에는 경로와 상태만 남긴다 (query의 이메일·닉네임, 본문, 토큰은 남기지 않는다).
      if (result) record(method, pathname, result.status, result.code)
    }
  }

  return {
    handle,
    control,
    snapshot,
    reset,
    authenticate,
    /** 이메일로 mock 회원 ID를 찾는다 (다른 개발 mock의 시드 데이터용). 없으면 null */
    memberIdOf: (email) => state.users.get(String(email).toLowerCase())?.memberId ?? null,
    basePath,
    marker: AUTH_MOCK_MARKER,
  }
}
