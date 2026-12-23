import axios from 'axios'
import { ApiError, isAbortError } from './ApiError.js'

/**
 * 공통 HTTP 클라이언트 (API 명세 v2 §0 공통 계약). Axios 인스턴스 위에 만든다 (SCRUM-95).
 *
 * - 성공 응답은 리소스를 직접 반환한다. 204/205 또는 빈 본문은 null. JSON이 아닌 2xx 본문은 ApiError(kind 'parse').
 * - 실패는 ApiError로 던진다. problem+json의 status·code·errors를 보존한다. AxiosError는 밖으로 내보내지 않는다
 *   (AxiosError.config에는 Authorization 헤더와 요청 본문이 들어 있다).
 * - signal 취소는 Axios의 CanceledError가 아니라 호출자 signal의 AbortError로 던진다.
 * - 요청마다 제한 시간이 있다(SCRUM-175). 넘기면 ApiError(kind 'network', cause TimeoutError). stream()에는 없다.
 * - 인증(SCRUM-23)은 interceptors 옵션(src/auth/authInterceptors.js)으로 인스턴스에 연결한다.
 *
 * 어댑터는 Axios의 'fetch' 어댑터로 고정한다. 브라우저 기본인 XHR 어댑터는 같은 출처 요청에서 쿠키를 뺄 수 없고
 * (비밀번호 재설정의 credentials 'omit'), 응답을 스트림으로 읽을 수 없다(알림 SSE). Node(테스트)에서도 같은 어댑터를 탄다.
 */

const ACCEPT = 'application/json, application/problem+json'

/** 요청의 기본 제한 시간. 응답 본문을 다 받을 때까지(재발급 대기·재전송 포함)다. */
export const REQUEST_TIMEOUT_MS = 20_000
/** 파일을 올리는 요청(본문이 FormData·Blob·File)의 기본 제한 시간. 느린 통신망에서 큰 사진이 끊기지 않아야 한다. */
export const UPLOAD_TIMEOUT_MS = 300_000

/**
 * 기본 경로 + 경로 + query를 합친다.
 * - baseUrl은 상대(`/api/v1`)·절대(`https://api.example.com/api/v1`) 모두 허용한다.
 * - query 값이 undefined/null이면 생략하고, 배열은 같은 키로 반복한다. 값은 URLSearchParams로 인코딩한다.
 */
export function buildUrl(baseUrl, path = '', query) {
  const base = String(baseUrl ?? '').replace(/\/+$/, '')
  const suffix = path ? `/${String(path).replace(/^\/+/, '')}` : ''
  const params = new URLSearchParams()
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) continue
      if (Array.isArray(value)) {
        for (const item of value) if (item !== undefined && item !== null) params.append(key, String(item))
      } else {
        params.append(key, String(value))
      }
    }
  }
  const qs = params.toString()
  return `${base}${suffix}${qs ? `?${qs}` : ''}`
}

function isJsonContentType(contentType) {
  // application/json, application/problem+json, application/vnd.x+json; charset=utf-8 ...
  return /^application\/([\w.-]+\+)?json\b/i.test(contentType ?? '')
}

/** File은 Blob이다. */
function isFileBody(body) {
  return (typeof FormData !== 'undefined' && body instanceof FormData) || (typeof Blob !== 'undefined' && body instanceof Blob)
}

function isPlainBody(body) {
  return (
    typeof body === 'string' ||
    isFileBody(body) ||
    (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) ||
    (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) ||
    body instanceof ArrayBuffer ||
    ArrayBuffer.isView(body)
  )
}

/** 오류 본문을 problem+json으로 해석한다. 해석할 수 없으면 null. */
export function parseProblem(text, contentType) {
  if (!text || !isJsonContentType(contentType)) return null
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const str = (v) => (typeof v === 'string' ? v : null)
  const errors = Array.isArray(parsed.errors)
    ? parsed.errors
        .filter((e) => e && typeof e === 'object' && typeof e.field === 'string')
        .map((e) => ({ field: e.field, message: str(e.message) }))
    : []
  return {
    code: str(parsed.code),
    title: str(parsed.title),
    detail: str(parsed.detail),
    instance: str(parsed.instance),
    errors,
  }
}

