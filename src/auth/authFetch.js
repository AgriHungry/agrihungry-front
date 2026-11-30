import { ApiError } from '../api/ApiError.js'

/**
 * createHttpClient({ fetch })에 넣는 인증 fetch 래퍼.
 *
 * - 메모리의 access token이 있으면 `Authorization: Bearer`를 붙인다. 호출자가 Authorization을 직접 주면 손대지 않는다.
 * - 401 problem+json의 code가 AUTH_TOKEN_EXPIRED일 때만 공통 재발급(session.refresh)으로 진입한다.
 *   재발급 성공 후 원래 요청을 한 번만 다시 보낸다. 다시 401이어도 더 반복하지 않는다.
 * - 401 AUTH_UNAUTHORIZED는 재발급하지 않고 세션 종료로 알린다.
 * - 재발급 대기 중 호출자의 signal이 취소되면 그 요청만 AbortError로 끝난다 (공유 재발급은 계속된다).
 * - 다시 보낼 수 없는 본문(ReadableStream, 이미 사용된 Request)은 재전송하지 않고 원래 401 응답을 돌려준다.
 *   FormData·Blob·문자열·URLSearchParams·ArrayBuffer는 fetch가 매번 새로 직렬화하므로 그대로 다시 보낸다.
 * - 인증 API(A-4~A-6)는 이 래퍼를 거치지 않는 별도 클라이언트로 호출하므로 재발급이 재귀하지 않는다.
 */

function abortReason(signal) {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
}

/** promise를 기다리되 signal이 취소되면 바로 거부한다. promise 자체는 취소하지 않는다. */
export function raceAbort(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(abortReason(signal))
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

function isReplayableBody(body) {
  if (body === undefined || body === null) return true
  if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) return false
  return true
}

/** 401 응답의 problem+json code를 읽는다. 원본 응답은 소비하지 않는다. */
export async function readProblemCode(response) {
  const contentType = response.headers.get('content-type') ?? ''
  if (!/^application\/([\w.-]+\+)?json\b/i.test(contentType)) return null
  try {
    const body = await response.clone().json()
    return body && typeof body.code === 'string' ? body.code : null
  } catch {
    return null
  }
}

function urlOf(input) {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : (input?.url ?? null)
}

function refreshFailureError(result, url) {
  if (result.outcome === 'unavailable') {
    // 재발급 저장소 일시 장애: 로그인 상태는 유지된다. 화면은 503 일시 장애로 안내한다.
    return new ApiError({ kind: 'http', status: 503, code: 'AUTH_STATE_UNAVAILABLE', problem: true, url })
  }
  return new ApiError({ kind: 'http', status: 401, code: 'AUTH_UNAUTHORIZED', problem: true, url })
}

/**
 * @param {{ session: ReturnType<typeof import('./session.js').createAuthSession>, fetch?: typeof fetch }} options
 * @returns {typeof fetch}
 */
export function createAuthFetch({ session, fetch: baseFetch = (...args) => globalThis.fetch(...args) }) {
  return async function authFetch(input, init = {}) {
    const isRequest = typeof Request !== 'undefined' && input instanceof Request
    const callerHeaders = new Headers(init.headers ?? (isRequest ? input.headers : undefined))
    if (callerHeaders.has('Authorization')) return baseFetch(input, init)

    const original = isRequest ? input.clone() : input

    const send = (token, source) => {
      const headers = new Headers(callerHeaders)
      if (token) headers.set('Authorization', `Bearer ${token}`)
      return baseFetch(source, { ...init, headers })
    }

    const token = session.getAccessToken()
    const first = await send(token, input)
    if (!token || first.status !== 401) return first

    const code = await readProblemCode(first)
    if (code === 'AUTH_UNAUTHORIZED') {
      session.handleUnauthorized(token)
      return first
    }
    if (code !== 'AUTH_TOKEN_EXPIRED') return first
    if (!isReplayableBody(init.body) || (isRequest && original.bodyUsed)) return first

    const result = await raceAbort(session.refresh({ staleToken: token }), init.signal)
    if (init.signal?.aborted) throw abortReason(init.signal)
    const next = session.getAccessToken()
    if (!result.ok || !next) throw refreshFailureError(result, urlOf(input))

    const retried = await send(next, original)
    if (retried.status === 401 && (await readProblemCode(retried)) === 'AUTH_UNAUTHORIZED') {
      session.handleUnauthorized(next)
    }
    return retried
  }
}
