import { ApiError, isAbortError } from './ApiError.js'

/**
 * 재사용 가능한 HTTP 클라이언트 (API 명세 v2 §0 공통 계약).
 *
 * - 성공 응답은 리소스를 직접 반환한다. 204/205 또는 빈 본문은 null. JSON이 아닌 2xx 본문은 ApiError(kind 'parse').
 * - 실패는 ApiError로 던진다. problem+json의 status·code·errors를 보존한다.
 * - 표준 fetch 옵션(signal, credentials, headers)을 그대로 전달한다.
 *
 * 인증(SCRUM-23)은 이 파일을 바꾸지 않고 fetch 옵션 래퍼(src/auth/authFetch.js)로 연결한다.
 * fetch 구현이 ApiError를 던지면 network 오류로 감싸지 않고 그대로 전달한다.
 */

const ACCEPT = 'application/json, application/problem+json'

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

function isPlainBody(body) {
  return (
    typeof body === 'string' ||
    (typeof FormData !== 'undefined' && body instanceof FormData) ||
    (typeof Blob !== 'undefined' && body instanceof Blob) ||
    (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) ||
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

/**
 * @param {{
 *   baseUrl?: string,
 *   fetch?: typeof fetch,
 *   headers?: HeadersInit,
 *   credentials?: RequestCredentials,
 * }} [options]
 */
export function createHttpClient(options = {}) {
  const {
    baseUrl = '/api/v1',
    fetch: fetchImpl = (...args) => globalThis.fetch(...args),
    headers: defaultHeaders,
    credentials,
  } = options

  /**
   * @param {string} method
   * @param {string} path
   * responseType 'blob'(SCRUM-35): 2xx 본문을 Blob으로 돌려준다(인증 이미지 미리보기 등). Accept는 호출자가 정하고,
   * 실패 응답은 JSON과 같은 규칙(problem+json → ApiError)으로 처리한다.
   * FormData·Blob 본문은 Content-Type을 붙이지 않는다. multipart 경계(boundary)는 fetch가 직접 정한다.
   * withStatus true(SCRUM-89): 2xx(JSON·빈 본문)를 { status, data }로 감싸 돌려준다. 204와 "빈 본문의 200"을 구분해야 하는 호출자용이며,
   * 지정하지 않으면 반환값은 그대로다(기존 호출부 무변경). blob 응답과 실패(ApiError)에는 영향이 없다.
   * @param {{ query?: object, body?: unknown, headers?: HeadersInit, signal?: AbortSignal, credentials?: RequestCredentials, responseType?: 'json' | 'blob', withStatus?: boolean }} [init]
   */
  async function request(method, path, init = {}) {
    const { query, body, headers, signal, credentials: reqCredentials, responseType = 'json', withStatus = false } = init
    const url = buildUrl(baseUrl, path, query)
    const finalHeaders = mergeHeaders(defaultHeaders, headers)

    let payload
    if (body !== undefined) {
      if (isPlainBody(body)) {
        payload = body
      } else {
        payload = JSON.stringify(body)
        if (!finalHeaders.has('Content-Type')) finalHeaders.set('Content-Type', 'application/json')
      }
    }

    let response
    try {
      response = await fetchImpl(url, {
        method,
        headers: finalHeaders,
        body: payload,
        signal,
        credentials: reqCredentials ?? credentials,
      })
    } catch (error) {
      if (isAbortError(error)) throw error
      // fetch 래퍼(예: 인증 재발급 래퍼)가 이미 ApiError로 판정한 실패는 그대로 전달한다.
      if (error instanceof ApiError) throw error
      throw new ApiError({ kind: 'network', url, cause: error })
    }

    const contentType = response.headers.get('content-type')
    if (responseType === 'blob' && response.ok) {
      try {
        return await response.blob()
      } catch (error) {
        if (isAbortError(error)) throw error
        throw new ApiError({ kind: 'network', status: response.status, url, cause: error })
      }
    }
    let text = ''
    if (response.status !== 204 && response.status !== 205) {
      try {
        text = await response.text()
      } catch (error) {
        if (isAbortError(error)) throw error
        throw new ApiError({ kind: 'network', status: response.status, url, cause: error })
      }
    }

    if (!response.ok) {
      const problem = parseProblem(text, contentType)
      throw new ApiError({
        kind: 'http',
        status: response.status,
        url,
        problem: problem !== null,
        retryAfterSeconds: parseRetryAfter(response.headers.get('retry-after')),
        ...(problem ?? {}),
      })
    }

    const done = (data) => (withStatus ? { status: response.status, data } : data)
    if (!text) return done(null)
    // API는 JSON만 반환한다. 2xx인데 JSON이 아니면(SPA fallback HTML, 잘못된 기본 경로 등) 응답 오류로 본다.
    if (!isJsonContentType(contentType)) {
      throw new ApiError({ kind: 'parse', status: response.status, url })
    }
    try {
      return done(JSON.parse(text))
    } catch (error) {
      throw new ApiError({ kind: 'parse', status: response.status, url, cause: error })
    }
  }

  return {
    baseUrl,
    request,
    get: (path, init) => request('GET', path, init),
    post: (path, body, init) => request('POST', path, { ...init, body }),
    put: (path, body, init) => request('PUT', path, { ...init, body }),
    patch: (path, body, init) => request('PATCH', path, { ...init, body }),
    delete: (path, init) => request('DELETE', path, init),
  }
}
