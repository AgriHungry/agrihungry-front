import { START_LOCATION } from 'vue-router'
import { isLoginUnconfirmed } from './session.js'

/**
 * 라우터 인증 가드 (SCRUM-90). Vue 화면·DOM에 의존하지 않는다(vue-router의 START_LOCATION만 읽는다). 세션 모듈은 읽기만 한다(getState·subscribe).
 *
 * - 판단은 순수 함수(decideRouteAccess)가 한다: 목적지 라우트 + 세션 상태 → 통과 / 대기 / 이동.
 * - 로그인이 필요한 라우트는 meta.requiresAuth, 로그인한 사용자가 올 필요 없는 화면(로그인·가입)은 meta.guestOnly.
 * - 원래 주소는 쿼리 하나(redirect)로만 넘긴다. 같은 출처의 앱 내부 경로만 허용한다(safeRedirectTarget).
 * - 화면 안의 '로그인이 필요합니다' 분기는 그대로 둔다(가드가 놓치는 경우의 안전망).
 */

export const LOGIN_PATH = '/login'
export const REDIRECT_QUERY = 'redirect'
/** 로그인 뒤 돌아갈 곳으로 쓸 수 없는 경로(소문자, 끝 슬래시 없음). 콜백 주소 포함. */
const NEVER_REDIRECT_PATHS = new Set(['/login', '/signup', '/password-reset', '/auth/oauth/callback'])
const REDIRECT_MAX_LENGTH = 2048
/** 첫 로딩 복원을 기다리는 최대 시간. 재발급 제한(8초)과 잠금 대기를 넘기면 화면의 확인 중 표시에 맡긴다. */
export const SETTLE_TIMEOUT_MS = 20000

/**
 * 사용자가 직접 한 일이라 이동하지 않는 세션 종료 안내. 직접 로그아웃(logged-out)은 SCRUM-91부터 여기에 없다:
 * 보호된 화면에서 로그아웃하면 다른 탭과 같이 로그인 화면으로 간다(안내 '로그아웃했습니다.'는 이동 뒤에도 남는다).
 * 탈퇴(withdrawn)는 탈퇴 화면이 홈으로 보내고, 이 탭 정보 지우기(local-cleared)는 서버 폐기를 확인하지 못한 채 고른 대안이라 그대로 머문다.
 */
const STAY_NOTICES = new Set(['withdrawn', 'local-cleared'])

function pathKey(pathname) {
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  return trimmed.toLowerCase()
}

/**
 * 역슬래시, 제어문자·공백(탭·줄바꿈 포함), DEL·C1, 유니코드 줄 구분자, 눈에 보이지 않는 문자(폭 없는 공백·NBSP·방향 표시 등 형식 문자와 모든 공백류).
 * 브라우저마다 다르게 해석하거나, 사람이 보기에 다른 주소와 구분되지 않는다.
 */
const INVISIBLE_OR_CONTROL = /[\p{Cc}\p{Cf}\p{Z}\p{Cn}\p{Co}\p{Cs}\u115f\u1160\u3164\uffa0\u2800]/u
function hasUnsafeChar(text) {
  return text.includes(String.fromCharCode(92)) || INVISIBLE_OR_CONTROL.test(text)
}

/**
 * 경로의 `.`·`..` 구간(퍼센트 인코딩·여러 겹 인코딩, 인코딩된 `/`로 만든 구간 포함)이 있는지.
 * URL 해석이 걷어내기 전의 원문 경로로 본다(`/login/../x`는 해석되면 `/x`가 되어 검사를 빠져나간다).
 */