/** Retry-After(초 정수 또는 HTTP 날짜)를 남은 초로 바꾼다. 없거나 해석할 수 없으면 null */
export function parseRetryAfter(value, nowMs = Date.now()) {
  if (typeof value !== 'string' || !value.trim()) return null
  const text = value.trim()
  if (/^\d{1,9}$/.test(text)) return Number(text)
  if (!/^[A-Za-z]{3},/.test(text)) return null
  const at = Date.parse(text)
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - nowMs) / 1000))
}

/**
 * 표준 HeadersInit(Headers·[key,value][]·객체)을 대소문자 구분 없이 합친다.
 * 우선순위: 요청 headers > 클라이언트 기본 headers > 내장 Accept. source 사이에서 같은 이름은 덧붙이지 않고 덮어쓴다.
 * 한 source 안에서 같은 이름을 여러 번 주면 Headers 표준대로 ", "로 합쳐진 값이 된다.
 * 잘못된 header 이름은 TypeError이며, request() 안에서 처리되므로 Promise 거부로 전달된다.
 * @returns {Headers}
 */
export function mergeHeaders(...sources) {
  const merged = new Headers({ Accept: ACCEPT })
  for (const source of sources) {
    if (source === undefined || source === null) continue
    new Headers(source).forEach((value, name) => merged.set(name, value))
  }
  return merged
}

/** credentials(fetch 표기) → Axios withCredentials. true는 'include', false는 'omit', 지정하지 않으면 'same-origin'. */
function toWithCredentials(credentials) {
  if (credentials === 'include') return true
  if (credentials === 'omit') return false
  return undefined
}

/**
 * Headers → Axios 요청 헤더. false는 "이 헤더를 보내지도 채우지도 않는다"는 Axios의 표기다.
 * - Content-Type: 없으면 false. 그대로 두면 Axios가 POST·PUT·PATCH에 x-www-form-urlencoded를 붙인다.
 *   (FormData의 multipart boundary와 Blob·URLSearchParams의 형식은 전송 계층이 직접 정한다)
 * - User-Agent: 없으면 false. fetch 어댑터가 'axios/x'를 넣으면 이를 허용하는 브라우저에서는 CORS 사전 요청 대상이 늘어난다.
 */
function toAxiosHeaders(headers) {
  const result = Object.fromEntries(headers)
  for (const name of ['content-type', 'user-agent']) if (!headers.has(name)) result[name] = false
  return result
}

/** 취소된 요청이 던질 값. fetch와 같이 호출자 signal의 reason(기본 AbortError)이다. */
export function abortReason(signal) {
  return signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError')
}

/**
 * 호출자 signal과 제한 시간 중 먼저 온 쪽으로 끊기는 signal. 호출자의 취소는 그 reason을 그대로 넘기고,
 * 시간 초과는 TimeoutError가 reason이다. 요청이 끝나면 done()으로 타이머와 listener를 정리한다.
 * timeoutMs가 0·null이면(양의 유한수가 아니면) 호출자 signal을 그대로 쓴다.
 */
function withTimeLimit(signal, timeoutMs) {
  if (!(Number.isFinite(timeoutMs) && timeoutMs > 0)) return { signal, done() {} }
  const controller = new AbortController()
  const cancel = () => controller.abort(signal.reason)
  let timer
  if (signal?.aborted) {
    cancel()
  } else {
    signal?.addEventListener('abort', cancel, { once: true })
    timer = setTimeout(() => controller.abort(new DOMException('request timed out', 'TimeoutError')), timeoutMs)
  }
  return {
    signal: controller.signal,
    done() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
    },
  }
}

/** 응답 본문(responseType에 따라 문자열·Blob·ReadableStream)을 문자열로 읽는다. */
export async function readBodyText(data) {
  if (typeof data === 'string') return data
  if (data === undefined || data === null) return ''
  return new Response(data).text()
}

/** Axios 응답의 헤더 값. 없으면 null */
export function responseHeader(response, name) {
  const value = response.headers?.[name]
  return typeof value === 'string' ? value : null
}

