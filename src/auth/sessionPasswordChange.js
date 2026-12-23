import { callWithTimeout, classifyPasswordFailure, isReauthenticationRequired, parseTokenResponse } from './sessionResponses.js'

/** 다른 탭 알림에서 "새 로그인이 아니라 같은 로그인의 비밀번호 변경"을 나타내는 사유 */
export const PASSWORD_CHANGED = 'password-changed'

/** M-5 비밀번호 변경 흐름 (session.js 머리말). context는 createAuthSession이 넘긴다. 재발급 흐름이 먼저 담겨 있어야 한다. */
export function createPasswordChangeFlow(context) {
  const { shared, authClient, barrier, now, passwordTimeoutMs, setState, updateBusy, storeToken, endSession, postMessage, endRejectedSession, holdRejections, releaseRejections, runWithReauth, applyBarrier, markUncertain } = context

  /** 잠금 안에서 M-5를 한 번 보내고 결과를 반영한다. gen·lineage: 사용자가 요청한 시점의 세션 세대와 로그인 순번 */
  async function performPasswordChange(gen, lineage, body) {
    if (gen !== shared.generation || !shared.accessToken) return { ok: false, outcome: 'superseded' }
    const barrierState = barrier.read()
    if (barrierState !== 'clear') return applyBarrier(barrierState === 'unknown' ? 'barrier-unreadable' : 'uncertain-elsewhere')
    // 응답이 refresh 쿠키를 바꾸므로 지금 쿠키와 이 탭의 토큰이 모두 요청 시점의 로그인 것인지 확인한다. 알림이 아직
    // 안 온 다른 탭의 로그인·비밀번호 변경 뒤라면 보내지 않는다 (새 쿠키를 덮거나 다른 계정에 보내지 않게).
    const seqAtSend = barrier.readLoginSeq()
    if (seqAtSend === null || lineage === null) return { ok: false, outcome: 'unverifiable' }
    if (seqAtSend !== lineage || shared.sessionSeq !== lineage) return { ok: false, outcome: 'superseded' }
    if (!barrier.set(now(), { pending: true })) return { ok: false, outcome: 'storage-unavailable' }

    const token = shared.accessToken
    const hold = holdRejections()
    const result = await callWithTimeout(passwordTimeoutMs, (signal) =>
      authClient.patch('/members/me/password', body, {
        credentials: 'include', // 교차 출처에서도 새 refresh 쿠키(또는 삭제)가 적용되어야 한다
        signal,
        headers: { Authorization: `Bearer ${token}` },
      }),
    )
    const next = result.ok ? parseTokenResponse(result.value) : null
    const failure = result.ok
      ? { outcome: next ? 'changed' : isReauthenticationRequired(result.value) ? 'reauth-required' : 'uncertain' }
      : { ...classifyPasswordFailure(result.error, { timedOut: result.timedOut }), error: result.error }
    const { outcome } = failure
    // 아직 잠금 안: 재발급과 같은 규칙으로 요청 중 표식을 정리한다 (세대와 관계없이).
    if (outcome === 'uncertain') markUncertain()
    else barrier.clear()

    // 응답을 기다리는 사이 이 탭의 세션이 끝났다면(정보 지우기·다른 탭 종료) 늦은 응답으로 되살리지 않는다.
    if (gen !== shared.generation) return { ok: false, outcome: 'discarded' }

    if (outcome === 'changed') {
      // 이전 access token은 모두 무효다. 순번을 올려, 이전 토큰의 늦은 401 알림이 이 세션을 끝내지 않게 한다.
      const seq = barrier.bumpLoginSeq()
      if (seq !== null) barrier.recordPasswordChange(seqAtSend, seq)
      shared.replacing = null
      shared.passwordUnknown = false
      storeToken(next)
      shared.sessionSeq = seq
      setState({ notice: null })
      postMessage(seq === null ? { type: 'session-started' } : { type: 'session-started', seq, reason: PASSWORD_CHANGED })
      return { ok: true, outcome }
    }
    if (outcome === 'reauth-required') {
      // 서버가 쿠키를 지웠고 이 토큰은 무효다. 같은 로그인의 다른 탭도 끝낸다.
      const seq = shared.sessionSeq
      endSession({ notice: { kind: 'reauth-required', cause: PASSWORD_CHANGED }, broadcast: true, reason: PASSWORD_CHANGED, seq })
      return { ok: true, outcome }
    }
    if (outcome === 'uncertain') {
      endSession({ notice: { kind: 'reauth-required', cause: 'password-uncertain' } })
      return { ok: false, outcome }
    }
    if (outcome === 'unauthorized') {
      endRejectedSession(true)
      return { ok: false, outcome }
    }
    if (outcome === 'outcome-unknown') {
      shared.passwordUnknown = true
      setState({ notice: { kind: 'password-outcome-unknown', retry: 'logout' } })
    }
    releaseRejections(hold)
    return { ok: false, outcome, error: failure.error, usedToken: token }
  }

  /**
   * M-5 비밀번호 변경. 진행 중 중복 호출은 같은 결과를 공유한다. 비밀번호는 요청 본문으로만 쓰고 보관하지 않는다.
   * @param {{ currentPassword: string, newPassword: string }} input
   * @returns {Promise<{ ok: boolean, outcome: string, error?: unknown }>} 분류는 파일 머리말
   */
  function changePassword({ currentPassword, newPassword }) {
    if (shared.passwordInflight) return shared.passwordInflight
    if (!shared.accessToken) return Promise.resolve({ ok: false, outcome: 'superseded' })
    shared.passwordInflight = runWithReauth(performPasswordChange, { currentPassword, newPassword }).finally(() => {
      shared.passwordInflight = null
      updateBusy()
    })
    updateBusy()
    return shared.passwordInflight
  }

  return { changePassword }
}
