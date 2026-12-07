// 인증 세션 테스트 도구: 실제 인증 mock 미들웨어(HTTP) + 브라우저 쿠키 저장소 + Web Locks·BroadcastChannel 대역.
// 테스트 대상 코드(session.js, authInterceptors.js, httpClient.js(Axios), mock-server/authMock.js)는 그대로 사용한다.
import { createServer } from 'node:http'
import { createHttpClient } from '../../src/api/httpClient.js'
import { mockEnv } from '../../src/mocks/mockTransport.js'
import { createAuthInterceptors } from '../../src/auth/authInterceptors.js'
import { createAuthSession } from '../../src/auth/session.js'
import { createAuthMock } from '../../mock-server/authMock.js'

/**
 * 테스트 격리: 이 도구로 만든 세션·채널 전달 예약·잠금 작업·HTTP 요청(클라이언트·서버)을 모두 기록해 두고,
 * settleAuthHarness()가 세션을 정리하고 남은 작업이 끝날 때까지 기다린다. 이전 테스트의 탭이 뒤늦게 보낸 요청
 * (예: 로그인 알림을 받은 비로그인 탭의 재발급)이 다음 테스트의 공유 mock 서버 카운터에 섞이지 않게 한다.
 */
const sessions = new Set()
const deliveries = new Set()
const pending = new Set()
function track(promise) {
  const entry = Promise.resolve(promise).then(
    () => {},
    () => {},
  )
  pending.add(entry)
  entry.finally(() => pending.delete(entry))
  return promise
}

/** 예약된 BroadcastChannel 전달이 모두 끝날 때까지 기다린다 (전달이 새 전달을 예약하면 그것까지). 고정 대기 대신 쓴다. */
export async function flushChannelDeliveries() {
  while (deliveries.size) await new Promise((resolve) => setTimeout(resolve, 0))
}

/** afterEach에서 호출: 세션 정리 → 전달 전 채널 메시지 취소 → 진행 중인 잠금 작업·HTTP 요청이 끝날 때까지 대기 */
export async function settleAuthHarness() {
  for (;;) {
    for (const session of sessions) session.dispose()
    sessions.clear()
    for (const timer of deliveries) clearTimeout(timer)
    deliveries.clear()
    if (pending.size === 0) return
    await Promise.all([...pending])
  }
}

