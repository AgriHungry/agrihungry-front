import { callWithTimeout, classifyRefreshFailure, parseTokenResponse, writtenBefore } from './sessionResponses.js'

/** 외부 로그인 완료 흐름 (session.js 머리말). context는 createAuthSession이 넘긴다. 재발급 흐름이 먼저 담겨 있어야 한다. */
export function createExternalLoginFlow(context) {
  const { shared, authClient, barrier, now, refreshTimeoutMs, LOCK_DENIED, setState, updateBusy, endSession, postMessage, coordinationUnavailable, withLock, adoptLogin, rejectForeignCookie, performRefresh, applyBarrier, markUncertain, applyLockDenied } = context

  /** 토큰이 없는 탭의 외부 로그인이 실패했다. 첫 로딩 상태를 끝내고, 결과 불명확일 때만 안내를 남긴다. */
  function settleExternalFailure(result) {
    shared.externalRetry = null
    if (shared.accessToken === null) {
      const notice = result.outcome === 'uncertain' ? { kind: 'startup-unknown', cause: result.cause } : null
      setState({ status: 'anonymous', notice, expiresAt: null })
    }
    return result
  }

  /** 안전한 503: 재발급의 일시 장애와 같은 안내를 남기고, refresh()가 같은 외부 로그인 완료를 다시 하도록 대기한다. */
  function awaitExternalRetry(startedAt, result) {
    shared.externalRetry = { startedAt, seq: barrier.readLoginSeq() }
    setState({
      status: 'anonymous',
      notice: { kind: 'refresh-unavailable', cause: result.cause, retry: 'refresh', session: 'unconfirmed' },
      expiresAt: null,
    })
    return result
  }

  /** 잠금 안에서 실행. 서버가 바꾼 refresh 쿠키로 A-5를 한 번 보낸다. retry: 503 뒤의 다시 시도면 그 대기 항목 */
  async function performExternalLogin(startedAt, retry = null) {
    if (retry) {
      // 잠금을 기다리는 사이 대기가 끝났으면(새 로그인·세션 종료) 보내지 않는다.
      if (shared.externalRetry !== retry) return { ok: false, outcome: 'superseded' }
      // 알림이 아직 안 온 다른 탭의 새 로그인: 그 쿠키는 기존 재발급 규칙으로만 가져온다.
      if (barrier.readLoginSeq() !== retry.seq) {
        shared.externalRetry = null
        return performRefresh(shared.generation, null, null)
      }
    }
    const previous = barrier.snapshot()
    if (!previous) return settleExternalFailure({ ok: false, outcome: 'blocked', cause: 'barrier-unreadable' })
    // 시작 전의 표식은 교체되기 전 쿠키의 것이므로 차단 사유가 아니다. 그 밖의 표식은 기존 규칙대로 차단한다.
    if (previous.raw !== null && !writtenBefore(previous.raw, startedAt)) {
      shared.externalRetry = null
      return applyBarrier('uncertain-elsewhere')
    }
    if (!barrier.set(now(), { pending: true })) return settleExternalFailure({ ok: false, outcome: 'storage-unavailable' })
    const result = await callWithTimeout(refreshTimeoutMs, (signal) =>
      authClient.post('/auth/refresh', {}, { credentials: 'include', signal }),
    )
    const token = result.ok ? parseTokenResponse(result.value) : null
    if (token) {
      adoptLogin(token, true)
      return { ok: true, outcome: 'ok' }
    }
    const failure = result.ok
      ? { outcome: 'uncertain', cause: 'invalid-response' }
      : classifyRefreshFailure(result.error, { timedOut: result.timedOut })
    if (failure.outcome === 'uncertain') markUncertain()
    else barrier.restore(previous) // 실패하면 요청 중 표식이 남아 다시 시도도 차단된다 (fail closed)
    if (failure.outcome === 'unavailable') return awaitExternalRetry(startedAt, { ok: false, ...failure })
    return settleExternalFailure({ ok: false, ...failure })
  }

  /**
   * 잠금 안에서 실행. 기다린 재발급이 새 쿠키의 토큰을 이미 얻었다: A-5를 다시 보내지 않고 로그인 완료 처리만 한다.
   * 표식은 그 재발급이 지웠고, 그 뒤에 생긴 표식은 지금 쿠키에 대한 것이므로 건드리지 않는다.
   */
  function promoteRestoredLogin(gen) {
    if (gen !== shared.generation || shared.accessToken === null) return { ok: false, outcome: 'superseded' }
    const current = barrier.readLoginSeq()
    // 그 재발급 뒤에 다른 로그인이 있었으면 이 토큰의 세션을 끝낸다 (순번을 올려 그 로그인의 탭을 끝내지 않는다).
    const foreign = rejectForeignCookie(current, null)
    if (foreign) return foreign
    const seq = barrier.bumpLoginSeq()
    shared.sessionSeq = seq
    shared.declinedSeq = null
    setState({ notice: null })
    postMessage(seq === null ? { type: 'session-started' } : { type: 'session-started', seq })
    return { ok: true, outcome: 'ok' }
  }

  /** 외부 로그인의 A-5를 잠금 안에서 보낸다. 진행 중에는 refresh()·initialize()가 같은 결과를 공유한다. */
  function sendExternalLogin(task) {
    const unavailable = coordinationUnavailable()
    if (unavailable) return Promise.resolve(settleExternalFailure({ ok: false, outcome: unavailable }))
    shared.refreshInflight = withLock(task)
      .then((result) => (result === LOCK_DENIED ? settleExternalFailure({ ok: false, outcome: 'locks-unavailable' }) : result))
      .finally(() => {
        shared.refreshInflight = null
        updateBusy()
      })
    updateBusy()
    return shared.refreshInflight
  }

  /** 진행 중인 재발급이 있으면 그 결과를 보고 정한다 (파일 머리말) */
  async function runExternalLogin(startedAt) {
    while (shared.refreshInflight) {
      const waited = await shared.refreshInflight
      if (waited.ok) {
        const gen = shared.generation
        shared.refreshInflight = withLock(() => promoteRestoredLogin(gen))
          .then((result) => (result === LOCK_DENIED ? applyLockDenied(gen) : result))
          .finally(() => {
            shared.refreshInflight = null
            updateBusy()
          })
        updateBusy()
        return shared.refreshInflight
      }
      if (waited.outcome === 'unavailable') return awaitExternalRetry(startedAt, waited)
      if (waited.outcome === 'terminated') return waited
    }
    return sendExternalLogin(() => performExternalLogin(startedAt))
  }

  /**
   * 외부 로그인 완료 (파일 머리말). 토큰이 없는 탭에서만 부른다.
   * @param {{ startedAt?: number | null }} [opts] startedAt: 이 외부 로그인을 시작한 시각(ms)
   * @returns {Promise<{ ok: boolean, outcome: string, cause?: string }>}
   */
  function completeExternalLogin({ startedAt = null } = {}) {
    if (shared.externalInflight) return shared.externalInflight
    if (shared.accessToken !== null) {
      // 전제 위반: 이 토큰의 로그인과 지금 쿠키가 다를 수 있다. 이전 상태를 조용히 유지하지 않는다.
      endSession({ notice: { kind: 'reauth-required', cause: 'session-held' } })
      return Promise.resolve({ ok: false, outcome: 'superseded', cause: 'session-held' })
    }
    shared.externalInflight = runExternalLogin(startedAt).finally(() => {
      shared.externalInflight = null
    })
    return shared.externalInflight
  }

  /** 주소를 정리하지 못해 첫 로딩 재발급을 보내지 않는 경우(socialLogin.js). 요청·표식 변경 없이 첫 로딩 상태만 끝낸다. */
  function skipInitialRestore() {
    if (shared.state.status !== 'initializing' || shared.refreshInflight) return
    setState({ status: 'anonymous', notice: { kind: 'startup-unknown', cause: 'restore-skipped' } })
  }

  return { performExternalLogin, sendExternalLogin, completeExternalLogin, skipInitialRestore }
}
