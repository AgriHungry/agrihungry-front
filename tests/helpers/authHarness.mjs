// 인증 세션 테스트 도구: 실제 인증 mock 미들웨어(HTTP) + 브라우저 쿠키 저장소 + Web Locks·BroadcastChannel 대역.
// 테스트 대상 코드(session.js, authFetch.js, httpClient.js, mock-server/authMock.js)는 그대로 사용한다.
import { createServer } from 'node:http'
import { createHttpClient } from '../../src/api/httpClient.js'
import { createAuthFetch } from '../../src/auth/authFetch.js'
import { createAuthSession } from '../../src/auth/session.js'
import { createAuthMock } from '../../mock-server/authMock.js'

export async function startMockServer(options = {}) {
  const mock = createAuthMock({ availabilityDelayMs: 0, slowDelayMs: 150, timeoutDelayMs: 400, ...options })
  const server = createServer((req, res) => {
    mock.handle(req, res, () => {
      res.statusCode = 404
      res.end()
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  return {
    mock,
    origin,
    control: (action) => mock.control(action),
    counters: () => mock.snapshot().counters,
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
    const response = await fetch(url, { ...init, headers })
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
      return run
    },
  }
}

/** BroadcastChannel 대역: 보낸 채널을 제외한 같은 이름 채널에 비동기로 전달 */
export function createChannelHub() {
  const channels = new Set()
  const sent = []
  function create() {
    const listeners = new Set()
    const channel = {
      postMessage(data) {
        sent.push(structuredClone(data))
        for (const other of channels) {
          if (other === channel) continue
          setTimeout(() => other.deliver(structuredClone(data)), 0)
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

/** 탭 하나: 실제 createAuthSession + createAuthFetch + createHttpClient */
export function createTab(browser, { locks, hub, baseUrl = '/api/v1', ...sessionOptions } = {}) {
  const authClient = createHttpClient({ baseUrl, fetch: browser.fetch })
  const session = createAuthSession({
    authClient,
    locks: locks === undefined ? createLockManager() : locks,
    channel: hub ? hub.create() : null,
    storage: browser.storage,
    ...sessionOptions,
  })
  const api = createHttpClient({ baseUrl, fetch: createAuthFetch({ session, fetch: browser.fetch }) })
  return { session, api, authClient }
}

export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
