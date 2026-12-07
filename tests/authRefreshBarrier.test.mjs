import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createAuthSession, LOGIN_SEQ_KEY, REFRESH_BARRIER_KEY } from '../src/auth/session.js'
import { MOCK_ACCOUNT } from '../mock-server/authMock.js'
import { createBrowser, createChannelHub, createLockManager, createMemoryStorage, createTab, delay, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * 회전 여부 불명확 뒤 origin 전체 차단(refresh barrier)과 Web Locks 요청 거부 회귀 테스트 (Codex 리뷰 후속).
 * 실제 session.js·authInterceptors.js·httpClient.js(Axios) + 개발용 인증 mock(HTTP, HttpOnly 쿠키). 실제 백엔드 검증이 아니다.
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
const errorOf = (promise) => promise.then(() => null, (e) => e)

async function loggedInBrowser({ tabs = 1, hub = createChannelHub(), locks = createLockManager(), ...opts } = {}) {
  const browser = createBrowser(server.origin)
  const list = Array.from({ length: tabs }, () => createTab(browser, { locks, hub, ...opts }))
  await list[0].session.login(credentials)
  for (const tab of list.slice(1)) await tab.session.initialize()
  return { browser, tabs: list, hub, locks }
}

describe('회전 여부 불명확 차단 (origin 전체)', () => {
  for (const withChannel of [true, false]) {
    it(`타임아웃: 잠금을 기다리던 다른 탭은 표식을 보고 같은 쿠키로 요청하지 않는다 (BroadcastChannel ${withChannel ? '있음' : '없음'})`, async () => {
      const { browser, tabs, hub, locks } = await loggedInBrowser({
        tabs: 2,
        refreshTimeoutMs: 100,
        hub: withChannel ? createChannelHub() : null,
      })
      const [a, b] = tabs
      await delay(10)
      server.control('expire-access')
      server.control('refresh-timeout')
      const before = server.counters().refresh
      const first = errorOf(a.api.get('/members/me'))
      await delay(20) // B는 A가 잠금을 가진 동안 잠금을 기다린다
      const second = errorOf(b.api.get('/members/me'))
      const [ea, eb] = await Promise.all([first, second])
      await delay(20)
      assert.equal(server.counters().refresh - before, 1, '재발급 시도는 한 번뿐')
      assert.equal(ea.status, 401)
      assert.equal(eb.status, 401)
      for (const tab of tabs) {
        assert.equal(tab.session.getState().status, 'anonymous')
        assert.equal(tab.session.getAccessToken(), null)
        assert.equal(tab.session.getState().notice.kind, 'reauth-required')
      }
      assert.equal(a.session.getState().notice.cause, 'timeout')
      assert.equal(b.session.getState().notice.cause, 'uncertain-elsewhere')
      if (hub) {
        assert.ok(!hub.sent.some((m) => m.type === 'session-ended'), 'REUSED 종료가 없다')
        assert.deepEqual(
          hub.sent.filter((m) => m.type === 'refresh-uncertain'),
          [{ type: 'refresh-uncertain' }],
        )
      }
      await delay(400) // 서버는 회전을 끝내고 늦은 응답을 보냈다
      const fresh = createTab(browser, { locks, hub: hub ?? undefined })
      assert.equal((await fresh.session.initialize()).outcome, 'blocked')
      assert.equal(server.counters().refresh - before, 1, '이후 새 탭 첫 로딩도 요청하지 않는다')
      assert.equal(server.mock.snapshot().sessions[0].active, true, '재사용 검출로 서버 세션이 폐기되지 않는다')
    })
  }

  it('코드 없는 503(프록시): 동시에 만료된 두 탭 중 잠금을 기다린 탭도 다시 요청하지 않는다', async () => {
    const { browser, tabs } = await loggedInBrowser({ tabs: 2 })
    server.control('expire-access')
    server.control('refresh-503-proxy')
    const before = server.counters().refresh
    const results = await Promise.all(tabs.map((t) => errorOf(t.api.get('/members/me'))))
    assert.ok(results.every((e) => e?.status === 401))
    assert.equal(server.counters().refresh - before, 1)
    for (const tab of tabs) assert.equal(tab.session.getState().status, 'anonymous')
    const fresh = createTab(browser)
    assert.equal(fresh.session.supportsLocks, true)
    assert.equal((await fresh.session.initialize()).outcome, 'blocked')
    assert.equal(server.counters().refresh - before, 1)
  })

  it('503 AUTH_STATE_UNAVAILABLE는 표식을 남기지 않는다: 대기하던 탭은 재발급하고 두 탭 모두 로그인 유지', async () => {
    const { browser, tabs } = await loggedInBrowser({ tabs: 2 })
    server.control('expire-access')
    server.control('refresh-503')
    const before = server.counters().refresh
    const [ra, rb] = await Promise.allSettled(tabs.map((t) => t.api.get('/members/me')))
    assert.equal(ra.status, 'rejected')
    assert.equal(ra.reason.status, 503)
    assert.equal(rb.status, 'fulfilled')
    assert.equal(server.counters().refresh - before, 2)
    assert.equal(browser.storage.data.has(REFRESH_BARRIER_KEY), false)
    for (const tab of tabs) assert.equal(tab.session.getState().status, 'authenticated')
    assert.equal(tabs[0].session.getState().notice.kind, 'refresh-unavailable')
    assert.equal((await tabs[0].session.refresh()).ok, true, '나중에 다시 시도할 수 있다')
  })

  it('표식에는 비밀이 아닌 값만 있다 (토큰·쿠키·계정 정보 없음)', async () => {
    const { browser, tabs, hub } = await loggedInBrowser({ tabs: 2 })
    const tokens = tabs.map((t) => t.session.getAccessToken())
    server.control('refresh-503-proxy')
    await tabs[0].session.refresh()
    assert.deepEqual([...browser.storage.data.keys()].sort(), [LOGIN_SEQ_KEY, REFRESH_BARRIER_KEY].sort())
    assert.equal(browser.storage.data.get(LOGIN_SEQ_KEY), '1')
    const value = browser.storage.data.get(REFRESH_BARRIER_KEY)
    assert.deepEqual(Object.keys(JSON.parse(value)), ['v', 'at'])
    const secrets = [...tokens, ...[...browser.cookies.values()].map((c) => c.value), MOCK_ACCOUNT.email, MOCK_ACCOUNT.password]
    for (const secret of secrets) {
      assert.ok(!value.includes(secret))
      assert.ok(!JSON.stringify(hub.sent).includes(secret))
    }
  })

  it('잠금 안의 명시적 로그인만 표식을 지운다: 다른 탭·새 탭이 새 쿠키로 다시 세션을 얻는다', async () => {
    const { browser, tabs } = await loggedInBrowser({ tabs: 2 })
    const [a, b] = tabs
    server.control('refresh-503-proxy')
    assert.equal((await a.session.refresh()).outcome, 'uncertain')
    await delay(20)
    assert.equal(b.session.getState().status, 'anonymous')
    assert.equal(browser.storage.data.has(REFRESH_BARRIER_KEY), true)
    await assert.rejects(a.session.login({ ...credentials, password: 'wrong-password' }))
    assert.equal(browser.storage.data.has(REFRESH_BARRIER_KEY), true, '실패한 로그인은 표식을 지우지 않는다')
    await a.session.login(credentials)
    assert.equal(browser.storage.data.has(REFRESH_BARRIER_KEY), false)
    await delay(50)
    assert.equal(b.session.getState().status, 'authenticated', '비로그인 탭은 새 쿠키로 세션을 가져온다')
    const fresh = createTab(browser)
    assert.equal((await fresh.session.initialize()).ok, true)
    server.control('expire-access')
    assert.equal((await a.api.get('/members/me')).email, MOCK_ACCOUNT.email)
  })

  it('늦게 온 refresh-uncertain 알림은 그 뒤의 새 로그인을 끝내지 않는다', async () => {
    const { browser, tabs, hub } = await loggedInBrowser({ tabs: 2 })
    const [a, b] = tabs
    server.control('refresh-503-proxy')
    await a.session.refresh()
    await delay(20)
    await a.session.login(credentials)
    await delay(50)
    assert.equal(b.session.getState().status, 'authenticated')
    hub.create().postMessage({ type: 'refresh-uncertain' }) // 이전 불명확 결과의 지연된 알림
    await delay(20)
    for (const tab of tabs) assert.equal(tab.session.getState().status, 'authenticated')
    assert.equal(browser.storage.data.has(REFRESH_BARRIER_KEY), false)
  })

  it('늦게 온 session-started 알림은 그 뒤의 불명확 표식을 무시하지 않는다 (요청 없음)', async () => {
    const { tabs, hub } = await loggedInBrowser({ tabs: 2 })
    const [a, b] = tabs
    server.control('refresh-503-proxy')
    await a.session.refresh()
    await delay(20)
    const before = server.counters().refresh
    hub.create().postMessage({ type: 'session-started' }) // 이전 로그인의 지연된 알림
    await delay(30)
    assert.equal(server.counters().refresh, before)
    for (const tab of tabs) assert.equal(tab.session.getState().status, 'anonymous')
    assert.equal(b.session.getState().busy, null)
    assert.deepEqual(b.session.getState().notice, { kind: 'reauth-required', cause: 'uncertain-elsewhere' }, '재로그인 안내가 남는다')
  })

  it('로그인 뒤 그 쿠키로 세션을 얻은 탭은 늦게 도착한 그 로그인의 session-started로 세션을 끝내지 않는다', async () => {
    const { browser, tabs, hub } = await loggedInBrowser({ tabs: 2 })
    const [, b] = tabs
    await delay(20)
    assert.equal(b.session.getState().status, 'authenticated')
    const seq = Number(browser.storage.data.get(LOGIN_SEQ_KEY))
    const sender = hub.create()
    for (const late of [{ type: 'session-started', seq }, { type: 'session-started', seq: seq - 1 }]) {
      sender.postMessage(late) // 같은(또는 더 이전) 로그인의 지연된 알림
      await delay(10)
      assert.equal(b.session.getState().status, 'authenticated', JSON.stringify(late))
    }
    sender.postMessage({ type: 'session-started', seq: seq + 1 }) // 이 탭이 모르는 더 새 로그인
    await delay(30)
    assert.equal(b.session.getState().notice.kind, 'replaced-elsewhere', '더 새 로그인은 이전 세션을 끝낸다')
    const c = createTab(browser, { hub })
    await c.session.initialize()
    sender.postMessage({ type: 'session-started' }) // 순번 없는 알림(잠금 없는 로그인)은 fail closed로 이전 세션을 끝낸다
    await delay(10)
    assert.equal(c.session.getState().notice.kind, 'replaced-elsewhere')
  })

  it('표식을 읽을 수 없으면 차단으로 본다 (fail closed)', async () => {
    const { browser, tabs } = await loggedInBrowser()
    const [a] = tabs
    browser.storage.failRead = true
    const before = server.counters().refresh
    const result = await a.session.refresh()
    assert.deepEqual(result, { ok: false, outcome: 'blocked', cause: 'barrier-unreadable' })
    assert.equal(server.counters().refresh, before)
    assert.equal(a.session.getState().notice.kind, 'reauth-required')
  })

  it('저장소를 쓸 수 없는 환경: 첫 로딩은 요청 없이 비로그인, 로그인은 가능, 만료 시 자동 재발급하지 않는다', async () => {
    const { browser } = await loggedInBrowser()
    const storage = createMemoryStorage()
    storage.failRead = true
    const { session, api } = createTab(browser, { storage })
    const before = server.counters().refresh
    assert.equal((await session.initialize()).outcome, 'storage-unavailable')
    assert.equal(session.getState().notice, null)
    assert.equal(session.supportsLocks, false)
    await session.login(credentials)
    server.control('expire-access')
    await assert.rejects(api.get('/members/me'), (e) => e.status === 401)
    assert.equal(server.counters().refresh, before)
    assert.equal(session.getState().notice.cause, 'storage-unavailable')
  })

  it('표식 쓰기 실패(읽기는 가능): A-5를 보내기 전에 막는다. 동시에 만료된 두 탭·새 탭 모두 요청 없음, 저장소가 돌아오면 로그인으로 복구', async () => {
    const { browser, tabs, hub, locks } = await loggedInBrowser({ tabs: 2, refreshTimeoutMs: 100 })
    await delay(10)
    browser.storage.failWrite = true // QuotaExceededError
    server.control('expire-access')
    // (refresh-timeout을 걸어 둔 원래 재현과 같은 흐름. 여기서는 A-5가 하나도 나가지 않으므로 걸어 두면 복구 단계의 요청이 소비한다)
    const before = server.counters().refresh
    const results = await Promise.all(tabs.map((t) => errorOf(t.api.get('/members/me')))) // B는 A의 잠금 뒤에 대기
    await delay(20)
    assert.equal(server.counters().refresh - before, 0, '어느 탭도 A-5를 보내지 않는다')
    for (const [i, tab] of tabs.entries()) {
      assert.equal(results[i].status, 401)
      assert.equal(tab.session.getState().status, 'anonymous')
      assert.deepEqual(tab.session.getState().notice, { kind: 'reauth-required', cause: 'storage-unavailable' })
    }
    assert.ok(!hub.sent.some((m) => m.type === 'session-ended' || m.type === 'refresh-uncertain'))
    const fresh = createTab(browser, { locks, hub })
    assert.equal((await fresh.session.initialize()).outcome, 'storage-unavailable', '새 탭 첫 로딩도 요청하지 않는다')
    assert.equal(server.counters().refresh - before, 0)
    assert.equal(server.mock.snapshot().sessions[0].active, true, '쿠키는 소비되지 않았다')
    browser.storage.failWrite = false
    await tabs[0].session.login(credentials)
    await delay(50)
    assert.equal(tabs[1].session.getState().status, 'authenticated', '잠금 안 로그인 뒤 다른 탭이 새 쿠키로 세션을 가져온다')
    server.control('expire-access')
    assert.equal((await tabs[0].api.get('/members/me')).email, MOCK_ACCOUNT.email)
    assert.equal(browser.storage.data.has(REFRESH_BARRIER_KEY), false)
  })

  it('성공한 재발급은 요청 중 표식을 잠금 안에서 지운다: 두 탭 차례 재발급이 그대로 동작한다', async () => {
    const { browser, tabs, hub } = await loggedInBrowser({ tabs: 2 })
    server.control('refresh-slow')
    server.control('expire-access')
    const before = server.counters().refresh
    const results = await Promise.all(tabs.map((t) => t.api.get('/members/me')))
    assert.ok(results.every((r) => r.email === MOCK_ACCOUNT.email))
    assert.equal(server.counters().refresh - before, 2, '탭마다 1회, 차례로')
    assert.equal(browser.storage.data.has(REFRESH_BARRIER_KEY), false)
    assert.ok(!hub.sent.some((m) => m.type === 'session-ended' || m.type === 'refresh-uncertain'))
    for (const tab of tabs) assert.equal(tab.session.getState().status, 'authenticated')
    server.control('expire-access')
    assert.equal((await tabs[1].api.get('/members/me')).email, MOCK_ACCOUNT.email, '이후 재발급도 막히지 않는다')
  })

  it('쿠키 없는 첫 방문의 401은 요청 중 표식을 남기지 않는다 (다음 방문도 안내 없이 비로그인)', async () => {
    const browser = createBrowser(server.origin)
    for (let i = 0; i < 2; i += 1) {
      const { session } = createTab(browser)
      assert.equal((await session.initialize()).outcome, 'terminated')
      assert.equal(session.getState().status, 'anonymous')
      assert.equal(session.getState().notice, null)
      assert.equal(browser.storage.data.has(REFRESH_BARRIER_KEY), false)
    }
  })

  it('A-5 응답을 기다리는 중 탭이 비정상 종료돼도 새 탭 첫 로딩은 같은 쿠키를 보내지 않는다', async () => {
    const { browser, tabs } = await loggedInBrowser()
    server.control('refresh-slow')
    const before = server.counters().refresh
    const pending = tabs[0].session.refresh()
    await delay(20)
    assert.ok(JSON.parse(browser.storage.data.get(REFRESH_BARRIER_KEY)).pending, '보내기 전에 표식이 저장돼 있다')
    // 비정상 종료: 그 탭의 잠금은 풀리고 표식만 남는다 (새 잠금 관리자 = 이전 보유자 없음)
    const fresh = createTab(browser, { locks: createLockManager() })
    assert.deepEqual(await fresh.session.initialize(), { ok: false, outcome: 'blocked', cause: 'uncertain-elsewhere' })
    assert.equal(server.counters().refresh - before, 1)
    await pending
  })

  it('표식 지우기 실패: 이번 성공 결과는 쓰되 표식이 남아 이후 자동 재발급을 막는다 (fail closed), 로그인으로 복구', async () => {
    const backing = createMemoryStorage()
    const storage = {
      failRemove: false,
      getItem: (key) => backing.getItem(key),
      setItem: (key, value) => backing.setItem(key, value),
      removeItem(key) {
        if (storage.failRemove) throw new DOMException('denied', 'SecurityError')
        backing.removeItem(key)
      },
    }
    const { browser, tabs, locks } = await loggedInBrowser({ tabs: 2, storage })
    const [a, b] = tabs
    storage.failRemove = true
    server.control('expire-access')
    const before = server.counters().refresh
    assert.equal((await a.api.get('/members/me')).email, MOCK_ACCOUNT.email)
    assert.equal(server.counters().refresh - before, 1)
    assert.ok(backing.data.has(REFRESH_BARRIER_KEY), '지우지 못한 표식이 남는다')
    server.control('expire-access')
    await assert.rejects(b.api.get('/members/me'), (e) => e.status === 401)
    assert.equal(createTab(browser, { locks, storage }).session.getState().status, 'initializing')
    assert.equal(server.counters().refresh - before, 1, '남은 표식 때문에 다시 보내지 않는다')
    assert.equal(b.session.getState().notice.kind, 'reauth-required')
    storage.failRemove = false
    await a.session.login(credentials)
    assert.equal(backing.data.has(REFRESH_BARRIER_KEY), false)
    const fresh = createTab(browser, { locks, storage })
    assert.equal((await fresh.session.initialize()).ok, true)
  })

  it('기본 구성은 window.localStorage를 쓰고, 접근이 거부되면 자동 재발급을 하지 않는다', async () => {
    const stub = async () => Response.json({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 1800 })
    const authClient = createHttpClient({ env: mockEnv(stub) })
    const local = createMemoryStorage()
    const hadWindow = 'window' in globalThis
    try {
      globalThis.window = { localStorage: local }
      const session = createAuthSession({ authClient, locks: createLockManager(), channel: null })
      assert.equal(session.supportsLocks, true)
      local.setItem(REFRESH_BARRIER_KEY, '{"v":1,"at":0}')
      assert.equal((await session.initialize()).outcome, 'blocked')
      globalThis.window = {
        get localStorage() {
          throw new DOMException('denied', 'SecurityError')
        },
      }
      const denied = createAuthSession({ authClient, locks: createLockManager(), channel: null })
      assert.equal(denied.supportsLocks, false)
      assert.equal((await denied.initialize()).outcome, 'storage-unavailable')
    } finally {
      if (!hadWindow) delete globalThis.window
    }
  })
})

describe('Web Locks 요청 거부 (SecurityError)', () => {
  function deniedLocks({ sync = false } = {}) {
    const real = createLockManager()
    const locks = {
      deny: true,
      calls: 0,
      request(...args) {
        locks.calls += 1
        if (!locks.deny) return real.request(...args)
        const error = new DOMException('denied', 'SecurityError')
        if (sync) throw error
        return Promise.reject(error)
      },
    }
    return locks
  }

  for (const sync of [false, true]) {
    it(`세션 중 재발급 잠금이 거부되면 요청 없이 재로그인을 안내하고 다시 시도하지 않는다 (${sync ? '동기 throw' : '거부된 Promise'})`, async () => {
      const browser = createBrowser(server.origin)
      const locks = deniedLocks({ sync })
      locks.deny = false
      const { session, api } = createTab(browser, { locks })
      await session.login(credentials)
      locks.deny = true
      server.control('expire-access')
      const before = server.counters().refresh
      await assert.rejects(api.get('/members/me'), (e) => e.status === 401)
      assert.equal(server.counters().refresh, before)
      assert.equal(session.getState().status, 'anonymous')
      assert.deepEqual(session.getState().notice, { kind: 'reauth-required', cause: 'locks-unavailable' })
      assert.equal(session.supportsLocks, false)
      const calls = locks.calls
      assert.equal((await session.refresh()).outcome, 'locks-unavailable')
      assert.equal(locks.calls, calls, '거부된 뒤에는 잠금을 다시 요청하지 않는다')
      assert.equal(server.counters().refresh, before)
    })
  }

  it('첫 로딩에서 거부되면 안내 없이 비로그인. 로그인·로그아웃은 잠금 없이 동작하고, 잠금 없는 로그인은 표식을 지우지 않는다', async () => {
    const { browser } = await loggedInBrowser()
    browser.storage.setItem(REFRESH_BARRIER_KEY, '{"v":1,"at":0}')
    const locks = deniedLocks()
    const { session, api } = createTab(browser, { locks })
    const before = server.counters().refresh
    assert.equal((await session.initialize()).outcome, 'locks-unavailable')
    assert.equal(session.getState().status, 'anonymous')
    assert.equal(session.getState().notice, null)
    await session.login(credentials)
    assert.equal(session.getState().status, 'authenticated')
    assert.equal(locks.calls, 1, '로그인은 거부된 잠금을 다시 요청하지 않는다')
    assert.equal(browser.storage.data.has(REFRESH_BARRIER_KEY), true)
    server.control('expire-access')
    await assert.rejects(api.get('/members/me'), (e) => e.status === 401)
    assert.equal(server.counters().refresh, before)
    await session.login(credentials)
    assert.equal((await session.logout()).ok, true)
    assert.equal(locks.calls, 1)
    assert.equal(server.mock.snapshot().sessions.at(-1).active, false)
  })
})