function hasDotSegment(value) {
  const path = value.split(/[?#]/, 1)[0]
  for (const raw of path.split('/')) {
    let segment = raw
    for (let i = 0; i < 4; i += 1) {
      if (segment.split('/').some((part) => part === '.' || part === '..')) return true
      let decoded
      try {
        decoded = decodeURIComponent(segment)
      } catch {
        return true // 해석할 수 없는 인코딩
      }
      if (decoded === segment) break
      segment = decoded
    }
  }
  return false
}

/**
 * redirect 쿼리 값 검사. 허용: `/`로 시작하는 같은 출처의 앱 내부 경로(경로·쿼리·해시).
 * 거부: 문자열이 아님(배열·없음), `//`·`/\`·역슬래시·제어문자·공백·보이지 않는 문자(폭 없는 공백·NBSP 등)가 있음, `.`·`..` 경로 구간(인코딩 포함), 너무 김,
 * 다른 출처로 풀림, /login·/signup·소셜 콜백(점 구간·대소문자·끝 슬래시·퍼센트 인코딩으로 가려도).
 * @returns {string | null} 검증된 값 또는 null(무시하고 기본 목적지로)
 */
export function safeRedirectTarget(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > REDIRECT_MAX_LENGTH) return null
  if (!value.startsWith('/') || value.startsWith('//')) return null
  // 역슬래시, 제어문자(탭·줄바꿈 포함), 공백, DEL, 유니코드 줄 구분자는 브라우저가 다르게 해석할 수 있다.
  if (hasUnsafeChar(value)) return null
  if (hasDotSegment(value)) return null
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
 * @param {{ replace?: boolean }} [options] replace: 이동이 이력 항목을 바꿔도 되는지(기본 true). 앱 안에서 링크를 눌러 막힌 경우는 false.
 * @returns {{ action: 'allow' } | { action: 'wait' } | { action: 'redirect', to: object, replace: boolean }}
 */
export function decideRouteAccess(to, state, { replace = true } = {}) {
  const meta = to?.meta ?? {}
  const status = state?.status
  if (meta.requiresAuth === true) {
    if (status === 'initializing') return { action: 'wait' } // 복원 결과가 정해질 때까지
    if (status === 'authenticated') return { action: 'allow' }
    // 복원을 확정하지 못함(503): 로그인 화면으로 단정하지 않고 화면의 LoginUnconfirmedState 안내가 보이게 한다.
    if (isLoginUnconfirmed(state)) return { action: 'allow' }
    return { action: 'redirect', to: loginLocation(to.fullPath ?? '/'), replace }
  }
  // 첫 로딩의 복원이 아직 끝나지 않았으면(initializing) 기다리지 않고 화면을 먼저 그린다. 복원이 로그인으로 끝나면
  // installAuthGuard가 그때 옮긴다(leaveGuestPageWhenSignedIn).
  if (meta.guestOnly === true && status === 'authenticated' && !state.notice) {
    // 세션 안내가 있으면(예: 로그아웃 재시도) 로그인 화면이 그 흐름을 보이도록 막지 않는다.
    return { action: 'redirect', to: redirectFromQuery(to.query) ?? '/', replace }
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
  if (notice && STAY_NOTICES.has(notice.kind)) return false // 탈퇴·이 탭 정보 지우기: 지금 화면에 머문다
  // 이 탭에서 비밀번호를 바꾼 경우: 비밀번호 변경 화면이 로그인으로 보낸다(원래 주소를 붙이지 않는다).
  if (notice?.kind === 'reauth-required' && notice.cause === 'password-changed') return false
  return true
}

/**
 * 지금 보호된 화면에 있고 세션이 끝났다면 로그인 화면으로 옮긴다(이력 항목을 바꾼다, 원래 주소를 redirect로 넘긴다).
 * 요청의 결과를 화면이 직접 처리하는 화면(비밀번호 변경·탈퇴)이 결과 처리를 마친 뒤에 부른다. 탈퇴·이 탭 정보 지우기 같은 안내(STAY)는 옮기지 않는다.
 * @returns {Promise<unknown> | null} 옮겼으면 이동 Promise
 */
export function leaveForLogin(router, state) {
  const route = router.currentRoute.value
  if (state?.status !== 'anonymous' || route.meta?.requiresAuth !== true) return null
  if (state.notice && STAY_NOTICES.has(state.notice.kind)) return null
  if (isLoginUnconfirmed(state)) return null
  return router.replace(loginLocation(route.fullPath)).catch(() => {})
}

/**
 * 라우터에 가드를 건다.
 * @param {import('vue-router').Router} router
 * @param {{
 *   session: { getState: Function, subscribe: Function },
 *   hasUnsavedInput?: () => boolean,
 *   hasPendingResult?: () => boolean,
 *   settleTimeoutMs?: number,
 *   onWaitChange?: (waiting: boolean) => void,
 * }} options
 *   hasUnsavedInput: 작성 중인 입력이 있는지(있으면 세션이 끝나도 옮기지 않는다).
 *   hasPendingResult: 화면이 자기 요청의 결과를 처리하는 중인지(그동안 세션 종료로 옮기지 않는다. 화면이 처리한 뒤 leaveForLogin으로 옮긴다).
 *   onWaitChange: 보호 주소 첫 진입에서 복원을 기다리는 동안 true(화면의 '확인 중' 표시용).
 * @returns {() => void} 세션 감시 해제
 */
export function installAuthGuard(
  router,
  { session, hasUnsavedInput = () => false, hasPendingResult = () => false, settleTimeoutMs = SETTLE_TIMEOUT_MS, onWaitChange = () => {} },
) {
  // 지금 진행 중인 이동의 목적지. 이동 중 세션이 끝나면 지금 화면(currentRoute)이 아니라 이 목적지를 기준으로 판단한다.
  let pending = null
  let guestEnteredWhileInitializing = null
  let disposed = false

  router.beforeEach(async (to, from) => {
    pending = to
    // 앱 안에서 링크를 눌러 가다가 막힌 경우는 이력을 덮어쓰지 않는다(뒤로 가기가 직전 화면으로 돌아온다).
    // 첫 진입(주소 직접 입력·새로고침)은 이력 항목이 이 주소 하나뿐이라 vue-router가 알아서 바꾼다.
    const options = { replace: from === START_LOCATION }
    let decision = decideRouteAccess(to, session.getState(), options)
    if (decision.action === 'wait') {
      onWaitChange(true)
      let settled
      try {
        settled = await waitForSessionSettled(session, { timeoutMs: settleTimeoutMs })
      } finally {
        onWaitChange(false)
      }
      // 시간 제한까지 정해지지 않으면 막지 않는다: 화면이 '로그인 상태를 확인하는 중' 안전망을 보인다.
      decision = settled.status === 'initializing' ? { action: 'allow' } : decideRouteAccess(to, settled, options)
    }
    if (decision.action === 'redirect') {
      // 문자열 주소(검증된 redirect)는 쿼리 배열·해시까지 그대로 위치 객체로 푼다.
      const { path, query, hash } = typeof decision.to === 'string' ? router.resolve(decision.to) : decision.to
      // replace 키는 바꿔야 할 때만 둔다: 없으면 vue-router가 원래 이동의 push/replace를 그대로 이어 간다.
      return decision.replace ? { path, query, hash, replace: true } : { path, query, hash }
    }
    if (to.meta?.guestOnly === true && session.getState().status === 'initializing') guestEnteredWhileInitializing = to.fullPath
    return true
  })

  // 로그인·가입 화면은 복원을 기다리지 않고 먼저 그린다. 복원이 끝나기 전에 도착했다가 복원이 로그인으로 끝났다면 옮긴다.
  function leaveGuestPageWhenSignedIn() {
    const route = router.currentRoute.value
    const state = session.getState()
    if (route.meta?.guestOnly !== true || state.status !== 'authenticated' || state.notice) return
    if (hasUnsavedInput()) return // 가입 폼에 입력 중이던 내용이 있으면 옮기지 않는다
    router.replace(redirectFromQuery(route.query) ?? '/').catch(() => {})
  }

  router.afterEach((to, from, failure) => {
    if (pending === to || pending?.fullPath === to.fullPath) pending = null
    if (failure) return
    // 이동 중에 세션이 바뀌어 보호된 화면에 비로그인으로 도착한 경우, 또는 복원 전에 로그인 화면에 도착했다가 복원이 끝난 경우
    if (to.meta?.requiresAuth === true) {
      const decision = decideRouteAccess(to, session.getState())
      if (decision.action === 'redirect') {
        const { path, query } = typeof decision.to === 'string' ? router.resolve(decision.to) : decision.to
        router.replace({ path, query }).catch(() => {})
      }
    } else if (to.meta?.guestOnly === true && guestEnteredWhileInitializing === to.fullPath) {
      guestEnteredWhileInitializing = null
      leaveGuestPageWhenSignedIn()
    }
  })
  router.onError(() => {
    pending = null
  })

  let previous = session.getState()
  const unsubscribe = session.subscribe((next) => {
    const before = previous
    previous = next
    if (disposed) return
    if (before?.status === 'initializing' && next?.status === 'authenticated') leaveGuestPageWhenSignedIn()
    // 이동이 진행 중이면 목적지 기준으로 판단한다: 공개 화면으로 가는 중이면 끌어오지 않는다. 보호된 목적지는 도착 뒤(afterEach) 다시 본다.
    const route = pending ?? router.currentRoute.value
    if (pending && pending.meta?.requiresAuth === true) return
    if (!shouldLeaveOnSessionEnd(before, next, route)) return
    // 화면이 자기 요청의 결과를 처리하는 중이면 끼어들지 않는다(그 화면이 처리한 뒤 leaveForLogin으로 옮긴다).
    if (hasPendingResult()) return
    // 작성 중인 입력이 있으면 이동하지 않는다: 화면 안 안내와 세션 안내(로그인 링크)가 남고 입력은 메모리에 그대로 있다.
    if (hasUnsavedInput()) return
    router.replace({ ...loginLocation(route.fullPath) }).catch(() => {})
  })
  return () => {
    disposed = true
    unsubscribe()
  }
}
