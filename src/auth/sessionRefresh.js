import { callWithTimeout, classifyRefreshFailure, parseTokenResponse } from './sessionResponses.js'

/**
 * 공통 재발급(A-5)과 첫 로딩 흐름 (session.js 머리말). context는 createAuthSession이 넘긴다.
 * 외부 로그인 흐름의 함수는 이 흐름보다 나중에 context에 담기므로 호출 시점에 context에서 읽는다.
 */
export function createRefreshFlow(context) {
  const { shared, authClient, barrier, now, refreshTimeoutMs, LOCK_DENIED, setState, updateBusy, storeToken, endSession, postMessage, coordinationUnavailable, withLock, awaitingRestore } = context

  /**
   * staleToken: 만료 응답을 받은 요청이 사용한 토큰. 그 사이 같은 로그인의 토큰으로 바뀌었으면 새 토큰으로 다시 보내면 된다.
   * 토큰이 지워졌으면(로그아웃·다른 탭 종료·이 탭 정보 지우기) 세션을 되살리지 않도록 재발급하지 않고, 그 뒤 새 로그인의
   * 토큰이 있어도 이전 로그인의 요청을 그 토큰으로 다시 보내지 않는다.
   */
  function staleResult(staleToken) {
    if (!staleToken || shared.accessToken === staleToken) return null
    return shared.accessToken && shared.replacedTokens.has(staleToken)
      ? { ok: true, outcome: 'ok', reused: true }
      : { ok: false, outcome: 'superseded' }
  }

  /**
   * 토큰을 가진 탭의 재발급을 지금 쿠키(순번 seq)로 보낼 수 없으면 이전 세션을 끝내고 결과를 돌려준다. 보낼 수 있으면 null.
   * expectedSeq: 비밀번호 변경 알림 등으로 같은 로그인임을 이미 아는 순번. 새 세션을 끝낼 수 있으므로 다른 탭에는 알리지 않는다.
   */
  function rejectForeignCookie(seq, expectedSeq) {
    if (shared.accessToken === null) return null // 첫 로딩·로그인 알림: 지금 쿠키의 세션을 가져온다
    if (shared.sessionSeq === null || seq === null) {
      endSession({ notice: { kind: 'reauth-required', cause: 'storage-unavailable' } })
    } else if (seq !== shared.sessionSeq && seq !== expectedSeq && !barrier.onlyPasswordChanged(shared.sessionSeq, seq)) {
      endSession({ notice: { kind: 'replaced-elsewhere' } })
      shared.declinedSeq = seq
    } else {
      return null
    }
    return { ok: false, outcome: 'superseded' }
  }

  async function performRefresh(gen, staleToken, expectedSeq) {
    // 잠금을 얻은 뒤 다시 확인: 로그아웃·다른 탭의 종료·새 로그인으로 세대가 바뀌었으면 요청하지 않는다.
    if (gen !== shared.generation) return { ok: false, outcome: 'superseded' }
    // 요청이 쓴 토큰이 이미 교체됐거나(다른 재발급·로그인) 지워졌다면(로그아웃·종료) 새로 요청하지 않는다.
    const stale = staleResult(staleToken)
    if (stale) return stale
    if (shared.refreshBlocked) return { ok: false, outcome: 'blocked' }
    // 잠금 안에서 origin 전체의 표식을 확인한다. 잠금을 기다리는 동안 다른 탭이 불명확 결과를 남겼을 수 있다
    // (그 탭의 BroadcastChannel 알림보다 이 확인이 먼저일 수 있으므로 알림에 의존하지 않는다).
    const barrierState = barrier.read()
    if (barrierState !== 'clear') return applyBarrier(barrierState === 'unknown' ? 'barrier-unreadable' : 'uncertain-elsewhere')
    // 잠금 안이므로 지금 쿠키 저장소의 쿠키는 이 순번의 로그인(또는 그 회전) 것이다.
    const seqAtSend = barrier.readLoginSeq()
    // 토큰을 가진 탭: 알림이 아직 안 온 다른 탭의 새 로그인 쿠키로 재발급하지 않는다 (계정이 바뀌거나 그 쿠키를 회전시키지 않게).
    const foreign = rejectForeignCookie(seqAtSend, expectedSeq)
    if (foreign) return foreign
    // 특정 순번의 쿠키를 가져오려던 경우: 그 사이 다른 로그인이 있었으면 요청하지 않는다 (뒤따르는 알림이 처리).
    if (expectedSeq !== null && seqAtSend !== expectedSeq) return { ok: false, outcome: 'superseded' }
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
    if (gen !== shared.generation) return { ok: false, outcome: 'superseded' }
    if (!failure) {
      // 토큰 없이 쿠키의 세션을 가져온 탭: 로그아웃·종료 때의 안내는 더 이상 맞지 않는다.
      // 토큰을 가진 탭의 재발급은 '로그아웃 다시 시도' 같은 안내를 남긴다.
      const restored = shared.accessToken === null
      storeToken(token)
      shared.sessionSeq = seqAtSend
      shared.lostSeq = null
      shared.passwordUnknown = false // 재발급이 됐다면 인증 버전은 그대로다
      if (restored || shared.state.notice?.kind === 'refresh-unavailable') setState({ notice: null })
      return { ok: true, outcome: 'ok' }
    }
    return applyFailure(failure)
  }

  /** 표식(또는 표식을 쓸 수 없음) 때문에 요청하지 않은 경우. 세션이 있던 탭은 재로그인 안내, 첫 로딩은 확인 실패 안내 */
  function applyBarrier(cause, outcome = 'blocked') {
    if (shared.state.status === 'initializing') {
      endSession({ notice: { kind: 'startup-unknown', cause } })
    } else if (shared.accessToken !== null || shared.state.status === 'authenticated') {
      endSession({ notice: { kind: 'reauth-required', cause } })
    } else if (!shared.state.notice || awaitingRestore()) {
      // 비로그인 탭(다른 탭 로그인 알림이나 '다시 시도'로 시도한 경우 등): 새 세션을 가져올 수 없으니 재로그인을 안내한다.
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
    shared.refreshBlocked = true
    barrier.set(now())
    postMessage({ type: 'refresh-uncertain' })
  }

  function applyFailure(failure) {
    const { outcome, cause } = failure
    if (outcome === 'terminated') {
      // 세션이 없던 탭(첫 로딩·비로그인)의 401 AUTH_UNAUTHORIZED는 쿠키가 없다는 뜻일 뿐이므로 조용히 처리한다.
      const silent = cause === 'unauthorized' && shared.accessToken === null && shared.state.status !== 'authenticated'
      const shown = shared.passwordUnknown && cause === 'unauthorized' ? 'password-uncertain' : cause
      endSession({
        notice: silent ? null : { kind: 'reauth-required', cause: shown },
        broadcast: !silent,
        reason: cause,
      })
    } else if (outcome === 'unavailable') {
      // 세션(메모리 토큰)을 유지하고 일시 장애만 알린다. 토큰이 없는 탭(첫 로딩·복원 대기)은 유지할 세션이 없고
      // 쿠키의 세션이 있는지도 모르므로 'unconfirmed'로 구분한다: 화면은 로그인 유지가 아니라 '확인하지 못함 + 다시 시도'로 안내한다.
      setState({
        status: shared.state.status === 'initializing' ? 'anonymous' : shared.state.status,
        notice: { kind: 'refresh-unavailable', cause, retry: 'refresh', session: shared.accessToken !== null ? 'held' : 'unconfirmed' },
      })
    } else {
      // 첫 로딩에서는 로그인한 적 없는 방문자일 수도 있으므로 "다시 로그인" 대신 확인 실패만 알린다.
      const startup = shared.state.status === 'initializing'
      // 표식·차단·알림은 performRefresh가 잠금 안에서 이미 처리했다(markUncertain).
      endSession({ notice: { kind: startup ? 'startup-unknown' : 'reauth-required', cause } })
    }
    return { ok: false, ...failure }
  }

  /**
   * 공통 재발급 함수. 첫 로딩·AUTH_TOKEN_EXPIRED·사용자 재시도에서 호출한다.
   * @param {{ staleToken?: string|null, expectedSeq?: number|null }} [opts] staleToken: 만료 응답을 받은 요청이 사용한 토큰,
   *   expectedSeq: 이 로그인 순번의 쿠키일 때만 요청 (다른 탭의 비밀번호 변경을 따라갈 때)
   * @returns {Promise<{ ok: boolean, outcome: string, cause?: string }>}
   */
  function refresh({ staleToken = null, expectedSeq = null } = {}) {
    const stale = staleResult(staleToken)
    if (stale) return Promise.resolve(stale)
    if (shared.refreshInflight) return shared.refreshInflight
    // 503으로 대기 중인 외부 로그인의 '다시 시도'
    if (shared.externalRetry && shared.accessToken === null && expectedSeq === null) {
      const retry = shared.externalRetry
      return context.sendExternalLogin(() => context.performExternalLogin(retry.startedAt, retry))
    }
    const unavailable = coordinationUnavailable()
    if (unavailable) {
      // 탭 사이 직렬화·차단을 보장할 수 없으므로 자동 재발급을 하지 않는다.
      endSession({ notice: { kind: 'reauth-required', cause: unavailable } })
      return Promise.resolve({ ok: false, outcome: unavailable })
    }
    const gen = shared.generation
    shared.refreshInflight = withLock(() => performRefresh(gen, staleToken, expectedSeq))
      .then((result) => (result === LOCK_DENIED ? applyLockDenied(gen) : result))
      .finally(() => {
        shared.refreshInflight = null
        updateBusy()
      })
    updateBusy()
    return shared.refreshInflight
  }

  /** 재발급 잠금이 거부됨: 요청하지 않았다. 잠금 없는 환경과 같이 처리하고 이후에는 잠금을 다시 시도하지 않는다. */
  function applyLockDenied(gen) {
    const result = { ok: false, outcome: 'locks-unavailable' }
    if (gen !== shared.generation) return result // 그 사이 로그인·종료가 있었다면 그 상태를 덮지 않는다
    if (shared.state.status === 'initializing') setState({ status: 'anonymous' }) // 첫 로딩은 잠금 없는 환경처럼 안내 없이
    else endSession({ notice: { kind: 'reauth-required', cause: 'locks-unavailable' } })
    return result
  }

  /** 첫 로딩: 쿠키가 있으면 공통 재발급으로 세션을 복원한다. 쿠키가 없을 때의 401은 조용히 비로그인 처리 */
  async function initialize() {
    if (shared.state.status !== 'initializing') return { ok: shared.state.status === 'authenticated', outcome: 'skipped' }
    const unavailable = coordinationUnavailable()
    if (unavailable) {
      // 자동 재발급을 하지 않는 환경: 안내 없이 비로그인으로 시작한다 (로그인은 가능).
      setState({ status: 'anonymous' })
      return { ok: false, outcome: unavailable }
    }
    const result = await refresh()
    if (shared.state.status === 'initializing') setState({ status: 'anonymous' })
    return result
  }

  return { rejectForeignCookie, performRefresh, applyBarrier, markUncertain, refresh, applyLockDenied, initialize }
}
