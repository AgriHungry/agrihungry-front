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
 * - Web Locks가 없거나 잠금 요청이 거부되면(SecurityError 등) 자동 재발급을 하지 않고 재로그인을 안내한다 (명세의 초기안).
 * - 회전 여부 불명확 차단(refresh barrier): 같은 origin의 localStorage에 비밀이 아닌 표식(REFRESH_BARRIER_KEY,
 *   값은 {"v":1,"at":<ms>} 또는 요청 중 {"v":1,"at":<ms>,"pending":true}뿐)을 둔다. 재발급은 잠금을 얻은 뒤 표식을 다시 읽는다.
 *   A-5를 보내기 전에(잠금 안) 요청 중 표식을 먼저 쓰고 쓰기가 확인된 경우에만 보낸다. 쓰지 못하면 보내지 않는다(storage-unavailable).
 *   결과가 확정(성공·알아볼 수 있는 401·안전한 503)이면 잠금을 놓기 전에 그 표식을 지우고, 그 외(타임아웃·연결 끊김·코드 없는 401·503·잘못된 200·
 *   탭 종료 등)에는 남긴다 → 이미 잠금을 기다리던 다른 탭, 새로 연 탭, 새로고침한 탭도 소비됐을 수 있는 쿠키로 다시 요청하지 않는다.
 *   남은 표식은 잠금 안에서 성공한 명시적 로그인만 지운다. 읽을 수 없거나 알 수 없는 값, 지우기 실패도 차단으로 본다(fail closed).
 *   저장소를 쓸 수 없는 환경은 탭 사이 차단을 보장할 수 없으므로 Web Locks 미지원과 같이 자동 재발급을 하지 않는다.
 *
 * 재발급 결과 분류 (RefreshResult.outcome):
 *   ok           새 access token 저장
 *   terminated   401 problem+json AUTH_UNAUTHORIZED·AUTH_REFRESH_REUSED만 → 세션 종료, 다른 탭에 알림
 *   unavailable  503 problem+json AUTH_STATE_UNAVAILABLE → 세션 유지, 일시 장애 안내, 나중에 재시도 가능. 표식을 남기지 않는다.
 *                (팀 확인: 명세는 "회전을 시작하지 않았음을 보장하는 503"만 재시도 가능하다고 한다.
 *                 A-5가 원자적이라는 계약에 따라 서버가 직접 만든 AUTH_STATE_UNAVAILABLE 응답을 그 보장으로 본다. 가정이며 백엔드 확인 전)
 *   uncertain    타임아웃·연결 끊김·코드 없는(또는 A-5 계약 밖 code의) 401·503(게이트웨이·프록시 등)·기타 응답 → 회전 여부를 알 수 없음.
 *                (UX 비용: 게이트웨이가 쿠키 없는 첫 방문에도 code 없는 401을 준다면 그 방문자도 'startup-unknown' 안내를 보고
 *                 로그인 전까지 표식이 남는다. 명세대로 BE가 A-5에 problem+json code를 주면 생기지 않는다.)
 *                origin 전체 표식을 남기고, 같은 쿠키로 자동 재시도하지 않으며(재로그인 전까지 차단) 재로그인을 안내한다.
 *   blocked      표식(또는 이 탭의 차단) 때문에 요청하지 않음
 *   storage-unavailable  요청 중 표식을 쓰지 못해 요청하지 않음(또는 저장소 없음) → 재로그인 안내
 *   locks-unavailable / superseded  요청하지 않음 (아래 참고)
 */

export const LOCK_NAME = 'agrihungry-auth-session'
export const CHANNEL_NAME = 'agrihungry-auth'
export const REFRESH_SAFE_503_CODE = 'AUTH_STATE_UNAVAILABLE'
/** 회전 여부 불명확 표식의 localStorage 키. 값에 토큰·쿠키·계정·세션 식별자를 넣지 않는다. */
export const REFRESH_BARRIER_KEY = 'agrihungry-auth-refresh-barrier'
/**
 * 잠금 안의 로그인 순번(정수, 비밀 아님). session-started 알림에 함께 보내, 그 로그인 뒤의 쿠키로 이미 세션을 얻은 탭이
 * 늦게 도착한 알림 때문에 새 세션을 끝내지 않게 한다.
 */
