import { isAbortError, isApiError } from '../api/ApiError.js'

/**
 * 인증 세션 (API 명세 v2 §1 A-4·A-5·A-6, FE 재발급 기준안).
 *
 * - access token은 이 모듈의 클로저 변수에만 둔다. 상태(getState)·로그·브라우저 저장소·URL에는 넣지 않는다.
 * - refresh token은 HttpOnly 쿠키로만 오간다. JS는 읽지 않고 credentials: 'include'로만 전달한다.
 * - 한 탭: 진행 중인 재발급 Promise 하나를 공유한다.
 * - 같은 origin의 여러 탭: Web Locks(LOCK_NAME)로 재발급과 명시적 로그아웃을 직렬화한다.
 *   잠금을 기다린 뒤에는 세션 세대(generation)와 토큰을 다시 확인하고, 필요한 경우에만 요청한다.
 * - 세션 종료는 BroadcastChannel로 다른 탭에 알린다. 메시지에는 종류와 사유만 담고 토큰은 담지 않는다.
 * - Web Locks가 없으면 자동 재발급을 하지 않고 재로그인을 안내한다 (명세의 초기안).
 *
 * 재발급 결과 분류 (RefreshResult.outcome):
 *   ok           새 access token 저장
 *   terminated   401 (AUTH_UNAUTHORIZED·AUTH_REFRESH_REUSED 등) → 세션 종료, 다른 탭에 알림
 *   unavailable  503 problem+json AUTH_STATE_UNAVAILABLE → 세션 유지, 일시 장애 안내, 나중에 재시도 가능
 *                (팀 확인: 명세는 "회전을 시작하지 않았음을 보장하는 503"만 재시도 가능하다고 한다.
 *                 A-5가 원자적이라는 계약에 따라 서버가 직접 만든 AUTH_STATE_UNAVAILABLE 응답을 그 보장으로 본다.)
 *   uncertain    타임아웃·연결 끊김·코드 없는 503(프록시 등)·기타 응답 → 회전 여부를 알 수 없음.
 *                같은 쿠키로 자동 재시도하지 않고(재로그인 전까지 차단) 재로그인을 안내한다.
 *   locks-unavailable / blocked / superseded  요청하지 않음 (아래 참고)
 */

export const LOCK_NAME = 'agrihungry-auth-session'
export const CHANNEL_NAME = 'agrihungry-auth'
export const REFRESH_SAFE_503_CODE = 'AUTH_STATE_UNAVAILABLE'
const TERMINATING_CODES = new Set(['AUTH_UNAUTHORIZED', 'AUTH_REFRESH_REUSED'])

/** 토큰 응답 { accessToken, tokenType, expiresIn } 검증. 잘못된 형태면 null */
export function parseTokenResponse(body) {
  if (!body || typeof body !== 'object') return null
  const { accessToken, tokenType, expiresIn } = body
  if (typeof accessToken !== 'string' || accessToken.length === 0) return null
  if (typeof tokenType !== 'string' || tokenType.toLowerCase() !== 'bearer') return null
  if (typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0) return null
  return { accessToken, expiresIn }
}

/** A-5 실패를 결과 분류로 바꾼다. timedOut은 이 모듈이 건 제한 시간으로 취소된 경우 */
export function classifyRefreshFailure(error, { timedOut = false } = {}) {
  if (timedOut || isAbortError(error)) return { outcome: 'uncertain', cause: 'timeout' }
  if (!isApiError(error)) return { outcome: 'uncertain', cause: 'unknown' }
  if (error.kind === 'network') return { outcome: 'uncertain', cause: 'network' }
  if (error.kind === 'http' && error.status === 401) {
    return { outcome: 'terminated', cause: error.code === 'AUTH_REFRESH_REUSED' ? 'reused' : 'unauthorized' }
  }
  if (error.kind === 'http' && error.status === 503 && error.problem && error.code === REFRESH_SAFE_503_CODE) {
    return { outcome: 'unavailable', cause: 'unavailable' }
  }
  return { outcome: 'uncertain', cause: error.status === 503 ? 'unavailable-unknown' : 'unexpected' }
}

function defaultLocks() {
  return typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function'
    ? navigator.locks
    : null
}

function defaultChannel() {
  return typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL_NAME) : null
}

/**
 * @param {{
 *   authClient: ReturnType<typeof import('../api/httpClient.js').createHttpClient>,
 *   locks?: { request: Function } | null,
 *   channel?: { postMessage: Function, addEventListener: Function, removeEventListener?: Function, close?: Function } | null,
 *   refreshTimeoutMs?: number,
 *   logoutTimeoutMs?: number,
 *   now?: () => number,
 * }} options
 */
