import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { ApiError, isAbortError } from '../src/api/ApiError.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createAuthInterceptors } from '../src/auth/authInterceptors.js'
import { createAuthSession, isLoginUnconfirmed, LOGIN_SEQ_KEY, REFRESH_BARRIER_KEY } from '../src/auth/session.js'
import { MOCK_ACCOUNT, MOCK_ACCOUNT_2, REFRESH_COOKIE } from '../mock-server/authMock.js'
import { createBrowser, createChannelHub, createLockManager, createMemoryStorage, createTab, delay, flushChannelDeliveries, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-23 인증 세션 회귀 테스트.
 * 실제 session.js·authInterceptors.js·httpClient.js(Axios)를 개발용 인증 mock 미들웨어(HTTP, HttpOnly 쿠키)에 연결해 확인한다.
 * 실제 백엔드(W07/W08) 동작 검증이 아니다.
 */
let server
before(async () => {
  server = await startMockServer()
})
after(() => server.close())
beforeEach(() => server.control('reset'))
// 이전 테스트의 탭·채널·잠금 작업·HTTP 요청이 다음 테스트의 공유 서버 상태에 섞이지 않게 정리하고 기다린다
afterEach(() => settleAuthHarness())

const credentials = { email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password }

async function loggedInBrowser({ tabs = 1, hub = createChannelHub(), locks = createLockManager(), ...opts } = {}) {
  const browser = createBrowser(server.origin)
  const list = Array.from({ length: tabs }, () => createTab(browser, { locks, hub, ...opts }))
  await list[0].session.login(credentials)
  // 나머지 탭은 첫 로딩의 공통 재발급으로 세션을 얻는다 (새 탭 열기와 같음)
  for (const tab of list.slice(1)) await tab.session.initialize()
  return { browser, tabs: list, hub, locks }
}

describe('A-4 로그인과 토큰 보관', () => {
  it('access token은 메모리에만 있고 상태·URL에는 없다. refresh는 HttpOnly 쿠키(Path=/api/v1/auth)', async () => {
    const browser = createBrowser(server.origin)
    const { session } = createTab(browser)
    await session.login(credentials)
    const token = session.getAccessToken()
    assert.match(token, /^mock-at\./)
    assert.equal(session.getState().status, 'authenticated')
    assert.ok(!JSON.stringify(session.getState()).includes(token))
    const cookie = browser.cookies.get(REFRESH_COOKIE)
    assert.ok(cookie, 'refresh 쿠키가 저장되어야 한다')
    assert.equal(cookie.httpOnly, true)
    assert.equal(cookie.path, '/api/v1/auth')
    const login = browser.requests.find((r) => r.path === '/api/v1/auth/login')
    assert.equal(login.credentials, 'include')
    for (const r of browser.requests) {
      assert.ok(!r.url.includes(token) && !r.url.includes(MOCK_ACCOUNT.password), 'URL에 토큰·비밀번호가 없어야 한다')
    }
  })

  it('로그인 실패는 재발급으로 들어가지 않는다', async () => {
    const browser = createBrowser(server.origin)
    const { session } = createTab(browser)
    await assert.rejects(session.login({ email: MOCK_ACCOUNT.email, password: 'wrong-password-0' }), (e) => {
      assert.ok(e instanceof ApiError)
      assert.equal(e.code, 'AUTH_INVALID_CREDENTIALS')
      return true
    })
    assert.equal(server.counters().refresh, 0)
    assert.equal(session.getState().status, 'initializing')
  })

  it('A-5/A-6은 credentials: include + JSON {}로 호출한다', async () => {
    const { browser, tabs } = await loggedInBrowser()
    await tabs[0].session.refresh()
    await tabs[0].session.logout()
    for (const path of ['/api/v1/auth/refresh', '/api/v1/auth/logout']) {
      const r = browser.requests.find((x) => x.path === path)
      assert.equal(r.credentials, 'include')
      assert.equal(r.body, '{}')
      assert.equal(r.headers.get('content-type'), 'application/json')
    }
  })
})

describe('AUTH_TOKEN_EXPIRED 재발급과 원 요청 재전송', () => {
  it('한 탭의 동시 만료 요청 3건은 재발급 1회를 공유하고 각각 한 번씩만 다시 보낸다', async () => {
    const { tabs } = await loggedInBrowser()
    const before = server.counters()
    server.control('expire-access')
    const results = await Promise.all([1, 2, 3].map(() => tabs[0].api.get('/members/me')))
    assert.deepEqual(
      results.map((r) => r.email),
      [MOCK_ACCOUNT.email, MOCK_ACCOUNT.email, MOCK_ACCOUNT.email],
    )
    const after = server.counters()
    assert.equal(after.refresh - before.refresh, 1)
    assert.equal(after.me - before.me, 6) // 첫 시도 3 + 재전송 3
  })

  it('한 탭에서 동시에 부른 공통 재발급은 진행 중 Promise 하나를 공유한다', async () => {
    const { tabs } = await loggedInBrowser()
    const before = server.counters().refresh
    const calls = [tabs[0].session.refresh(), tabs[0].session.refresh(), tabs[0].session.refresh()]
    assert.equal(calls[0], calls[1])
    assert.equal(calls[1], calls[2])
    const results = await Promise.all(calls)
    assert.ok(results.every((r) => r.ok))
    assert.equal(server.counters().refresh - before, 1)
  })

  it('재전송도 만료면 더 반복하지 않는다 (최대 1회)', async () => {
    let meCalls = 0
    let refreshCalls = 0
    const stub = async (url) => {
      const path = new URL(url, 'http://x').pathname
      if (path.endsWith('/auth/login') || path.endsWith('/auth/refresh')) {
        if (path.endsWith('/auth/refresh')) refreshCalls += 1
        return Response.json({ accessToken: `t${refreshCalls}`, tokenType: 'Bearer', expiresIn: 1800 })
      }
      meCalls += 1
      return new Response(JSON.stringify({ code: 'AUTH_TOKEN_EXPIRED' }), {
        status: 401,
        headers: { 'Content-Type': 'application/problem+json' },
      })
    }
    const session = createAuthSession({ authClient: createHttpClient({ env: mockEnv(stub) }), locks: createLockManager(), channel: null, storage: createMemoryStorage() })
    await session.login({ email: 'a@b.c', password: 'x' })
    const api = createHttpClient({ env: mockEnv(stub), interceptors: createAuthInterceptors({ session }) })
    await assert.rejects(api.get('/members/me'), (e) => e.status === 401 && e.code === 'AUTH_TOKEN_EXPIRED')
    assert.equal(meCalls, 2)
    assert.equal(refreshCalls, 1)
  })

  it('FormData 본문은 같은 값으로 다시 보내고, ReadableStream 본문은 다시 보내지 않는다', async () => {
    const seen = []
    let expired = true
    const stub = async (url, init) => {
      const path = new URL(url, 'http://x').pathname
      if (path.includes('/auth/')) return Response.json({ accessToken: 'fresh', tokenType: 'Bearer', expiresIn: 1800 })
      seen.push({ body: init.body, auth: new Headers(init.headers).get('Authorization') })
      if (expired) {
        expired = false
        return new Response(JSON.stringify({ code: 'AUTH_TOKEN_EXPIRED' }), {
          status: 401,
          headers: { 'Content-Type': 'application/problem+json' },
        })
      }
      return Response.json({ ok: true })
    }
    const session = createAuthSession({ authClient: createHttpClient({ env: mockEnv(stub) }), locks: createLockManager(), channel: null, storage: createMemoryStorage() })
    await session.login({ email: 'a@b.c', password: 'x' })
    const api = createHttpClient({ env: mockEnv(stub), interceptors: createAuthInterceptors({ session }) })
    const form = new FormData()
    form.append('file', new Blob(['img']), 'a.png')
    assert.deepEqual(await api.put('/members/me/profile-image', form), { ok: true })
    assert.equal(seen.length, 2)
    assert.equal(seen[0].body, form)
    assert.equal(seen[1].body, form)
    assert.equal(seen[1].auth, 'Bearer fresh')

    // 스트림은 재전송할 수 없으므로 원래 401을 그대로 돌려준다
    expired = true
    const stream = new ReadableStream({ start: (c) => c.close() })
    await assert.rejects(api.post('/upload', stream), (e) => e.status === 401 && e.code === 'AUTH_TOKEN_EXPIRED')
    assert.equal(seen.length, 3, '스트림 본문은 한 번만 보낸다')
    assert.equal(seen[2].body, stream)
  })

  it('재발급을 기다리는 중 취소된 요청만 AbortError로 끝나고 공유 재발급과 다른 요청은 계속된다', async () => {
    const { tabs } = await loggedInBrowser()
    const before = server.counters().refresh
    server.control('expire-access')
    server.control('refresh-slow')
    const controller = new AbortController()
    const aborted = tabs[0].api.get('/members/me', { signal: controller.signal })
    const normal = tabs[0].api.get('/members/me')
    await delay(40)
    controller.abort()
    await assert.rejects(aborted, (e) => isAbortError(e))
    assert.equal((await normal).email, MOCK_ACCOUNT.email)
    assert.equal(server.counters().refresh - before, 1)
    assert.equal(tabs[0].session.getState().status, 'authenticated')
  })

  it('보호 요청의 401 AUTH_UNAUTHORIZED는 재발급하지 않고 세션을 끝낸다', async () => {
    const { tabs } = await loggedInBrowser()
    const before = server.counters().refresh
    server.control('revoke-all')
    await assert.rejects(tabs[0].api.get('/members/me'), (e) => e.status === 401 && e.code === 'AUTH_UNAUTHORIZED')
    assert.equal(server.counters().refresh, before)
    assert.equal(tabs[0].session.getState().status, 'anonymous')
    assert.equal(tabs[0].session.getAccessToken(), null)
  })

  it('재발급 뒤의 재전송이 401 AUTH_UNAUTHORIZED면 더 반복하지 않고 두 탭의 세션을 끝낸다', async () => {
    const browser = createBrowser(server.origin)
    const hub = createChannelHub()
    const locks = createLockManager()
    // 재발급이 성공한 직후, 재전송이 도착하기 전에 서버 세션이 폐기된 경우를 만든다
    let revokeAfterRefresh = false
    const fetchThenRevoke = async (input, init) => {
      const response = await browser.fetch(input, init)
      if (revokeAfterRefresh && String(input).endsWith('/auth/refresh')) server.control('revoke-all')
      return response
    }
    const a = createTab({ ...browser, fetch: fetchThenRevoke }, { hub, locks })
    const b = createTab(browser, { hub, locks })
    await a.session.login(credentials)
    await flushChannelDeliveries()
    await b.session.initialize()
    server.control('expire-access')
    revokeAfterRefresh = true
    const before = server.counters()
    await assert.rejects(a.api.get('/members/me'), (e) => e.status === 401 && e.code === 'AUTH_UNAUTHORIZED')
    await flushChannelDeliveries()
    const after = server.counters()
    assert.equal(after.refresh - before.refresh, 1)
    assert.equal(after.me - before.me, 2) // 첫 시도 + 재전송 한 번
    assert.equal(a.session.getState().status, 'anonymous')
    assert.equal(a.session.getState().notice.cause, 'unauthorized')
    assert.equal(b.session.getState().status, 'anonymous')
    assert.equal(b.session.getState().notice.kind, 'ended-elsewhere')
  })

  it('토큰이 없으면 Authorization 없이 그대로 보내고, 호출자가 준 Authorization은 바꾸지 않는다', async () => {
    const browser = createBrowser(server.origin)
    const { api } = createTab(browser)
    await assert.rejects(api.get('/members/me'), (e) => e.code === 'AUTH_UNAUTHORIZED')
    assert.equal(browser.requests.at(-1).headers.get('Authorization'), null)
    await assert.rejects(api.get('/members/me', { headers: { Authorization: 'Bearer caller' } }))
    assert.equal(browser.requests.at(-1).headers.get('Authorization'), 'Bearer caller')
  })
})

describe('여러 탭: Web Locks 직렬화와 BroadcastChannel 종료 알림', () => {
  it('두 탭 동시 만료: 잠금으로 재발급이 차례로 실행되어 재사용 오류 없이 둘 다 성공한다', async () => {
    const { tabs } = await loggedInBrowser({ tabs: 2 })
    server.control('expire-access')
    const [a, b] = await Promise.all(tabs.map((t) => t.api.get('/members/me')))
    assert.equal(a.email, MOCK_ACCOUNT.email)
    assert.equal(b.email, MOCK_ACCOUNT.email)
    const sessions = server.mock.snapshot().sessions
    assert.equal(sessions.length, 1)
    assert.equal(sessions[0].active, true)
  })

  it('대조: 탭 사이 잠금이 없으면 같은 쿠키가 동시에 쓰여 AUTH_REFRESH_REUSED로 세션이 폐기된다', async () => {
    const browser = createBrowser(server.origin)
    const hub = createChannelHub()
    // 탭마다 별도 잠금 관리자·저장소 = 탭 사이 직렬화·표식 공유 없음
    const tabs = [createTab(browser, { hub, storage: createMemoryStorage() }), createTab(browser, { hub, storage: createMemoryStorage() })]
    await tabs[0].session.login(credentials)
    // 로그인 알림(session-started)을 먼저 전달한다. 저장소를 공유하지 않아 B는 로그인 순번을 모르므로, 알림이 B의 첫 로딩
    // 뒤에 도착하면 B는 세션을 끝내고 재발급하지 않는다(전달 시점에 따라 결과가 달라지던 원인).
    await flushChannelDeliveries()
    await tabs[1].session.initialize()
    server.control('expire-access')
    // 두 탭의 A-5가 모두 보내진(같은 쿠키) 뒤에 서버가 처리하게 한다: 한 탭의 회전이 다른 탭의 요청보다 먼저 끝나 새 쿠키가
    // 쓰이는 실행 순서(비결정적)를 없앤다.
    server.holdRequests('/auth/refresh', 2)
    const before = server.counters().refresh
    const results = await Promise.allSettled(tabs.map((t) => t.api.get('/members/me')))
    assert.equal(server.counters().refresh - before, 2, '두 탭이 같은 쿠키로 한 번씩')
    assert.ok(results.some((r) => r.status === 'rejected'))
    assert.equal(server.mock.snapshot().sessions[0].endedBy, 'refresh-reused')
  })

  it('갱신 중 다른 탭의 로그아웃: 대기하던 탭은 잠금을 얻은 뒤 세션을 되살리지 않는다', async () => {
    const { tabs, hub } = await loggedInBrowser({ tabs: 2 })
    const [a, b] = tabs
    server.control('refresh-slow')
    const aRefresh = a.session.refresh() // 잠금 보유 (3초 대신 150ms 지연)
    await delay(10)
    const aLogout = a.session.logout() // 잠금 대기
    await delay(10)
    const bRefresh = b.session.refresh() // 잠금 대기 (로그아웃 뒤)
    await aRefresh
    assert.equal((await aLogout).ok, true)
    const bResult = await bRefresh
    await delay(20) // BroadcastChannel 전달
    assert.equal(bResult.ok, false)
    assert.equal(b.session.getState().status, 'anonymous')
    assert.equal(b.session.getAccessToken(), null)
    assert.equal(a.session.getState().status, 'anonymous')
    // B가 알림보다 먼저 잠금을 얻으면 삭제된 쿠키로 요청해 401을 받고 스스로 종료한다 (어느 쪽이든 세션을 되살리지 않음).
    assert.deepEqual(hub.sent.find((m) => m.type === 'session-ended'), { type: 'session-ended', reason: 'logged-out' })
    assert.ok(['superseded', 'terminated'].includes(bResult.outcome), bResult.outcome)
    assert.equal(server.mock.snapshot().sessions[0].active, false)
    assert.equal(server.mock.snapshot().sessions.length, 1)
  })

  it('같은 탭: 갱신 중 로그아웃하면 로그아웃이 갱신 뒤에 실행되고 이후 재발급은 세션을 만들지 않는다', async () => {
    const { tabs } = await loggedInBrowser()
    const [a] = tabs
    server.control('refresh-slow')
    const refreshing = a.session.refresh()
    const logout = a.session.logout()
    await refreshing
    assert.equal((await logout).ok, true)
    assert.equal(a.session.getState().status, 'anonymous')
    const again = await a.session.refresh()
    assert.equal(again.ok, false)
    assert.equal(a.session.getAccessToken(), null)
  })

  it('종료 알림 뒤 도착한 늦은 재발급 응답은 버린다', async () => {
    const hub = createChannelHub()
    let release
    const stub = async (url) => {
      const path = new URL(url, 'http://x').pathname
      if (path.endsWith('/auth/refresh')) await new Promise((r) => (release = r))
      return Response.json({ accessToken: `late-${path}`, tokenType: 'Bearer', expiresIn: 1800 })
    }
    const session = createAuthSession({ authClient: createHttpClient({ env: mockEnv(stub) }), locks: createLockManager(), channel: hub.create(), storage: createMemoryStorage() })
    await session.login({ email: 'a@b.c', password: 'x' })
    const other = hub.create()
    const pending = session.refresh()
    await delay(5)
    other.postMessage({ type: 'session-ended', reason: 'logged-out' })
    await delay(5)
    release()
    const result = await pending
    assert.equal(result.outcome, 'superseded')
    assert.equal(session.getState().status, 'anonymous')
    assert.equal(session.getAccessToken(), null)
    assert.equal(session.getState().notice.kind, 'ended-elsewhere')
  })

  it('AUTH_REFRESH_REUSED: 세션을 끝내고 다른 탭에도 알린다 (토큰은 메시지에 없음)', async () => {
    const { tabs, hub } = await loggedInBrowser({ tabs: 2 })
    const tokenA = tabs[0].session.getAccessToken()
    server.control('rotate-elsewhere')
    const result = await tabs[0].session.refresh()
    assert.equal(result.outcome, 'terminated')
    assert.equal(result.cause, 'reused')
    await delay(20)
    assert.equal(tabs[1].session.getState().status, 'anonymous')
    assert.equal(tabs[1].session.getState().notice.kind, 'ended-elsewhere')
    assert.ok(!JSON.stringify(hub.sent).includes(tokenA))
    assert.equal(tabs[0].session.getState().notice.cause, 'reused')
  })

  it('Web Locks가 없으면 자동 재발급을 하지 않고 재로그인을 안내한다', async () => {
    const browser = createBrowser(server.origin)
    const { session, api } = createTab(browser, { locks: null })
    await session.login(credentials)
    server.control('expire-access')
    await assert.rejects(api.get('/members/me'), (e) => e.status === 401)
    assert.equal(server.counters().refresh, 0)
    assert.equal(session.getState().notice.cause, 'locks-unavailable')
    assert.equal(session.getState().status, 'anonymous')
  })
})

describe('이전 로그인 토큰의 늦은 401 알림 (SCRUM-28)', () => {
  /** 이 탭으로 오는 알림 전달만 붙잡는 채널: 401 응답이 새 로그인 알림보다 먼저 처리되는 순서를 만든다 */
  function holdableChannel(channel) {
    let held = null
    return {
      channel: {
        postMessage: (message) => channel.postMessage(message),
        addEventListener: (type, fn) => channel.addEventListener(type, (event) => (held ? held.push(() => fn(event)) : fn(event))),
        close: () => channel.close(),
      },
      hold: () => (held = []),
      release() {
        const queued = held ?? []
        held = null
        for (const deliver of queued) deliver()
      },
    }
  }

  it('다시 로그인한 탭은 이전 세션 탭이 받은 401 때문에 로그아웃되지 않는다', async () => {
    const browser = createBrowser(server.origin)
    const hub = createChannelHub()
    const locks = createLockManager()
    const a = createTab(browser, { hub, locks })
    const wire = holdableChannel(hub.create())
    const b = createTab(browser, { locks, channel: wire.channel })
    await a.session.login(credentials)
    await flushChannelDeliveries()
    await b.session.initialize()

    server.control('revoke-all') // 이전 세션 무효 (비밀번호 변경 뒤 재로그인이 필요한 상황의 대역)
    wire.hold()
    await a.session.login(credentials)
    const token = a.session.getAccessToken()
    await flushChannelDeliveries()
    // B는 아직 새 로그인 알림을 처리하지 않아 이전 토큰으로 요청한다
    await assert.rejects(b.api.get('/members/me'), (e) => e.code === 'AUTH_UNAUTHORIZED')
    assert.equal(b.session.getState().status, 'anonymous')
    await flushChannelDeliveries()

    assert.equal(a.session.getState().status, 'authenticated')
    assert.equal(a.session.getAccessToken(), token)
    assert.equal(a.session.getState().notice, null)
    assert.equal((await a.api.get('/members/me')).email, MOCK_ACCOUNT.email)
    assert.deepEqual(hub.sent.at(-1), { type: 'session-ended', reason: 'unauthorized', seq: 1 })

    wire.release() // 늦은 새 로그인 알림: B는 새 쿠키로 세션을 가져온다
    await delay(50)
    assert.equal(b.session.getState().status, 'authenticated')
    assert.equal(a.session.getState().status, 'authenticated')
  })

  it('같은 로그인의 세션이 폐기되면 한 탭의 401이 다른 탭도 끝낸다', async () => {
    const { tabs } = await loggedInBrowser({ tabs: 2 })
    const [a, b] = tabs
    await flushChannelDeliveries()
    server.control('revoke-all')
    await assert.rejects(b.api.get('/members/me'), (e) => e.code === 'AUTH_UNAUTHORIZED')
    await flushChannelDeliveries()
    assert.equal(a.session.getState().status, 'anonymous')
    assert.equal(a.session.getState().notice.kind, 'ended-elsewhere')
  })

  it('순번이 같거나 더 새롭거나 없는 종료 알림은 그대로 적용한다', async () => {
    const hub = createChannelHub()
    const browser = createBrowser(server.origin)
    const tab = createTab(browser, { hub })
    const other = hub.create()
    const receive = async (message) => {
      other.postMessage(message)
      await flushChannelDeliveries()
      return tab.session.getState().status
    }
    for (const message of [
      { type: 'session-ended', reason: 'logged-out' },
      { type: 'session-ended', reason: 'unauthorized' },
      { type: 'session-ended', reason: 'unauthorized', seq: 'newest' },
      { type: 'session-ended', reason: 'unauthorized', seq: 100 },
    ]) {
      await tab.session.login(credentials)
      assert.equal(await receive(message), 'anonymous', JSON.stringify(message))
    }
    await tab.session.login(credentials)
    const seq = Number(browser.storage.data.get(LOGIN_SEQ_KEY))
    assert.equal(await receive({ type: 'session-ended', reason: 'unauthorized', seq: seq - 1 }), 'authenticated')
    assert.equal(await receive({ type: 'session-ended', reason: 'unauthorized', seq }), 'anonymous')
  })
})

describe('503과 회전 여부 불명확', () => {
  it('재발급 503 AUTH_STATE_UNAVAILABLE: 세션과 토큰을 유지하고 일시 장애로 알린 뒤 다시 시도할 수 있다', async () => {
    const { tabs } = await loggedInBrowser()
    const [a] = tabs
    const token = a.session.getAccessToken()
    server.control('expire-access')
    server.control('refresh-503')
    await assert.rejects(a.api.get('/members/me'), (e) => e.status === 503 && e.code === 'AUTH_STATE_UNAVAILABLE')
    assert.equal(a.session.getState().status, 'authenticated')
    assert.equal(a.session.getAccessToken(), token)
    assert.deepEqual(a.session.getState().notice, { kind: 'refresh-unavailable', cause: 'unavailable', retry: 'refresh', session: 'held' })
    assert.equal(isLoginUnconfirmed(a.session.getState()), false, '토큰을 가진 탭은 확인 실패 화면으로 바꾸지 않는다')
    assert.equal((await a.api.get('/members/me')).email, MOCK_ACCOUNT.email)
    assert.equal(a.session.getState().notice, null)
  })

  it('코드 없는 503(프록시): 회전 여부를 알 수 없으므로 같은 쿠키로 다시 요청하지 않고 재로그인을 안내한다', async () => {
    const { tabs } = await loggedInBrowser()
    const [a] = tabs
    server.control('refresh-503-proxy')
    const result = await a.session.refresh()
    assert.equal(result.outcome, 'uncertain')
    assert.equal(a.session.getState().status, 'anonymous')
    assert.equal(a.session.getState().notice.kind, 'reauth-required')
    const count = server.counters().refresh
    assert.equal((await a.session.refresh()).outcome, 'blocked')
    assert.equal(server.counters().refresh, count, '차단 중에는 요청하지 않는다')
    await a.session.login(credentials)
    assert.equal((await a.session.refresh()).ok, true, '다시 로그인하면 재발급할 수 있다')
  })

  it('타임아웃(응답 유실): 재시도하지 않고 재로그인 안내. 새로 연 탭·새로고침도 소비됐을 수 있는 쿠키를 보내지 않는다', async () => {
    const { browser, tabs } = await loggedInBrowser({ refreshTimeoutMs: 100 })
    const [a] = tabs
    server.control('refresh-timeout')
    const before = server.counters().refresh
    const result = await a.session.refresh()
    assert.equal(result.outcome, 'uncertain')
    assert.equal(result.cause, 'timeout')
    assert.equal(server.counters().refresh - before, 1)
    assert.equal(a.session.getState().status, 'anonymous')
    assert.equal((await a.session.refresh()).outcome, 'blocked')
    await delay(400) // 서버는 회전을 끝내고 늦은 응답을 보냈다 (탭은 이미 취소)
    // 같은 브라우저(같은 localStorage)에서 새로 연 탭·새로고침한 탭: 기본 구성 그대로 첫 로딩
    for (const fresh of [createTab(browser), createTab(browser)]) {
      const startup = await fresh.session.initialize()
      assert.equal(startup.outcome, 'blocked')
      assert.equal(fresh.session.getState().status, 'anonymous')
      assert.equal(fresh.session.getState().notice.kind, 'startup-unknown')
    }
    assert.equal(server.counters().refresh - before, 1, '불명확 뒤 추가 재발급 요청 없음')
    const [session] = server.mock.snapshot().sessions
    assert.equal(session.active, true, '재사용 검출로 서버 세션이 폐기되지 않는다')
    // 저장소의 표식에는 토큰·쿠키 값이 없다
    const stored = JSON.stringify([...browser.storage.data])
    assert.deepEqual([...browser.storage.data.keys()].sort(), [LOGIN_SEQ_KEY, REFRESH_BARRIER_KEY].sort())
    assert.deepEqual(Object.keys(JSON.parse(browser.storage.data.get(REFRESH_BARRIER_KEY))), ['v', 'at'])
    for (const cookie of browser.cookies.values()) assert.ok(!stored.includes(cookie.value))
  })

  it('첫 로딩: 쿠키가 없으면 안내 없이 비로그인, 쿠키가 있으면 세션 복원', async () => {
    const browser = createBrowser(server.origin)
    const first = createTab(browser)
    await first.session.initialize()
    assert.equal(first.session.getState().status, 'anonymous')
    assert.equal(first.session.getState().notice, null)
    await first.session.login(credentials)
    const second = createTab(browser)
    await second.session.initialize()
    assert.equal(second.session.getState().status, 'authenticated')
  })

  it('첫 로딩 재발급 중 로그인: 로그인은 잠금으로 재발급 뒤에 실행되어 새 로그인 토큰과 쿠키가 남는다', async () => {
    const { browser } = await loggedInBrowser()
    const tab = createTab(browser)
    server.control('refresh-slow')
    const init = tab.session.initialize()
    await delay(10)
    const login = tab.session.login(credentials)
    const result = await init
    const refreshedToken = tab.session.getAccessToken()
    await login
    const token = tab.session.getAccessToken()
    assert.equal(result.ok, true)
    assert.notEqual(token, refreshedToken)
    // 남은 쿠키는 로그인이 만든 새 세션의 것이다 → 다음 재발급은 그 세션을 이어 간다
    assert.equal((await tab.session.refresh()).ok, true)
    const sessions = server.mock.snapshot().sessions
    assert.equal(sessions.at(-1).rotations, 1)
  })

  it('잠금을 기다리는 동안 다른 탭의 종료 알림을 받은 재발급은 잠금을 얻은 뒤 요청하지 않는다', async () => {
    let refreshCalls = 0
    const stub = async (url) => {
      if (String(url).endsWith('/auth/refresh')) refreshCalls += 1
      return Response.json({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 1800 })
    }
    const hub = createChannelHub()
    const locks = createLockManager()
    const session = createAuthSession({ authClient: createHttpClient({ env: mockEnv(stub) }), locks, channel: hub.create(), storage: createMemoryStorage() })
    await session.login({ email: 'a@b.c', password: 'x' })
    let unlock
    const holder = locks.request('agrihungry-auth-session', () => new Promise((r) => (unlock = r))) // 다른 탭이 로그아웃 중
    const waiting = session.refresh()
    hub.create().postMessage({ type: 'session-ended', reason: 'logged-out' })
    await delay(5)
    unlock()
    await holder
    assert.equal((await waiting).outcome, 'superseded')
    assert.equal(refreshCalls, 0)
    assert.equal(session.getState().status, 'anonymous')
  })
})

describe('A-6 로그아웃 실패', () => {
  it('503: 로그인 상태를 유지하고 서버 폐기를 주장하지 않으며, 다시 시도하면 종료된다', async () => {
    const { tabs, hub } = await loggedInBrowser({ tabs: 2 })
    const [a, b] = tabs
    server.control('logout-503')
    const failed = await a.session.logout()
    assert.deepEqual(failed, { ok: false, cause: 'unavailable' })
    assert.equal(a.session.getState().status, 'authenticated')
    assert.deepEqual(a.session.getState().notice, { kind: 'logout-failed', cause: 'unavailable', retry: 'logout' })
    assert.ok(!hub.sent.some((m) => m.type === 'session-ended'), '실패 시 다른 탭에 종료를 알리지 않는다')
    assert.equal(server.mock.snapshot().sessions[0].active, true)
    assert.equal((await a.session.logout()).ok, true)
    await delay(20)
    assert.equal(b.session.getState().status, 'anonymous')
  })

  it('연결 실패: 결과 불명확으로 표시하고 로그인 상태를 유지한다. 사용자가 이 탭 정보만 지울 수 있다', async () => {
    const stub = async (url) => {
      if (String(url).endsWith('/auth/logout')) throw new TypeError('Failed to fetch')
      return Response.json({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 1800 })
    }
    const session = createAuthSession({ authClient: createHttpClient({ env: mockEnv(stub) }), locks: createLockManager(), channel: null, storage: createMemoryStorage() })
    await session.login({ email: 'a@b.c', password: 'x' })
    assert.deepEqual(await session.logout(), { ok: false, cause: 'uncertain' })
    assert.equal(session.getState().status, 'authenticated')
    session.clearLocalSession()
    assert.equal(session.getAccessToken(), null)
    assert.equal(session.getState().notice.kind, 'local-cleared')
  })
})

describe('코드 리뷰 후속 회귀', () => {
  it('세션을 지운 뒤 도착한 이전 요청의 AUTH_TOKEN_EXPIRED는 재발급으로 세션을 되살리지 않는다', async () => {
    let release
    let gated = false
    let refreshCalls = 0
    const stub = async (url) => {
      const path = new URL(url, 'http://x').pathname
      if (path.endsWith('/auth/refresh')) refreshCalls += 1
      if (path.includes('/auth/')) return Response.json({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 1800 })
      // 첫 보호 요청만 붙잡아 둔다 (회귀 시 재전송이 멈추지 않고 단언에서 실패하도록)
      if (!gated) {
        gated = true
        await new Promise((r) => (release = r))
      }
      return new Response(JSON.stringify({ code: 'AUTH_TOKEN_EXPIRED' }), {
        status: 401,
        headers: { 'Content-Type': 'application/problem+json' },
      })
    }
    for (const end of ['local-clear', 'broadcast']) {
      gated = false
      const hub = createChannelHub()
      const session = createAuthSession({ authClient: createHttpClient({ env: mockEnv(stub) }), locks: createLockManager(), channel: hub.create(), storage: createMemoryStorage() })
      await session.login({ email: 'a@b.c', password: 'x' })
      const api = createHttpClient({ env: mockEnv(stub), interceptors: createAuthInterceptors({ session }) })
      const pending = api.get('/members/me')
      await delay(5)
      if (end === 'local-clear') session.clearLocalSession()
      else {
        hub.create().postMessage({ type: 'session-ended', reason: 'logged-out' })
        await delay(5)
      }
      release()
      await assert.rejects(pending, (e) => e.status === 401)
      assert.equal(refreshCalls, 0, end)
      assert.equal(session.getState().status, 'anonymous', end)
      assert.equal(session.getAccessToken(), null, end)
    }
  })

  it('access가 만료된 상태의 로그아웃: 재발급 없이 refresh 쿠키만으로 다시 보내 종료한다', async () => {
    const { tabs } = await loggedInBrowser()
    server.control('expire-access')
    const before = server.counters()
    assert.equal((await tabs[0].session.logout()).ok, true)
    const after = server.counters()
    assert.equal(after.logout - before.logout, 2)
    assert.equal(after.refresh, before.refresh)
    assert.equal(server.mock.snapshot().sessions[0].active, false)
  })

  it('다른 탭의 새 로그인: 비로그인 탭은 새 세션을 가져오고, 이전 세션 탭은 이전 로그인을 끝낸다', async () => {
    const browser = createBrowser(server.origin)
    const hub = createChannelHub()
    const locks = createLockManager()
    const [a, b] = [1, 2].map(() => createTab(browser, { hub, locks }))
    await b.session.initialize() // 쿠키 없음 → 비로그인
    await a.session.login(credentials)
    await delay(50)
    assert.equal(b.session.getState().status, 'authenticated', '비로그인 탭은 새 쿠키로 세션을 가져온다')
    const oldToken = b.session.getAccessToken()
    await a.session.login(credentials) // 같은 브라우저에서 다시 로그인 → 새 세션
    await delay(50)
    assert.equal(b.session.getState().status, 'anonymous', '이전 세션 토큰을 이어 쓰지 않는다')
    assert.equal(b.session.getState().notice.kind, 'replaced-elsewhere')
    assert.ok(!JSON.stringify(hub.sent).includes(oldToken))
    assert.ok(hub.sent.every((m) => Object.keys(m).every((k) => ['type', 'reason', 'seq'].includes(k))))
  })

  it('Web Locks가 없으면 첫 로딩은 요청 없이 안내 없는 비로그인이다', async () => {
    const browser = createBrowser(server.origin)
    const { session } = createTab(browser, { locks: null })
    await session.initialize()
    assert.equal(session.getState().status, 'anonymous')
    assert.equal(session.getState().notice, null)
    assert.equal(server.counters().refresh, 0)
  })

  it('첫 로딩의 회전 여부 불명확은 재로그인 강요 대신 확인 실패로 안내한다', async () => {
    const browser = createBrowser(server.origin)
    const { session } = createTab(browser)
    server.control('refresh-503-proxy')
    await session.initialize()
    assert.equal(session.getState().status, 'anonymous')
    assert.equal(session.getState().notice.kind, 'startup-unknown')
  })

  it('mock 조작 경로는 JSON·같은 Origin 요청만 받는다', async () => {
    const plain = await fetch(`${server.origin}/__mock-auth/control`, { method: 'POST', body: '{"action":"revoke-all"}' })
    assert.equal(plain.status, 403)
    const cross = await fetch(`${server.origin}/__mock-auth/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: '{"action":"revoke-all"}',
    })
    assert.equal(cross.status, 403)
  })
})

describe('토큰을 가진 탭의 암묵적 재발급은 다른 로그인의 쿠키를 받지 않는다 (SCRUM-28)', () => {
  const other = { email: MOCK_ACCOUNT_2.email, password: MOCK_ACCOUNT_2.password }
  const changeInput = { currentPassword: MOCK_ACCOUNT.password, newPassword: 'synthetic-new-pass-9' }

  /** A는 알림을 아직 받지 못한 탭(채널 없음). 알림은 시험이 원하는 때에 deliver로 넣는다 */
  async function lateTab() {
    const browser = createBrowser(server.origin)
    const locks = createLockManager()
    const hub = createChannelHub()
    const a = createTab(browser, { locks, hub })
    const b = createTab(browser, { locks })
    await a.session.login(credentials)
    const sender = hub.create()
    const deliver = async (message) => {
      sender.postMessage(message)
      await flushChannelDeliveries()
      await delay(30)
    }
    return { browser, locks, hub, a, b, deliver }
  }

  it('다른 탭의 새 계정 로그인 뒤 만료 응답: 재발급·원 요청 재전송 없이 이전 세션만 끝낸다', async () => {
    const { browser, a, b, deliver } = await lateTab()
    server.control('expire-access')
    await b.session.login(other)
    const cookie = browser.cookies.get(REFRESH_COOKIE).value
    const { refresh, me } = server.counters()

    await assert.rejects(a.api.get('/members/me'), (e) => e.code === 'AUTH_UNAUTHORIZED')

    assert.equal(server.counters().refresh, refresh, '새 로그인의 쿠키를 보내지 않는다')
    assert.equal(server.counters().me - me, 1, '원 요청을 다른 계정으로 다시 보내지 않는다')
    assert.equal(a.session.getAccessToken(), null)
    assert.deepEqual(a.session.getState().notice, { kind: 'replaced-elsewhere' })
    assert.equal(browser.cookies.get(REFRESH_COOKIE).value, cookie)
    assert.equal(browser.storage.data.get(REFRESH_BARRIER_KEY), undefined)

    // 늦게 온 그 로그인 알림은 알림이 먼저였을 때와 같은 결과(이전 세션 종료, 새 계정 미채택)를 바꾸지 않는다
    await deliver({ type: 'session-started', seq: 2 })
    assert.equal(a.session.getAccessToken(), null)
    assert.equal(server.counters().refresh, refresh)
    assert.equal((await b.api.get('/members/me')).email, MOCK_ACCOUNT_2.email)

    // 그보다 뒤의 로그인 알림은 비로그인 탭의 기존 동작대로 가져온다
    await b.session.login(other)
    await deliver({ type: 'session-started', seq: 3 })
    assert.equal((await a.api.get('/members/me')).email, MOCK_ACCOUNT_2.email)
  })

  it('일시 장애 뒤의 다시 시도(토큰 보유)도 다른 로그인의 쿠키를 받지 않는다', async () => {
    const { a, b } = await lateTab()
    server.control('refresh-503')
    assert.equal((await a.session.refresh()).outcome, 'unavailable')
    await b.session.login(other)
    const { refresh } = server.counters()
    assert.equal((await a.session.refresh()).outcome, 'superseded')
    assert.equal(server.counters().refresh, refresh)
    assert.equal(a.session.getAccessToken(), null)
  })

  it('로그인 순번을 확인할 수 없으면 토큰을 가진 탭은 재발급하지 않는다', async () => {
    const { browser, a } = await lateTab()
    browser.storage.setItem(LOGIN_SEQ_KEY, 'broken')
    const { refresh } = server.counters()
    assert.equal((await a.session.refresh()).ok, false)
    assert.equal(server.counters().refresh, refresh)
    assert.deepEqual(a.session.getState().notice, { kind: 'reauth-required', cause: 'storage-unavailable' })
  })

  it('다른 탭의 비밀번호 변경(같은 로그인)만 있었으면 알림 전에도 재발급해 유지하고, 늦은 알림은 무시한다', async () => {
    const { a, b, deliver } = await lateTab()
    await b.session.initialize()
    assert.equal((await b.session.changePassword(changeInput)).outcome, 'changed')
    const again = { currentPassword: changeInput.newPassword, newPassword: 'synthetic-new-pass-10' }
    assert.equal((await b.session.changePassword(again)).outcome, 'changed')

    assert.equal((await a.session.refresh()).ok, true)
    assert.equal((await a.api.get('/members/me')).email, MOCK_ACCOUNT.email)
    const { refresh } = server.counters()
    await deliver({ type: 'session-started', seq: 2, reason: 'password-changed' })
    await deliver({ type: 'session-started', seq: 3, reason: 'password-changed' })
    assert.equal(a.session.getState().status, 'authenticated')
    assert.equal(server.counters().refresh, refresh)
  })

  it('비밀번호 변경 뒤에 새 로그인까지 있었으면 재발급하지 않는다', async () => {
    const { a, b } = await lateTab()
    await b.session.initialize()
    await b.session.changePassword(changeInput)
    await b.session.login(other)
    const { refresh } = server.counters()
    assert.equal((await a.session.refresh()).ok, false)
    assert.equal(server.counters().refresh, refresh)
    assert.equal(a.session.getAccessToken(), null)
  })

  it('먼저 시작한 암묵적 재발급이 잠금을 기다리는 동안 변경 알림이 와도 세션을 유지한다', async () => {
    const browser = createBrowser(server.origin)
    const locks = createLockManager()
    const hub = createChannelHub()
    const a = createTab(browser, { locks, hub })
    const b = createTab(browser, { locks, hub })
    await a.session.login(credentials)
    await flushChannelDeliveries()
    await b.session.initialize()
    const changing = b.session.changePassword(changeInput)
    const waiting = a.session.refresh()
    assert.equal((await changing).outcome, 'changed')
    assert.equal((await waiting).ok, true)
    await flushChannelDeliveries()
    assert.equal(a.session.getState().status, 'authenticated')
    assert.equal(a.session.getState().notice, null)
  })

  it('이전 로그인의 토큰으로 보낸 요청의 늦은 만료 응답은 새 로그인의 토큰으로 다시 보내지 않는다', async () => {
    const { a } = await lateTab()
    const stale = a.session.getAccessToken()
    await a.session.login(other)
    assert.deepEqual(await a.session.refresh({ staleToken: stale }), { ok: false, outcome: 'superseded' })
    assert.equal(server.counters().refresh, 0)

    const current = a.session.getAccessToken()
    await a.session.refresh()
    assert.deepEqual(await a.session.refresh({ staleToken: current }), { ok: true, outcome: 'ok', reused: true })
  })
})