export async function startMockServer(options = {}) {
  const mock = createAuthMock({ availabilityDelayMs: 0, slowDelayMs: 150, timeoutDelayMs: 400, ...options })
  let hold = null
  const server = createServer((req, res) => {
    // 응답이 끊긴 뒤에도(클라이언트 타임아웃) 서버 처리가 끝날 때까지 기록한다
    const dispatch = () =>
      track(
        mock.handle(req, res, () => {
          res.statusCode = 404
          res.end()
        }),
      )
    if (hold && new URL(req.url ?? '/', 'http://mock.invalid').pathname.endsWith(hold.path)) {
      hold.waiting.push(dispatch)
      if (hold.waiting.length >= hold.count) hold.release()
      return
    }
    dispatch()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  return {
    mock,
    origin,
    control: (action) => mock.control(action),
    counters: () => mock.snapshot().counters,
    /**
     * 다음 count개의 path 요청을 모두 도착할 때까지 붙잡았다가 한꺼번에 처리한다 (요청 헤더는 이미 보낸 그대로).
     * 동시 요청이 반드시 겹치게 하는 결정적 재현용. 다 오지 않으면 maxWaitMs 뒤 그대로 처리한다(실패 경로의 상한).
     */
    holdRequests(path, count, { maxWaitMs = 2000 } = {}) {
      const timer = setTimeout(() => current.release(), maxWaitMs)
      const current = {
        path,
        count,
        waiting: [],
        release() {
          clearTimeout(timer)
          if (hold === current) hold = null
          for (const dispatch of current.waiting.splice(0)) dispatch()
        },
      }
      hold = current
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.()
        server.close(resolve)
      }),
  }
}

/**
 * 브라우저 하나(여러 탭이 공유하는 쿠키 저장소). credentials: 'include'일 때만 쿠키를 보내고 받는다.
 * Set-Cookie의 HttpOnly·Path 속성을 기록한다. JS(테스트 대상 코드)는 이 저장소를 읽을 수 없다.
 */
export function createBrowser(origin) {
  const cookies = new Map() // name → { value, path, httpOnly }
  const requests = []
  async function browserFetch(input, init = {}) {
    const url = new URL(String(input), origin)
    const headers = new Headers(init.headers)
    const include = init.credentials === 'include'
    if (include) {
      const pairs = [...cookies.entries()].filter(([, c]) => url.pathname.startsWith(c.path))
      if (pairs.length) headers.set('Cookie', pairs.map(([n, c]) => `${n}=${c.value}`).join('; '))
    }
    requests.push({ method: init.method ?? 'GET', path: url.pathname, url: url.href, headers, body: init.body, credentials: init.credentials })
    const response = await track(fetch(url, { ...init, headers }))
    if (include) {
      for (const line of response.headers.getSetCookie()) {
        const [pair, ...attrs] = line.split(';').map((s) => s.trim())
        const i = pair.indexOf('=')
        const name = pair.slice(0, i)
        const value = pair.slice(i + 1)
        const attr = Object.fromEntries(
          attrs.map((a) => {
            const j = a.indexOf('=')
            return j === -1 ? [a.toLowerCase(), true] : [a.slice(0, j).toLowerCase(), a.slice(j + 1)]
          }),
        )
        if (attr['max-age'] === '0' || !value) cookies.delete(name)
        else cookies.set(name, { value, path: attr.path ?? '/', httpOnly: attr.httponly === true, sameSite: attr.samesite })
      }
    }
    return response
  }
  // 같은 origin의 탭들이 공유하는 localStorage 대역 (새로 연 탭·새로고침에도 남는다)
  return { fetch: browserFetch, cookies, requests, storage: createMemoryStorage() }
}

/**
 * localStorage 대역. failRead·failWrite를 켜면 실제 브라우저의 SecurityError·QuotaExceededError처럼 던진다.
 */
export function createMemoryStorage() {
  const data = new Map()
  const storage = {
    failRead: false,
    failWrite: false,
    data,
    getItem(key) {
      if (storage.failRead) throw new DOMException('denied', 'SecurityError')
      return data.has(key) ? data.get(key) : null
    },
    setItem(key, value) {
      if (storage.failWrite) throw new DOMException('quota', 'QuotaExceededError')
      data.set(key, String(value))
    },
    removeItem(key) {
      if (storage.failWrite) throw new DOMException('denied', 'SecurityError')
      data.delete(key)
    },
  }
  return storage
}

/** 같은 origin의 Web Locks 대역: 이름별 배타 잠금, 요청 순서대로 부여 */
export function createLockManager() {
  const queues = new Map()
  let held = 0
  return {
    get held() {
      return held
    },
    request(name, optionsOrTask, maybeTask) {
      const task = typeof optionsOrTask === 'function' ? optionsOrTask : maybeTask
      const prev = queues.get(name) ?? Promise.resolve()
      const run = prev.then(async () => {
        held += 1
        try {
          return await task({ name, mode: 'exclusive' })
        } finally {
          held -= 1
        }
      })
      queues.set(
        name,
        run.catch(() => {}),
      )
      return track(run)
    },
  }
}

/**
 * BroadcastChannel 대역: 보낸 채널을 제외한 같은 이름 채널에 비동기로 전달.
 * 실제 BroadcastChannel처럼 닫힌 채널은 보내지 못하고(InvalidStateError) 전달 시점에 닫혀 있으면 받지 않는다.
 */
export function createChannelHub() {
  const channels = new Set()
  const sent = []
  function create() {
    const listeners = new Set()
    const channel = {
      postMessage(data) {
        if (!channels.has(channel)) throw new DOMException('closed', 'InvalidStateError')
        sent.push(structuredClone(data))
        for (const other of channels) {
          if (other === channel) continue
          const message = structuredClone(data)
          const timer = setTimeout(() => {
            deliveries.delete(timer)
            if (channels.has(other)) other.deliver(message)
          }, 0)
          deliveries.add(timer)
        }
      },
      addEventListener: (type, fn) => type === 'message' && listeners.add(fn),
      removeEventListener: (type, fn) => listeners.delete(fn),
      close: () => channels.delete(channel),
      deliver: (data) => listeners.forEach((fn) => fn({ data })),
    }
    channels.add(channel)
    return channel
  }
  return { create, sent }
}

/** 탭 하나: 실제 createAuthSession + createAuthInterceptors + createHttpClient(Axios). 전송만 브라우저 대역이 받는다. */
export function createTab(browser, { locks, hub, baseUrl = '/api/v1', ...sessionOptions } = {}) {
  const authClient = createHttpClient({ baseUrl, env: mockEnv(browser.fetch) })
  const session = createAuthSession({
    authClient,
    locks: locks === undefined ? createLockManager() : locks,
    channel: hub ? hub.create() : null,
    storage: browser.storage,
    ...sessionOptions,
  })
  sessions.add(session)
  const api = createHttpClient({ baseUrl, env: mockEnv(browser.fetch), interceptors: createAuthInterceptors({ session }) })
  return { session, api, authClient }
}

export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