/** instance.request()의 실패를 호출자에게 던질 값(ApiError 또는 AbortError)으로 바꾼다. HTTP 응답이 있으면 그 응답을 돌려준다. */
function failureOf(error, { signal, url }) {
  if (signal?.aborted) {
    const reason = abortReason(signal)
    if (isAbortError(reason)) return { error: reason }
    // 인증 interceptor가 "다시 보내기 전에 끊겼다"고 표시한 것은 유지한다.
    return { error: new ApiError({ kind: 'network', url, cause: reason, requestNotApplied: error?.requestNotApplied === true }) }
  }
  // 인증 interceptor가 이미 ApiError로 판정한 실패(재발급 실패)는 그대로 전달한다.
  if (error instanceof ApiError || isAbortError(error)) return { error }
  if (axios.isCancel(error)) return { error: abortReason() }
  if (axios.isAxiosError(error)) {
    if (error.response) return { response: error.response }
    // cause에는 AxiosError(요청 설정 포함)가 아니라 그 원인만 남긴다.
    return { error: new ApiError({ kind: 'network', url, cause: error.cause }) }
  }
  return { error: new ApiError({ kind: 'network', url, cause: error }) }
}

async function httpError(response, { signal, url }) {
  let text
  try {
    text = await readBodyText(response.data)
  } catch (error) {
    if (signal?.aborted) return failureOf(error, { signal, url }).error
    return new ApiError({ kind: 'network', status: response.status, url, cause: error })
  }
  const problem = parseProblem(text, responseHeader(response, 'content-type'))
  return new ApiError({
    kind: 'http',
    status: response.status,
    url,
    problem: problem !== null,
    retryAfterSeconds: parseRetryAfter(responseHeader(response, 'retry-after')),
    ...(problem ?? {}),
  })
}

/**
 * @param {{
 *   baseUrl?: string,
 *   headers?: HeadersInit,
 *   credentials?: RequestCredentials,
 *   env?: import('axios').AxiosRequestConfig['env'],
 *   interceptors?: (instance: import('axios').AxiosInstance) => void,
 * }} [options]
 *   env: Axios fetch 어댑터가 쓸 fetch·Request·Response. 개발 mock·테스트가 전송만 바꿀 때 지정한다 (src/mocks/mockTransport.js).
 *   interceptors: 만든 인스턴스에 interceptor를 다는 함수 (인증: createAuthInterceptors).
 */
