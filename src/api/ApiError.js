/**
 * API 호출 실패를 하나의 형태로 표현한다.
 *
 * - kind 'http'    : 서버가 2xx가 아닌 상태로 응답. status는 항상 HTTP 상태를 따른다.
 *                    본문이 application/problem+json(RFC 9457)이면 code·title·detail·instance·errors를 보존한다.
 * - kind 'network' : 응답을 받지 못함(연결 실패, CORS 차단 등). status는 0.
 * - kind 'parse'   : 2xx 응답 본문이 JSON이 아니거나 해석하지 못함.
 *
 * detail·title은 서버 원문이므로 화면에 그대로 보여주지 않는다. 화면 문구는 describeApiError()를 사용한다.
 * 요청 취소(AbortSignal)는 ApiError로 감싸지 않고 원래의 AbortError를 그대로 던진다.
 */
export class ApiError extends Error {
  constructor({
    kind,
    status = 0,
    code = null,
    title = null,
    detail = null,
    instance = null,
    errors = [],
    problem = false,
    url = null,
    retryAfterSeconds = null,
    requestNotApplied = false,
    cause,
  }) {
    // message는 개발자용 요약이다. 서버 detail을 넣지 않는다.
    super(kind === 'network' ? 'API network error' : `API ${kind} error ${status}${code ? ` ${code}` : ''}`, {
      cause,
    })
    this.name = 'ApiError'
    this.kind = kind
    this.status = status
    this.code = code
    this.title = title
    this.detail = detail
    this.instance = instance
    this.errors = errors
    /** 본문이 유효한 problem+json 객체였는지 */
    this.problem = problem
    this.url = url
    /** 응답의 Retry-After(초, 0 이상 정수). 헤더가 없거나 해석할 수 없으면 null (교차 출처에서는 서버가 노출해야 읽힌다) */
    this.retryAfterSeconds = retryAfterSeconds
    /**
     * 서버가 이 요청을 처리하지 않은 것이 확실한지(SCRUM-175). 인증 interceptor만 true로 만든다:
     * 원래 요청이 401 AUTH_TOKEN_EXPIRED로 거절됐고 다시 보내기 전에 끝난 경우다.
     */
    this.requestNotApplied = requestNotApplied
  }
}

export function isApiError(error) {
  return error instanceof ApiError
}

/** 요청 취소(AbortController.abort())로 발생한 오류인지 */
export function isAbortError(error) {
  return error?.name === 'AbortError'
}

/**
 * 저장 요청의 결과를 알 수 없는 실패인지. 서버가 저장한 뒤 응답만 끊겼을 수 있어, 다시 보내라고 안내하면 안 된다.
 * ApiError가 아님·연결 실패·응답 해석 실패·5xx가 해당한다(src/auth/socialSignup.js의 describeSignupError와 같은 규칙).
 * 사용자가 취소한 요청과 서버가 분명히 거절한 4xx는 해당하지 않는다.
 * requestNotApplied(재발급 실패·재발급 대기 중 시간 초과)도 해당하지 않는다. 서버가 직접 보낸 503(AUTH_STATE_UNAVAILABLE 포함)은
 * 처리 전인지 알 수 없어 결과 불명이다.
 */
export function isSaveOutcomeUnknown(error) {
  if (isAbortError(error) || error?.requestNotApplied) return false
  return !isApiError(error) || error.kind === 'network' || error.kind === 'parse' || error.status >= 500
}