export const LOGIN_SEQ_KEY = 'agrihungry-auth-login-seq'
const TERMINATING_CODES = new Set(['AUTH_UNAUTHORIZED', 'AUTH_REFRESH_REUSED'])
const LOCK_DENIED = Symbol('lock-denied')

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
  // 명세 v2 §1: A-5의 AUTH_UNAUTHORIZED·AUTH_REFRESH_REUSED만 세션 종료다. 서버가 직접 만든(problem+json의 code로 알아볼 수 있는)
  // 응답만 그 결과로 본다. code 없는 401(게이트웨이·프록시·HTML·빈 본문·잘못된 JSON 등)은 출처와 실제 회전 여부를 알 수 없고,
  // 명세는 "모든 HTTP 401 = 회전 없음"을 보장하지 않으므로 불명확으로 처리한다(표식 유지, 재로그인 전까지 자동 재발급 없음).
  if (error.kind === 'http' && error.status === 401 && error.problem && TERMINATING_CODES.has(error.code)) {
    return { outcome: 'terminated', cause: error.code === 'AUTH_REFRESH_REUSED' ? 'reused' : 'unauthorized' }
  }
  if (error.kind === 'http' && error.status === 503 && error.problem && error.code === REFRESH_SAFE_503_CODE) {
    return { outcome: 'unavailable', cause: 'unavailable' }
  }
  const cause = error.status === 503 ? 'unavailable-unknown' : error.status === 401 ? 'unauthorized-unknown' : 'unexpected'
  return { outcome: 'uncertain', cause }
}

function defaultLocks() {
  return typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function'
    ? navigator.locks
    : null
}

function defaultChannel() {
  return typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL_NAME) : null
}