export function createAuthSession(options) {
  const {
    authClient,
    locks = defaultLocks(),
    channel = defaultChannel(),
    refreshTimeoutMs = 8000,
    logoutTimeoutMs = 8000,
    now = () => Date.now(),
  } = options

  let accessToken = null
  /** 로그인·세션 종료마다 증가. 이전 세대에서 시작한 재발급 결과는 버린다. */
  let generation = 0
  /** 회전 여부가 불명확한 실패 뒤에는 재로그인 전까지 자동 재발급을 막는다. */
  let refreshBlocked = false
  let refreshInflight = null
  let logoutInflight = null
  let loginInflight = null

  /** 화면에 노출하는 상태. 토큰 원문은 포함하지 않는다. */
  let state = Object.freeze({
    status: 'initializing', // 'initializing' | 'anonymous' | 'authenticated'
    busy: null, // null | 'refreshing' | 'logging-out' | 'logging-in'
    notice: null, // null | { kind, cause?, retry? }
    expiresAt: null, // access 만료 예정 시각(ms). 표시용
  })
  const listeners = new Set()

  function setState(patch) {
    state = Object.freeze({ ...state, ...patch })
    for (const listener of listeners) listener(state)
  }

  function updateBusy() {
    const busy = loginInflight ? 'logging-in' : logoutInflight ? 'logging-out' : refreshInflight ? 'refreshing' : null
    if (busy !== state.busy) setState({ busy })
  }

  function storeToken(token) {
    accessToken = token.accessToken
    setState({ status: 'authenticated', expiresAt: now() + token.expiresIn * 1000 })
  }

  /** 로컬 세션을 끝낸다. 재발급 대기 중인 작업은 세대 변경으로 무효화된다. */
  function endSession({ notice = null, broadcast = false, reason = 'ended' } = {}) {
    accessToken = null
    generation += 1
    setState({ status: 'anonymous', notice, expiresAt: null })
    if (broadcast) postMessage({ type: 'session-ended', reason })
  }

  /** 다른 탭에 알린다. 메시지에는 종류·사유만 담는다 (토큰 없음). */
  function postMessage(message) {
    if (!channel) return
    try {
      channel.postMessage(message)
    } catch {
      // 알림 실패는 이 탭의 상태 변경에 영향을 주지 않는다.
    }
  }

  function onChannelMessage(event) {
    const message = event?.data
    if (!message) return
    const hadSession = accessToken !== null || state.status === 'authenticated'
    if (message.type === 'session-ended') {
      endSession({
        notice: hadSession ? { kind: 'ended-elsewhere', cause: String(message.reason ?? 'ended') } : state.notice,
      })
    } else if (message.type === 'session-started') {
      // 다른 탭의 새 로그인으로 쿠키가 바뀌었다. 이전 세션 토큰·화면 상태를 이어 쓰지 않는다.
      if (hadSession) {
        endSession({ notice: { kind: 'replaced-elsewhere' } })
      } else if (locks && state.status !== 'initializing') {
        // 비로그인 탭은 새 쿠키로 세션을 가져온다 (잠금으로 직렬화). 차단 상태도 새 로그인으로 풀린다.
        refreshBlocked = false
        if (state.notice?.kind === 'startup-unknown' || state.notice?.kind === 'reauth-required') {
          setState({ notice: null })
        }
        refresh()
      }
    }
  }
  channel?.addEventListener?.('message', onChannelMessage)

  /** 잠금 안에서 실행. 잠금 자체를 얻지 못하면(SecurityError 등) fallback을 돌려준다 (거부하지 않음). */
  function withLock(task, fallback) {
    let started = false
    let request
    try {
      request = Promise.resolve(
        locks.request(LOCK_NAME, { mode: 'exclusive' }, () => {
          started = true
          return task()
        }),
      )
    } catch {
      return Promise.resolve(fallback)
    }
    return request.catch((error) => {
      if (started) throw error
      return fallback
    })
  }

  /**
   * staleToken: 만료 응답을 받은 요청이 사용한 토큰. 그 사이 토큰이 바뀌었으면 새 토큰으로 다시 보내면 되고,
   * 토큰이 지워졌으면(로그아웃·다른 탭 종료·이 탭 정보 지우기) 세션을 되살리지 않도록 재발급하지 않는다.
   */
  function staleResult(staleToken) {
    if (!staleToken || accessToken === staleToken) return null
    return accessToken ? { ok: true, outcome: 'ok', reused: true } : { ok: false, outcome: 'superseded' }
  }

  /** 제한 시간을 건 호출. 제한 시간이 지나면 요청을 취소하고 timedOut을 표시한다. */
  async function callWithTimeout(timeoutMs, call) {
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    try {
      return { ok: true, value: await call(controller.signal) }
    } catch (error) {
      return { ok: false, error, timedOut }
    } finally {
      clearTimeout(timer)
    }
  }

  async function performRefresh(gen, staleToken) {
    // 잠금을 얻은 뒤 다시 확인: 로그아웃·다른 탭의 종료·새 로그인으로 세대가 바뀌었으면 요청하지 않는다.
    if (gen !== generation) return { ok: false, outcome: 'superseded' }
    // 요청이 쓴 토큰이 이미 교체됐거나(다른 재발급·로그인) 지워졌다면(로그아웃·종료) 새로 요청하지 않는다.
    const stale = staleResult(staleToken)
    if (stale) return stale
    if (refreshBlocked) return { ok: false, outcome: 'blocked' }

    const result = await callWithTimeout(refreshTimeoutMs, (signal) =>
      authClient.post('/auth/refresh', {}, { credentials: 'include', signal }),
    )
    // 응답을 기다리는 사이 세션이 끝났거나 새로 로그인했다면 늦은 결과로 상태를 되살리지 않는다.
    if (gen !== generation) return { ok: false, outcome: 'superseded' }

    if (result.ok) {
      const token = parseTokenResponse(result.value)
      if (token) {
        storeToken(token)
        if (state.notice?.kind === 'refresh-unavailable') setState({ notice: null })
        return { ok: true, outcome: 'ok' }
      }
      // 200인데 토큰이 없으면 서버는 회전했을 수 있다 → 불명확으로 처리
      return applyFailure({ outcome: 'uncertain', cause: 'invalid-response' })
    }
    return applyFailure({ ...classifyRefreshFailure(result.error, { timedOut: result.timedOut }), error: result.error })
  }

  function applyFailure(failure) {
    const { outcome, cause } = failure
    if (outcome === 'terminated') {
      // 세션이 없던 탭(첫 로딩·비로그인)의 401 AUTH_UNAUTHORIZED는 쿠키가 없다는 뜻일 뿐이므로 조용히 처리한다.
      const silent = cause === 'unauthorized' && accessToken === null && state.status !== 'authenticated'
      endSession({
        notice: silent ? null : { kind: 'reauth-required', cause },
        broadcast: !silent,
        reason: cause,
      })
    } else if (outcome === 'unavailable') {
      // 세션(메모리 토큰)을 유지하고 일시 장애만 알린다.
      setState({
        status: state.status === 'initializing' ? 'anonymous' : state.status,
        notice: { kind: 'refresh-unavailable', cause, retry: 'refresh' },
      })
    } else {
      refreshBlocked = true
      // 첫 로딩에서는 로그인한 적 없는 방문자일 수도 있으므로 "다시 로그인" 대신 확인 실패만 알린다.
      const startup = state.status === 'initializing'
      endSession({ notice: { kind: startup ? 'startup-unknown' : 'reauth-required', cause } })
    }
    return { ok: false, ...failure }
  }

  /**
   * 공통 재발급 함수. 첫 로딩·AUTH_TOKEN_EXPIRED·사용자 재시도에서 호출한다.
   * @param {{ staleToken?: string|null }} [opts] staleToken: 만료 응답을 받은 요청이 사용한 토큰
   * @returns {Promise<{ ok: boolean, outcome: string, cause?: string }>}
   */
  function refresh({ staleToken = null } = {}) {
    const stale = staleResult(staleToken)
    if (stale) return Promise.resolve(stale)
    if (refreshInflight) return refreshInflight
    if (!locks) {
      // 탭 사이 직렬화를 보장할 수 없으므로 자동 재발급을 하지 않는다.
      endSession({ notice: { kind: 'reauth-required', cause: 'locks-unavailable' } })
      return Promise.resolve({ ok: false, outcome: 'locks-unavailable' })
    }
    const gen = generation
    refreshInflight = withLock(() => performRefresh(gen, staleToken), {
      ok: false,
      outcome: 'locks-unavailable',
    }).finally(() => {
      refreshInflight = null
      updateBusy()
    })
    updateBusy()
    return refreshInflight
  }

  /** 첫 로딩: 쿠키가 있으면 공통 재발급으로 세션을 복원한다. 쿠키가 없을 때의 401은 조용히 비로그인 처리 */
  async function initialize() {
    if (state.status !== 'initializing') return { ok: state.status === 'authenticated', outcome: 'skipped' }
    if (!locks) {
      // 자동 재발급을 하지 않는 환경: 안내 없이 비로그인으로 시작한다 (로그인은 가능).
      setState({ status: 'anonymous' })
      return { ok: false, outcome: 'locks-unavailable' }
    }
    const result = await refresh()
    if (state.status === 'initializing') setState({ status: 'anonymous' })
    return result
  }

  /**
   * A-4 로그인. 성공하면 access token을 메모리에 저장한다. 실패는 ApiError로 던진다.
   * 중복 호출은 진행 중인 요청을 공유한다. 비밀번호는 보관하지 않는다.
   */
  function login({ email, password }) {
    if (loginInflight) return loginInflight
    const performLogin = async () => {
      const body = await authClient.post('/auth/login', { email, password }, { credentials: 'include' })
      const token = parseTokenResponse(body)
      if (!token) throw new TypeError('Invalid token response')
      generation += 1 // 이전 세대의 재발급 결과가 새 로그인을 덮어쓰지 않게 한다
      refreshBlocked = false
      storeToken(token)
      setState({ notice: null })
      // 다른 탭: 이전 세션의 토큰을 버리고 새 쿠키로 다시 확인하게 한다 (토큰은 보내지 않음).
      postMessage({ type: 'session-started' })
      return { ok: true }
    }
    // 잠금 안에서 로그인해 다른 탭의 재발급(이전 쿠키)과 쿠키 갱신이 엇갈리지 않게 한다.
    loginInflight = (locks ? withLock(performLogin, undefined).then((r) => r ?? performLogin()) : performLogin()).finally(() => {
      loginInflight = null
      updateBusy()
    })
    updateBusy()
    return loginInflight
  }

  async function performLogout() {
    // A-6은 유효한 access 또는 refresh 쿠키로 세션을 확인한다(가안). 만료된 것으로 아는 access는 보내지 않는다.
    const token = accessToken && (state.expiresAt === null || state.expiresAt > now()) ? accessToken : null
    const send = (bearer) =>
      callWithTimeout(logoutTimeoutMs, (signal) =>
        authClient.post(
          '/auth/logout',
          {},
          { credentials: 'include', signal, headers: bearer ? { Authorization: `Bearer ${bearer}` } : undefined },
        ),
      )
    let result = await send(token)
    if (token && !result.ok && isApiError(result.error) && result.error.code === 'AUTH_TOKEN_EXPIRED') {
      // access가 막 만료됐다: 재발급(쿠키 회전) 없이 refresh 쿠키만으로 한 번 더 요청한다.
      result = await send(null)
    }
    const error = result.ok ? null : result.error
    const ended =
      result.ok || (isApiError(error) && error.kind === 'http' && error.status === 401 && TERMINATING_CODES.has(error.code))
    if (ended) {
      endSession({ notice: { kind: 'logged-out' }, broadcast: true, reason: 'logged-out' })
      return { ok: true }
    }
    // 서버 폐기를 확인하지 못했다. 로그인 상태를 유지하고 다시 시도할 수 있게 한다 (A-6은 이미 종료된 세션에도 204).
    const cause =
      result.timedOut || isAbortError(error) || (isApiError(error) && error.kind === 'network')
        ? 'uncertain'
        : isApiError(error) && error.status === 503
          ? 'unavailable'
          : 'unexpected'
    setState({ notice: { kind: 'logout-failed', cause, retry: 'logout' } })
    return { ok: false, cause }
  }

  /** A-6 명시적 로그아웃. Web Locks로 재발급과 직렬화한다. */
  function logout() {
    if (logoutInflight) return logoutInflight
    // 잠금을 얻지 못하는 환경에서는 잠금 없이 로그아웃한다 (자동 재발급도 하지 않으므로 겹칠 재발급이 없다).
    logoutInflight = (locks ? withLock(performLogout, null).then((r) => r ?? performLogout()) : performLogout()).finally(() => {
      logoutInflight = null
      updateBusy()
    })
    updateBusy()
    return logoutInflight
  }

  /**
   * 서버 폐기를 확인하지 못한 상태에서 사용자가 이 탭의 로그인 정보만 지우기로 선택한 경우.
   * 서버 세션은 만료 또는 다음 로그아웃 성공 전까지 남아 있을 수 있다.
   */
  function clearLocalSession() {
    endSession({ notice: { kind: 'local-cleared' } })
  }

  /** 일반 요청이 현재 토큰으로 401 AUTH_UNAUTHORIZED를 받으면 세션이 끝난 것으로 본다. */
  function handleUnauthorized(usedToken) {
    if (!usedToken || usedToken !== accessToken) return
    endSession({ notice: { kind: 'reauth-required', cause: 'unauthorized' }, broadcast: true, reason: 'unauthorized' })
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getAccessToken: () => accessToken,
    supportsLocks: Boolean(locks),
    initialize,
    login,
    refresh,
    logout,
    clearLocalSession,
    handleUnauthorized,
    dismissNotice: () => setState({ notice: null }),
    dispose() {
      channel?.removeEventListener?.('message', onChannelMessage)
      channel?.close?.()
      listeners.clear()
    },
  }
}