export function createHttpClient(options = {}) {
  const { baseUrl = '/api/v1', headers: defaultHeaders, credentials, env, interceptors } = options

  const instance = axios.create({
    adapter: 'fetch',
    env,
    // Axios의 XSRF 쿠키 → 헤더 복사는 이 API 계약에 없다.
    withXSRFToken: false,
    // 본문 직렬화와 응답 해석은 아래에서 계약대로 직접 한다 (Axios 기본 변환을 쓰지 않는다).
    transformRequest: [(data) => data],
    transformResponse: [(data) => data],
  })
  interceptors?.(instance)

  /** 요청 하나의 URL과 Axios 설정을 만든다. 잘못된 header 이름 등은 여기서 던져진다. */
  function prepare(method, path, init) {
    const { query, body, headers, signal, credentials: reqCredentials } = init
    const url = buildUrl(baseUrl, path, query)
    const finalHeaders = mergeHeaders(defaultHeaders, headers)

    let data
    if (body !== undefined) {
      if (isPlainBody(body)) {
        data = body
      } else {
        data = JSON.stringify(body)
        if (!finalHeaders.has('Content-Type')) finalHeaders.set('Content-Type', 'application/json')
      }
    }

    const config = {
      method,
      url,
      data,
      signal,
      headers: toAxiosHeaders(finalHeaders),
      withCredentials: toWithCredentials(reqCredentials ?? credentials),
    }
    return { url, config }
  }

  /**
   * @param {string} method
   * @param {string} path
   * responseType 'blob'(SCRUM-35): 2xx 본문을 Blob으로 돌려준다(인증 이미지 미리보기 등). Accept는 호출자가 정하고,
   * 실패 응답은 JSON과 같은 규칙(problem+json → ApiError)으로 처리한다.
   * FormData·Blob 본문은 Content-Type을 붙이지 않는다. multipart 경계(boundary)는 전송 계층이 직접 정한다.
   * withStatus true(SCRUM-89): 2xx(JSON·빈 본문)를 { status, data }로 감싸 돌려준다. 204와 "빈 본문의 200"을 구분해야 하는 호출자용이며,
   * 지정하지 않으면 반환값은 그대로다(기존 호출부 무변경). blob 응답과 실패(ApiError)에는 영향이 없다.
   * timeoutMs(SCRUM-175): 생략하면 REQUEST_TIMEOUT_MS(파일 본문은 UPLOAD_TIMEOUT_MS), 숫자면 그 값, 0·null이면 제한이 없다.
   * @param {{ query?: object, body?: unknown, headers?: HeadersInit, signal?: AbortSignal, credentials?: RequestCredentials, responseType?: 'json' | 'blob', withStatus?: boolean, timeoutMs?: number | null }} [init]
   */
  async function request(method, path, init = {}) {
    const { responseType = 'json', withStatus = false, timeoutMs = isFileBody(init.body) ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS } = init
    const { url, config } = prepare(method, path, init)
    const limit = withTimeLimit(init.signal, timeoutMs)
    const { signal } = limit

    let response
    try {
      response = await instance.request({ ...config, signal, responseType: responseType === 'blob' ? 'blob' : 'text' })
    } catch (error) {
      const failure = failureOf(error, { signal, url })
      if (failure.response) throw await httpError(failure.response, { signal, url })
      throw failure.error
    } finally {
      limit.done()
    }

    if (responseType === 'blob') return response.data

    const done = (data) => (withStatus ? { status: response.status, data } : data)
    const text = response.status === 204 || response.status === 205 ? '' : response.data
    if (!text) return done(null)
    // API는 JSON만 반환한다. 2xx인데 JSON이 아니면(SPA fallback HTML, 잘못된 기본 경로 등) 응답 오류로 본다.
    if (!isJsonContentType(responseHeader(response, 'content-type'))) {
      throw new ApiError({ kind: 'parse', status: response.status, url })
    }
    try {
      return done(JSON.parse(text))
    } catch (error) {
      throw new ApiError({ kind: 'parse', status: response.status, url, cause: error })
    }
  }

  /**
   * 본문을 조각 단위로 읽는 GET (알림 SSE). HTTP 오류 상태는 던지지 않고 돌려준다. 연결 실패·재발급 실패·취소만 던진다.
   * signal은 응답을 받은 뒤에도 본문 읽기를 끊는다.
   * 오래 열어 두는 연결이므로 제한 시간을 걸지 않는다(끊긴 연결은 호출자가 판단한다: notificationStream의 idle 타이머).
   * @param {string} path
   * @param {{ headers?: HeadersInit, signal?: AbortSignal, cache?: RequestCache }} [init]
   * @returns {Promise<{ ok: boolean, status: number, headers: { get(name: string): string | null }, body: ReadableStream | null }>}
   */
  async function stream(path, init = {}) {
    const { signal, cache } = init
    const { url, config } = prepare('GET', path, init)
    const result = (response, ok) => ({
      ok,
      status: response.status,
      headers: { get: (name) => responseHeader(response, name.toLowerCase()) },
      body: ok ? response.data : null,
    })

    try {
      const response = await instance.request({ ...config, responseType: 'stream', fetchOptions: cache ? { cache } : undefined })
      return result(response, true)
    } catch (error) {
      const failure = failureOf(error, { signal, url })
      if (!failure.response) throw failure.error
      // 오류 응답의 본문은 쓰지 않는다. 인증 interceptor가 이미 읽었으면 문자열이다.
      failure.response.data?.cancel?.().catch(() => {})
      return result(failure.response, false)
    }
  }

  return {
    baseUrl,
    request,
    stream,
    get: (path, init) => request('GET', path, init),
    post: (path, body, init) => request('POST', path, { ...init, body }),
    put: (path, body, init) => request('PUT', path, { ...init, body }),
    patch: (path, body, init) => request('PATCH', path, { ...init, body }),
    delete: (path, init) => request('DELETE', path, init),
  }
}
