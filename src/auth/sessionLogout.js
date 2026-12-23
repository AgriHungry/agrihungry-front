import { isAbortError, isApiError } from '../api/ApiError.js'
import { callWithTimeout, TERMINATING_CODES } from './sessionResponses.js'

/** A-6 명시적 로그아웃 흐름 (session.js 머리말). context는 createAuthSession이 넘긴다. */
export function createLogoutFlow(context) {
  const { shared, authClient, barrier, now, logoutTimeoutMs, setState, updateBusy, endSession, withLockOrDirect } = context

  /**
   * 지금 쿠키가 로그아웃하려는 로그인(lineage)의 것인지: 'same' | 'other' | 'unknown'.
   * 순번이 없으면 대조할 근거가 없으므로, 기다리는 사이 세션이 끝난 경우만 'unknown'으로 본다.
   */
  function cookieLogin(lineage, endedWhileWaiting) {
    if (lineage === null) return endedWhileWaiting ? 'unknown' : 'same'
    const seq = barrier.readLoginSeq()
    if (seq === null) return 'unknown'
    return seq === lineage || barrier.onlyPasswordChanged(lineage, seq) ? 'same' : 'other'
  }

  /** 지금 쿠키로 A-6을 보내지 않는 경우. 서버 폐기를 확인한 것이 아니므로 'logged-out'으로 표시하거나 다른 탭에 알리지 않는다. */
  function skipLogout(owner, lineage, request) {
    // 이 탭의 상태가 아직 요청 대상의 것인지. 그 사이 세션이 끝났거나 새 세션을 얻었으면 그 상태를 덮지 않는다.
    const ownsState = request.gen === shared.generation && (request.held || shared.accessToken === null)
    // 로그아웃을 누른 탭이 늦게 온 알림으로 다른 로그인의 세션을 가져오지 않는다.
    if (owner === 'other') shared.declinedSeq = barrier.readLoginSeq()
    if (owner === 'unknown') {
      if (ownsState) {
        shared.failedLogoutSeq = lineage
        setState({ notice: { kind: 'logout-failed', cause: 'unverifiable', retry: 'logout' } })
      }
      return { ok: false, cause: 'unverifiable' }
    }
    const notice = { kind: 'replaced-elsewhere', cause: 'logout-not-sent' }
    if (ownsState) {
      // 비밀번호 변경 결과가 불명이던 세션은 어느 비밀번호로 확인할지 안내를 남긴다.
      endSession({ notice: shared.passwordUnknown ? { kind: 'reauth-required', cause: 'password-uncertain' } : notice })
    } else if (shared.accessToken === null && shared.state.notice?.kind === 'replaced-elsewhere') {
      setState({ notice }) // 새 로그인 알림이 먼저 와서 끝난 경우: 로그아웃은 보내지 않았음을 덧붙인다
    }
    return { ok: false, cause: 'superseded' }
  }

  /** request: 사용자가 로그아웃을 요청한 시점의 { gen: 세션 세대, held: 토큰 보유, seq: 대상 로그인 순번 } */
  async function performLogout(request) {
    // 잠금을 기다린 뒤 대조한다. 같은 세션이 이어졌으면 지금 순번(그 사이의 비밀번호 변경 반영), 아니면 요청 시점의 순번을 쓴다.
    const unchanged = request.gen === shared.generation
    const lineage = request.held && unchanged ? shared.sessionSeq : request.seq
    const owner = cookieLogin(lineage, request.held && !unchanged)
    if (owner !== 'same') return skipLogout(owner, lineage, request)
    // A-6은 유효한 access 또는 refresh 쿠키로 세션을 확인한다(가안). 만료된 것으로 아는 access는 보내지 않는다.
    const token = shared.accessToken && (shared.state.expiresAt === null || shared.state.expiresAt > now()) ? shared.accessToken : null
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
    shared.failedLogoutSeq = lineage
    setState({ notice: { kind: 'logout-failed', cause, retry: 'logout' } })
    return { ok: false, cause }
  }

  /** A-6 명시적 로그아웃. Web Locks로 재발급과 직렬화한다. */
  function logout() {
    if (shared.logoutInflight) return shared.logoutInflight
    // 잠금이 없거나 거부되면 잠금 없이 로그아웃한다. 그 탭은 자동 재발급을 하지 않으므로 탭 안에서 겹칠 재발급이 없다.
    // 로그아웃은 쿠키를 회전시키지 않으므로 표식을 바꾸지 않는다.
    const held = shared.accessToken !== null
    const retrySeq = shared.state.notice?.kind === 'logout-failed' ? shared.failedLogoutSeq : null
    const request = { gen: shared.generation, held, seq: held ? shared.sessionSeq : retrySeq }
    const perform = () => performLogout(request)
    shared.logoutInflight = withLockOrDirect(perform, perform).finally(() => {
      shared.logoutInflight = null
      updateBusy()
    })
    updateBusy()
    return shared.logoutInflight
  }

  return { logout }
}
