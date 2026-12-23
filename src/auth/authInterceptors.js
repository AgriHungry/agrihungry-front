import { AxiosHeaders } from 'axios'
import { ApiError, isAbortError } from '../api/ApiError.js'
import { abortReason, readBodyText, responseHeader } from '../api/httpClient.js'

/**
 * createHttpClient({ interceptors })에 넣는 인증 interceptor.
 *
 * 요청 interceptor
 * - 메모리의 access token이 있으면 `Authorization: Bearer`를 붙인다. 호출자가 Authorization을 직접 주면 손대지 않는다.
 *
 * 응답 interceptor (오류 응답)
 * - 401 problem+json의 code가 AUTH_TOKEN_EXPIRED일 때만 공통 재발급(session.refresh)으로 진입한다.
 *   재발급 성공 후 원래 요청을 한 번만 다시 보낸다. 다시 401이어도 더 반복하지 않는다.
 * - 401 AUTH_UNAUTHORIZED는 재발급하지 않고 세션 종료로 알린다.
 * - 이 interceptor가 토큰을 붙이지 않은 요청(비로그인, 호출자의 Authorization)의 401은 그대로 둔다.
 * - 재발급 대기 중 호출자의 signal이 취소되면 그 요청만 AbortError로 끝난다 (공유 재발급은 계속된다).
 * - 다시 보낼 수 없는 본문(ReadableStream)은 재전송하지 않고 원래 401 응답을 돌려준다.
 *   FormData·Blob·문자열·URLSearchParams·ArrayBuffer는 보낼 때마다 새로 직렬화되므로 그대로 다시 보낸다.
 * - 인증 API(A-4~A-6)는 interceptor가 없는 별도 클라이언트(authClient)로 호출하므로 재발급이 재귀하지 않는다.
 */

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

/**
 * 401 응답의 problem+json code를 읽는다. 본문이 Blob·스트림이면 문자열로 바꿔 두어,
 * 이 응답을 그대로 돌려받는 쪽(ApiError 변환)이 다시 읽을 수 있게 한다.
 */
async function readProblemCode(response) {
  const contentType = responseHeader(response, 'content-type') ?? ''
  if (!/^application\/([\w.-]+\+)?json\b/i.test(contentType)) return null
  try {
    response.data = await readBodyText(response.data)
    const body = JSON.parse(response.data)
    return body && typeof body.code === 'string' ? body.code : null
  } catch {
    return null
  }
}

/** 두 오류 모두 원래 요청이 401로 거절되고 다시 보내기 전에 만든다 (requestNotApplied). */
function refreshFailureError(result, url) {
  if (result.outcome === 'unavailable') {
    // 재발급 저장소 일시 장애: 로그인 상태는 유지된다. 화면은 503 일시 장애로 안내한다.
    return new ApiError({ kind: 'http', status: 503, code: 'AUTH_STATE_UNAVAILABLE', problem: true, url, requestNotApplied: true })
  }
  return new ApiError({ kind: 'http', status: 401, code: 'AUTH_UNAUTHORIZED', problem: true, url, requestNotApplied: true })
}

/**
 * @param {{ session: ReturnType<typeof import('./session.js').createAuthSession> }} options
 * @returns {(instance: import('axios').AxiosInstance) => void}
 */
export function createAuthInterceptors({ session }) {
  return function install(instance) {
    // authToken: 이 interceptor가 붙인 토큰. authRetried: 재발급 뒤의 재전송(토큰은 아래에서 이미 붙였다).
    function attachToken(config) {
      if (config.authRetried || config.headers.has('Authorization')) return config
      const token = session.getAccessToken()
      if (token) {
        config.headers.set('Authorization', `Bearer ${token}`)
        config.authToken = token
      }
      return config
    }

    async function handleError(error) {
      const { response, config } = error
      const token = config?.authToken
      if (!token || response?.status !== 401) throw error

      const code = await readProblemCode(response)
      if (code === 'AUTH_UNAUTHORIZED') {
        session.handleUnauthorized(token)
        throw error
      }
      if (config.authRetried || code !== 'AUTH_TOKEN_EXPIRED') throw error
      if (!isReplayableBody(config.data)) throw error

      let result
      try {
        result = await raceAbort(session.refresh({ staleToken: token }), config.signal)
        if (config.signal?.aborted) throw abortReason(config.signal)
      } catch (failure) {
        // 여기서 끊기면 401로 거절된 요청을 아직 다시 보내지 않았다. 표식은 httpClient가 시간 초과 ApiError로 옮긴다.
        // 호출자의 취소(AbortError)는 그대로 둔다.
        if (!config.signal?.aborted || isAbortError(failure)) throw failure
        throw new ApiError({ kind: 'network', url: config.url, cause: failure, requestNotApplied: true })
      }
      const next = session.getAccessToken()
      if (!result.ok || !next) throw refreshFailureError(result, config.url)

      const headers = new AxiosHeaders(config.headers)
      headers.set('Authorization', `Bearer ${next}`)
      return instance.request({ ...config, headers, authToken: next, authRetried: true })
    }

    // synchronous: 요청을 부른 그 시점의 토큰을 붙이고 바로 보낸다 (interceptor 때문에 한 틱 늦추지 않는다).
    instance.interceptors.request.use(attachToken, undefined, { synchronous: true })
    instance.interceptors.response.use(undefined, handleError)
  }
}
