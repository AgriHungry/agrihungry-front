/**
 * 개발 mock·테스트용: Axios의 전송만 fetch 모양의 처리 함수 (url, init) => Promise<Response> 로 바꾼다.
 * createHttpClient({ env: mockEnv(handler) })처럼 Axios fetch 어댑터의 env 옵션에 넣는다. 인스턴스·interceptor·어댑터·
 * 오류 변환은 운영과 같고, 어댑터가 `new Request` + fetch를 하는 자리만 처리 함수가 받는다.
 * 처리 함수가 받는 init은 fetch를 부를 때의 모양이다: headers는 Headers, 본문이 없으면 body undefined, signal 취소는 AbortError.
 * 브라우저 밖(Node 테스트)에서도 상대 주소(/api/v1/…)를 쓸 수 있도록 Request를 만들지 않고 받은 값을 그대로 넘긴다.
 * 운영 번들에는 들어가지 않는다 (개발 mock만 import).
 */
class PassthroughRequest {
  constructor(url, init) {
    this.url = url
    this.init = init
  }

  // 어댑터는 Request가 credentials를 지원할 때만 그 값을 넣는다.
  get credentials() {
    return this.init?.credentials
  }
}

/** 어댑터의 signal은 취소 사유가 CanceledError다. 처리 함수에는 fetch처럼 AbortError인 signal을 준다. */
function asAbortSignal(source) {
  if (!source) return undefined
  const controller = new AbortController()
  if (source.aborted) controller.abort()
  else source.addEventListener('abort', () => controller.abort(), { once: true })
  return controller.signal
}

export function mockEnv(handler) {
  return {
    Request: PassthroughRequest,
    Response,
    fetch: (request, options) => {
      const init = { ...request.init, ...options }
      return handler(request.url, {
        ...init,
        headers: new Headers(init.headers),
        body: init.body ?? undefined,
        signal: asAbortSignal(init.signal),
      })
    },
  }
}
