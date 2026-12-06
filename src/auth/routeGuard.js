import { isLoginUnconfirmed } from './session.js'

/**
 * 라우터 인증 가드 (SCRUM-90). Vue·DOM에 의존하지 않는다. 세션 모듈은 읽기만 한다(getState·subscribe).
 *
 * - 판단은 순수 함수(decideRouteAccess)가 한다: 목적지 라우트 + 세션 상태 → 통과 / 대기 / 이동.
 * - 로그인이 필요한 라우트는 meta.requiresAuth, 로그인한 사용자가 올 필요 없는 화면(로그인·가입)은 meta.guestOnly.
 * - 원래 주소는 쿼리 하나(redirect)로만 넘긴다. 같은 출처의 앱 내부 경로만 허용한다(safeRedirectTarget).
 * - 화면 안의 '로그인이 필요합니다' 분기는 그대로 둔다(가드가 놓치는 경우의 안전망).
 */

export const LOGIN_PATH = '/login'
export const REDIRECT_QUERY = 'redirect'
/** 로그인 뒤 돌아갈 곳으로 쓸 수 없는 경로(소문자, 끝 슬래시 없음). 콜백 주소 포함. */
const NEVER_REDIRECT_PATHS = new Set(['/login', '/signup', '/auth/oauth/callback'])
const REDIRECT_MAX_LENGTH = 2048
/** 첫 로딩 복원을 기다리는 최대 시간. 재발급 제한(8초)과 잠금 대기를 넘기면 화면의 확인 중 표시에 맡긴다. */
export const SETTLE_TIMEOUT_MS = 20000

/** 사용자가 직접 한 일이라 이동하지 않는 세션 종료 안내 */
const STAY_NOTICES = new Set(['logged-out', 'withdrawn', 'local-cleared'])

function pathKey(pathname) {
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  return trimmed.toLowerCase()
}

/** 역슬래시, 제어문자·공백(탭·줄바꿈 포함), DEL·C1, 유니코드 줄 구분자: 브라우저마다 다르게 해석할 수 있다. */
function hasUnsafeChar(text) {
  for (const ch of text) {
    const code = ch.codePointAt(0)
    if (ch === String.fromCharCode(92) || code <= 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) return true
  }
  return false
}

/**
 * redirect 쿼리 값 검사. 허용: `/`로 시작하는 같은 출처의 앱 내부 경로(경로·쿼리·해시).
 * 거부: 문자열이 아님(배열·없음), `//`·`/\`·역슬래시·제어문자·공백이 있음, 너무 김,
 * 다른 출처로 풀림, /login·/signup·소셜 콜백(점 구간·대소문자·끝 슬래시·퍼센트 인코딩으로 가려도).
 * @returns {string | null} 검증된 값 또는 null(무시하고 기본 목적지로)
 */
export function safeRedirectTarget(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > REDIRECT_MAX_LENGTH) return null
  if (!value.startsWith('/') || value.startsWith('//')) return null
  // 역슬래시, 제어문자(탭·줄바꿈 포함), 공백, DEL, 유니코드 줄 구분자는 브라우저가 다르게 해석할 수 있다.
  if (hasUnsafeChar(value)) return null
  let parsed
  try {
    parsed = new URL(value, 'http://agrihungry.invalid')
  } catch {
    return null
  }
  if (parsed.origin !== 'http://agrihungry.invalid') return null
  const candidates = [parsed.pathname]
  try {
    let decoded = parsed.pathname
    for (let i = 0; i < 3; i += 1) {
      decoded = decodeURIComponent(decoded)
      candidates.push(decoded)
    }
  } catch {
    return null // 해석할 수 없는 퍼센트 인코딩
  }
  for (const candidate of candidates) {
    if (/[\\\u0000-\u001f]/.test(candidate) || candidate.startsWith('//')) return null
    const normalized = new URL(candidate, 'http://agrihungry.invalid').pathname
    if (NEVER_REDIRECT_PATHS.has(pathKey(normalized))) return null
  }
  return value
}

/** 주소 query의 redirect(문자열 하나일 때만) → 검증된 값 또는 null */
export function redirectFromQuery(query) {
  return safeRedirectTarget(query?.[REDIRECT_QUERY])
}

/** 로그인 화면으로 보내는 위치. 원래 주소가 안전하지 않으면 redirect 없이 보낸다. */
export function loginLocation(fullPath) {
  const target = safeRedirectTarget(fullPath)
  return target ? { path: LOGIN_PATH, query: { [REDIRECT_QUERY]: target } } : { path: LOGIN_PATH }
}

