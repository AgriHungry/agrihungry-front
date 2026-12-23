import { isAbortError, isApiError } from '../api/ApiError.js'

export const REFRESH_SAFE_503_CODE = 'AUTH_STATE_UNAVAILABLE'
/** M-5: DB 커밋 결과 불명. 서버는 쿠키를 바꾸지 않는다. 클라이언트는 자동으로 다시 보내지 않는다. */
export const PASSWORD_OUTCOME_UNKNOWN_CODE = 'PASSWORD_CHANGE_OUTCOME_UNKNOWN'
export const TERMINATING_CODES = new Set(['AUTH_UNAUTHORIZED', 'AUTH_REFRESH_REUSED'])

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

/** M-5의 200 중 "변경은 됐지만 이 세션을 이어 갈 수 없음" 본문인지 */
export function isReauthenticationRequired(body) {
  return body?.passwordChanged === true && body?.reauthenticationRequired === true
}

/** M-5 실패를 결과 분류로 바꾼다. 서버가 만든 problem+json code로 알아볼 수 있는 응답만 "쿠키가 바뀌지 않음"으로 본다. */
export function classifyPasswordFailure(error, { timedOut = false } = {}) {
  if (timedOut || !isApiError(error)) return { outcome: 'uncertain' }
  if (error.kind !== 'http' || !error.problem || !error.code) return { outcome: 'uncertain' }
  if (error.status === 401) {
    if (error.code === 'AUTH_TOKEN_EXPIRED') return { outcome: 'expired' }
    return { outcome: error.code === 'AUTH_UNAUTHORIZED' ? 'unauthorized' : 'uncertain' }
  }
  if (error.status >= 400 && error.status < 500) return { outcome: 'rejected' }
  if (error.status === 503 && error.code === REFRESH_SAFE_503_CODE) return { outcome: 'unavailable' }
  if (error.status === 503 && error.code === PASSWORD_OUTCOME_UNKNOWN_CODE) return { outcome: 'outcome-unknown' }
  return { outcome: 'uncertain' }
}

/** 제한 시간을 건 호출. 제한 시간이 지나면 요청을 취소하고 timedOut을 표시한다. */
export async function callWithTimeout(timeoutMs, call) {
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

/** 표식이 이번 외부 로그인을 시작하기 전에(= 교체되기 전 쿠키에 대해) 쓰였는지. 알 수 없으면 false (차단) */
export function writtenBefore(raw, startedAt) {
  try {
    const mark = JSON.parse(raw)
    return mark?.v === 1 && Number.isFinite(mark.at) && Number.isFinite(startedAt) && mark.at < startedAt
  } catch {
    return false
  }
}