function defaultStorage() {
  try {
    // 접근 자체가 SecurityError를 던질 수 있다 (사이트 데이터 차단 등).
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

/**
 * origin 전체의 재발급 차단 표식.
 * read(): 'clear' | 'pending' | 'set' | 'unknown'(읽기 실패 → 호출자가 차단으로 처리).
 * 'pending'은 어느 탭이 A-5를 보내는 중(또는 보낸 뒤 결과 없이 종료됨)이라는 뜻이다. 잠금 안의 확인에서는 'clear'가 아니면 모두 차단이다
 * (다른 버전·손상·교체된 값, 비정상 종료로 남은 요청 중 표식도 fail closed).
 * 시간으로 만료시키지 않는다: 남은 표식의 비용은 다시 로그인 한 번이고, 만료시키면 소비됐을 수 있는 쿠키를 다시 쓸 수 있다.
 */
export function createRefreshBarrier(storage) {
  let usable = false
  if (storage) {
    try {
      storage.getItem(REFRESH_BARRIER_KEY)
      usable = true
    } catch {
      usable = false
    }
  }
  return {
    usable,
    read() {
      if (!usable) return 'unknown'
      let raw
      try {
        raw = storage.getItem(REFRESH_BARRIER_KEY)
      } catch {
        return 'unknown'
      }
      if (raw === null) return 'clear'
      try {
        if (JSON.parse(raw)?.pending === true) return 'pending'
      } catch {
        // 형태가 다른 값은 차단 표식으로 본다.
      }
      return 'set'
    },
    /** 표식을 쓰고 다시 읽어 확인한다. 쓰기·확인 실패면 false */
    set(at, { pending = false } = {}) {
      if (!usable) return false
      try {
        storage.setItem(REFRESH_BARRIER_KEY, JSON.stringify(pending ? { v: 1, at, pending: true } : { v: 1, at }))
      } catch {
        return false
      }
      return this.read() === (pending ? 'pending' : 'set')
    },
    /** 표식을 지우고 다시 읽어 확인한다. 실패하면 false (표식이 남아 차단 = fail closed) */
    clear() {
      if (!usable) return false
      try {
        storage.removeItem(REFRESH_BARRIER_KEY)
      } catch {
        return false
      }
      return this.read() === 'clear'
    },
    /** 잠금 안에서 성공한 로그인 횟수(비밀 아님). 읽을 수 없거나 형태가 다르면 null */
    readLoginSeq() {
      if (!usable) return null
      try {
        const raw = storage.getItem(LOGIN_SEQ_KEY)
        if (raw === null) return 0
        const value = Number(raw)
        return Number.isSafeInteger(value) && value >= 0 ? value : null
      } catch {
        return null
      }
    },
    /** 잠금 안에서만 호출. 새 값, 실패하면 null */
    bumpLoginSeq() {
      const current = this.readLoginSeq()
      if (current === null) return null
      try {
        storage.setItem(LOGIN_SEQ_KEY, String(current + 1))
        return current + 1
      } catch {
        return null
      }
    },
  }
}

/**
 * @param {{
 *   authClient: ReturnType<typeof import('../api/httpClient.js').createHttpClient>,
 *   locks?: { request: Function } | null,
 *   channel?: { postMessage: Function, addEventListener: Function, removeEventListener?: Function, close?: Function } | null,
 *   storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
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
    storage = defaultStorage(),
    refreshTimeoutMs = 8000,
    logoutTimeoutMs = 8000,
    now = () => Date.now(),
  } = options

  let accessToken = null
  /** 로그인·세션 종료마다 증가. 이전 세대에서 시작한 재발급 결과는 버린다. */
  let generation = 0
  /** 회전 여부가 불명확한 실패 뒤에는 재로그인 전까지 자동 재발급을 막는다 (이 탭). 탭 사이는 barrier가 담당 */
  let refreshBlocked = false
  const barrier = createRefreshBarrier(storage)
  /** 잠금 요청이 거부된 적이 있으면(SecurityError 등) 이 탭은 더 이상 잠금·자동 재발급을 시도하지 않는다. */
  let lockDenied = false
  /** 현재 access token이 어느 로그인 순번(또는 그 뒤)의 쿠키에서 왔는지. 모르면 null */
  let sessionSeq = null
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
    sessionSeq = null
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

  /** 자동 재발급을 할 수 없는 이유. 가능하면 null */
  function coordinationUnavailable() {
    if (!locks || lockDenied) return 'locks-unavailable'
    if (!barrier.usable) return 'storage-unavailable'
    return null
  }

  function onChannelMessage(event) {
    const message = event?.data
    if (!message) return
    const hadSession = accessToken !== null || state.status === 'authenticated'
    if (message.type === 'session-ended') {
      endSession({
        notice: hadSession ? { kind: 'ended-elsewhere', cause: String(message.reason ?? 'ended') } : state.notice,
      })
    } else if (message.type === 'refresh-uncertain') {
      // 다른 탭의 재발급 결과가 불명확했다. 이 알림은 늦게 올 수 있으므로 표식을 다시 읽어,
      // 그 뒤의 새 로그인이 표식을 지웠거나(clear) 다른 탭이 지금 재발급 중이면(pending) 무시한다(새 세션을 끝내지 않음).
      // 실제 차단은 잠금 안의 확인이 담당한다.
      const current = barrier.read()
      if (current === 'clear' || current === 'pending') return
      if (hadSession) endSession({ notice: { kind: 'reauth-required', cause: 'uncertain-elsewhere' } })
    } else if (message.type === 'session-started') {
      // 다른 탭의 새 로그인으로 쿠키가 바뀌었다. 이전 세션 토큰·화면 상태를 이어 쓰지 않는다.
      // 단, 이 탭의 세션이 이미 그 로그인(또는 그 뒤)의 쿠키로 얻은 것이면 늦게 온 알림이므로 무시한다.
      const seq = Number.isSafeInteger(message.seq) ? message.seq : null
      if (hadSession && seq !== null && sessionSeq !== null && sessionSeq >= seq) return
      if (hadSession) {
        endSession({ notice: { kind: 'replaced-elsewhere' } })
      } else if (!coordinationUnavailable() && state.status !== 'initializing') {
        // 비로그인 탭은 새 쿠키로 세션을 가져온다 (잠금으로 직렬화). 이 탭의 차단도 새 로그인으로 풀린다.
        // 늦게 온 알림이어도 잠금 안에서 표식을 다시 확인하므로, 그 뒤의 불명확 결과를 무시하지 않는다.
        refreshBlocked = false
        if (state.notice?.kind === 'startup-unknown' || state.notice?.kind === 'reauth-required') {
          setState({ notice: null })
        }
        refresh()
      }
    }
  }
  channel?.addEventListener?.('message', onChannelMessage)

  /**
   * 잠금 안에서 실행. 잠금 자체를 얻지 못하면(SecurityError 등) LOCK_DENIED를 돌려주고 이 탭의 잠금 사용을 멈춘다.
   * task가 시작된 뒤의 오류는 그대로 던진다.
   */
  function withLock(task) {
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
      lockDenied = true
      return Promise.resolve(LOCK_DENIED)
    }
    return request.catch((error) => {
      if (started) throw error
      lockDenied = true
      return LOCK_DENIED
    })
  }

  /** 잠금을 쓸 수 있으면 잠금 안에서 locked를, 없거나 거부되면 direct를 실행한다. */
  function withLockOrDirect(locked, direct) {
    if (!locks || lockDenied) return direct()
    return withLock(locked).then((result) => (result === LOCK_DENIED ? direct() : result))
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
    // 잠금 안에서 origin 전체의 표식을 확인한다. 잠금을 기다리는 동안 다른 탭이 불명확 결과를 남겼을 수 있다
    // (그 탭의 BroadcastChannel 알림보다 이 확인이 먼저일 수 있으므로 알림에 의존하지 않는다).
    const barrierState = barrier.read()
    if (barrierState !== 'clear') return applyBarrier(barrierState === 'unknown' ? 'barrier-unreadable' : 'uncertain-elsewhere')
    // 잠금 안이므로 지금 쿠키 저장소의 쿠키는 이 순번의 로그인(또는 그 회전) 것이다.
    const seqAtSend = barrier.readLoginSeq()
    // 보내기 전에 요청 중 표식을 남긴다. 응답 유실·탭 종료로 결과를 모르게 되어도 다음에 잠금을 얻는 탭(대기 중·새 탭·새로고침)은
    // 이 표식을 보고 요청하지 않는다. 쓰기가 확인되지 않으면(용량 초과 등) 탭 사이 보호가 없으므로 보내지 않는다.
    if (!barrier.set(now(), { pending: true })) return applyBarrier('storage-unavailable', 'storage-unavailable')

    const result = await callWithTimeout(refreshTimeoutMs, (signal) =>
      authClient.post('/auth/refresh', {}, { credentials: 'include', signal }),
    )
    const token = result.ok ? parseTokenResponse(result.value) : null
    // 200인데 토큰이 없으면 서버는 회전했을 수 있다 → 불명확으로 처리
    const failure = result.ok
      ? token
        ? null
        : { outcome: 'uncertain', cause: 'invalid-response' }
      : { ...classifyRefreshFailure(result.error, { timedOut: result.timedOut }), error: result.error }
    // 아직 잠금 안: 결과가 확정(성공·401·안전한 503 가정)이면 이 요청의 표식을 지우고, 불명확이면 남긴다(세대와 관계없이).
    // 지우기에 실패하면 표식이 남아 이후 자동 재발급이 막힌다(fail closed). 이번 결과 처리는 그대로 한다.
    if (failure?.outcome === 'uncertain') markUncertain()
    else barrier.clear()

    // 응답을 기다리는 사이 세션이 끝났거나 새로 로그인했다면 늦은 결과로 상태를 되살리지 않는다.
    if (gen !== generation) return { ok: false, outcome: 'superseded' }
    if (!failure) {
      storeToken(token)
      sessionSeq = seqAtSend
      if (state.notice?.kind === 'refresh-unavailable') setState({ notice: null })
      return { ok: true, outcome: 'ok' }
    }
    return applyFailure(failure)
  }

  /** 표식(또는 표식을 쓸 수 없음) 때문에 요청하지 않은 경우. 세션이 있던 탭은 재로그인 안내, 첫 로딩은 확인 실패 안내 */
  function applyBarrier(cause, outcome = 'blocked') {
    if (state.status === 'initializing') {
      endSession({ notice: { kind: 'startup-unknown', cause } })
    } else if (accessToken !== null || state.status === 'authenticated') {
      endSession({ notice: { kind: 'reauth-required', cause } })
    } else if (!state.notice) {
      // 비로그인 탭(다른 탭 로그인 알림으로 시도한 경우 등): 새 세션을 가져올 수 없으니 재로그인을 안내한다.
      setState({ notice: { kind: 'reauth-required', cause } })
    }
    return { ok: false, outcome, cause }
  }

  /**
   * 회전 여부 불명확: 잠금을 놓기 전에(재발급 잠금 안에서 호출) 요청 중 표식을 불명확 표식으로 바꾼다.
   * 바꾸지 못해도 요청 전에 쓴 요청 중 표식이 남아 있으므로 다음에 잠금을 얻는 탭(대기 중·새 탭·새로고침)은 요청하지 않는다.
   * 다른 탭 알림은 이미 열린 탭의 화면을 맞추기 위한 보조 수단이다.
   */
  function markUncertain() {
    refreshBlocked = true
    barrier.set(now())
    postMessage({ type: 'refresh-uncertain' })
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
      // 첫 로딩에서는 로그인한 적 없는 방문자일 수도 있으므로 "다시 로그인" 대신 확인 실패만 알린다.
      const startup = state.status === 'initializing'
      // 표식·차단·알림은 performRefresh가 잠금 안에서 이미 처리했다(markUncertain).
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
    const unavailable = coordinationUnavailable()
    if (unavailable) {
      // 탭 사이 직렬화·차단을 보장할 수 없으므로 자동 재발급을 하지 않는다.
      endSession({ notice: { kind: 'reauth-required', cause: unavailable } })
      return Promise.resolve({ ok: false, outcome: unavailable })
    }
    const gen = generation
    refreshInflight = withLock(() => performRefresh(gen, staleToken))
      .then((result) => (result === LOCK_DENIED ? applyLockDenied(gen) : result))
      .finally(() => {
        refreshInflight = null
        updateBusy()
      })
    updateBusy()
    return refreshInflight
  }

  /** 재발급 잠금이 거부됨: 요청하지 않았다. 잠금 없는 환경과 같이 처리하고 이후에는 잠금을 다시 시도하지 않는다. */
  function applyLockDenied(gen) {
    const result = { ok: false, outcome: 'locks-unavailable' }
    if (gen !== generation) return result // 그 사이 로그인·종료가 있었다면 그 상태를 덮지 않는다
    if (state.status === 'initializing') setState({ status: 'anonymous' }) // 첫 로딩은 잠금 없는 환경처럼 안내 없이
    else endSession({ notice: { kind: 'reauth-required', cause: 'locks-unavailable' } })
    return result
  }

  /** 첫 로딩: 쿠키가 있으면 공통 재발급으로 세션을 복원한다. 쿠키가 없을 때의 401은 조용히 비로그인 처리 */
  async function initialize() {
    if (state.status !== 'initializing') return { ok: state.status === 'authenticated', outcome: 'skipped' }
    const unavailable = coordinationUnavailable()
    if (unavailable) {
      // 자동 재발급을 하지 않는 환경: 안내 없이 비로그인으로 시작한다 (로그인은 가능).
      setState({ status: 'anonymous' })
      return { ok: false, outcome: unavailable }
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
    const performLogin = async (serialized) => {
      const body = await authClient.post('/auth/login', { email, password }, { credentials: 'include' })
      const token = parseTokenResponse(body)
      if (!token) throw new TypeError('Invalid token response')
      generation += 1 // 이전 세대의 재발급 결과가 새 로그인을 덮어쓰지 않게 한다
      refreshBlocked = false
      // 새 쿠키를 받았으므로 불명확 표식을 지운다. 잠금 안(다른 탭의 재발급과 직렬화)에서만 지운다.
      // 잠금 없이 로그인했다면 표식을 남긴다: 이 탭은 어차피 자동 재발급을 하지 않고, 다른 탭은 fail closed.
      // 지우기에 실패하면 표식이 남아 자동 재발급이 막힌다 (fail closed, 다시 로그인 필요).
      if (serialized) barrier.clear()
      // 순번은 잠금 안에서만 올린다. 잠금 없는 로그인·쓰기 실패면 순번 없이 알린다 → 받은 탭은 이전 세션을 끝낸다(fail closed).
      const seq = serialized ? barrier.bumpLoginSeq() : null
      storeToken(token)
      sessionSeq = seq
      setState({ notice: null })
      // 다른 탭: 이전 세션의 토큰을 버리고 새 쿠키로 다시 확인하게 한다 (토큰은 보내지 않음).
      postMessage(seq === null ? { type: 'session-started' } : { type: 'session-started', seq })
      return { ok: true }
    }
    // 잠금 안에서 로그인해 다른 탭의 재발급(이전 쿠키)과 쿠키 갱신이 엇갈리지 않게 한다.
    // 잠금이 없거나 거부되면 잠금 없이 로그인한다 (로그인은 막지 않음). 그 탭은 자동 재발급을 하지 않는다.
    loginInflight = withLockOrDirect(
      () => performLogin(true),
      () => performLogin(false),
    ).finally(() => {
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
    // 잠금이 없거나 거부되면 잠금 없이 로그아웃한다. 그 탭은 자동 재발급을 하지 않으므로 탭 안에서 겹칠 재발급이 없다.
    // 로그아웃은 쿠키를 회전시키지 않으므로 표식을 바꾸지 않는다.
    logoutInflight = withLockOrDirect(performLogout, performLogout).finally(() => {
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
    /** 자동 재발급 가능 여부 (Web Locks 사용 가능·거부되지 않음, 차단 표식 저장소 사용 가능) */
    get supportsLocks() {
      return coordinationUnavailable() === null
    },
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