/**
 * 가드 판단.
 * @param {{ fullPath?: string, query?: object, meta?: { requiresAuth?: boolean, guestOnly?: boolean } }} to 목적지 라우트
 * @param {{ status?: string, notice?: object | null } | null | undefined} state 세션 getState()
 * @returns {{ action: 'allow' } | { action: 'wait' } | { action: 'redirect', to: object, replace: true }}
 */
export function decideRouteAccess(to, state) {
  const meta = to?.meta ?? {}
  const status = state?.status
  if (meta.requiresAuth === true) {
    if (status === 'initializing') return { action: 'wait' } // 복원 결과가 정해질 때까지
    if (status === 'authenticated') return { action: 'allow' }
    // 복원을 확정하지 못함(503): 로그인 화면으로 단정하지 않고 화면의 LoginUnconfirmedState 안내가 보이게 한다.
    if (isLoginUnconfirmed(state)) return { action: 'allow' }
    return { action: 'redirect', to: loginLocation(to.fullPath ?? '/'), replace: true }
  }
  if (meta.guestOnly === true && status === 'authenticated' && !state.notice) {
    // 세션 안내가 있으면(예: 로그아웃 재시도) 로그인 화면이 그 흐름을 보이도록 막지 않는다.
    return { action: 'redirect', to: redirectFromQuery(to.query) ?? '/', replace: true }
  }
  return { action: 'allow' }
}

/** 세션이 initializing을 벗어날 때까지(또는 시간 제한까지) 기다린다. 반환: 그때의 상태 */
export function waitForSessionSettled(session, { timeoutMs = SETTLE_TIMEOUT_MS } = {}) {
  const current = session.getState()
  if (current.status !== 'initializing') return Promise.resolve(current)
  return new Promise((resolve) => {
    let timer = null
    let unsubscribe = () => {}
    const done = () => {
      clearTimeout(timer)
      unsubscribe()
      resolve(session.getState())
    }
    unsubscribe = session.subscribe((next) => {
      if (next.status !== 'initializing') done()
    })
    timer = setTimeout(done, timeoutMs)
    // subscribe 사이에 이미 바뀌었을 수 있다.
    if (session.getState().status !== 'initializing') done()
  })
}

/** 보호된 화면에 있던 중 세션이 끝났을 때 로그인 화면으로 보낼지 */
export function shouldLeaveOnSessionEnd(previous, next, route) {
  if (previous?.status !== 'authenticated' || next?.status !== 'anonymous') return false
  if (route?.meta?.requiresAuth !== true) return false
  const notice = next.notice
  if (notice && STAY_NOTICES.has(notice.kind)) return false // 직접 로그아웃·탈퇴·이 탭 정보 지우기: 지금 화면에 머문다
  // 이 탭에서 비밀번호를 바꾼 경우: 비밀번호 변경 화면이 로그인으로 보낸다(원래 주소를 붙이지 않는다).
  if (notice?.kind === 'reauth-required' && notice.cause === 'password-changed') return false
  return true
}

/**
 * 라우터에 가드를 건다.
 * @param {import('vue-router').Router} router
 * @param {{ session: { getState: Function, subscribe: Function }, hasUnsavedInput?: () => boolean, settleTimeoutMs?: number }} options
 * @returns {() => void} 세션 감시 해제
 */
export function installAuthGuard(router, { session, hasUnsavedInput = () => false, settleTimeoutMs = SETTLE_TIMEOUT_MS }) {
  router.beforeEach(async (to) => {
    let decision = decideRouteAccess(to, session.getState())
    if (decision.action === 'wait') {
      const settled = await waitForSessionSettled(session, { timeoutMs: settleTimeoutMs })
      // 시간 제한까지 정해지지 않으면 막지 않는다: 화면이 '로그인 상태를 확인하는 중' 안전망을 보인다.
      decision = settled.status === 'initializing' ? { action: 'allow' } : decideRouteAccess(to, settled)
    }
    if (decision.action === 'redirect') {
      // 문자열 주소(검증된 redirect)는 쿼리 배열·해시까지 그대로 위치 객체로 푼다.
      const { path, query, hash } = typeof decision.to === 'string' ? router.resolve(decision.to) : decision.to
      return { path, query, hash, replace: true }
    }
    return true
  })

  let previous = session.getState()
  return session.subscribe((next) => {
    const before = previous
    previous = next
    const route = router.currentRoute.value
    if (!shouldLeaveOnSessionEnd(before, next, route)) return
    // 작성 중인 입력이 있으면 이동하지 않는다: 화면 안 안내와 세션 안내(로그인 링크)가 남고 입력은 메모리에 그대로 있다.
    if (hasUnsavedInput()) return
    router.replace({ ...loginLocation(route.fullPath) }).catch(() => {})
  })
}
