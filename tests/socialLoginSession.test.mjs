import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { createMemoryHistory, createRouter } from 'vue-router'
import { MOCK_ACCOUNT, MOCK_ACCOUNT_2, REFRESH_COOKIE } from '../mock-server/authMock.js'
import { LOGIN_SEQ_KEY, REFRESH_BARRIER_KEY } from '../src/auth/session.js'
import { OAUTH_STARTED_KEY, runOAuthCallback, startAppSession, startSocialLogin, takeOAuthStarted } from '../src/auth/socialLogin.js'
import {
  createBrowser,
  createChannelHub,
  createLockManager,
  createMemoryStorage,
  createTab,
  delay,
  flushChannelDeliveries,
  settleAuthHarness,
  startMockServer,
} from './helpers/authHarness.mjs'

/**
 * SCRUM-28 콜백의 세션 처리: PR #41 검토 지적의 회귀 검사. 실제 session.js·vue-router를 개발용 인증 mock(HTTP)에 연결한다.
 * 실제 제공자·백엔드·브라우저 검증이 아니다.
 */
let server
before(async () => {
  server = await startMockServer()
})
after(() => server.close())
beforeEach(() => server.control('reset'))
afterEach(() => settleAuthHarness())

const first = { email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password }
const second = { email: MOCK_ACCOUNT_2.email, password: MOCK_ACCOUNT_2.password }
const OLD_MARK = '{"v":1,"at":1}'
const TEN_MINUTES = 10 * 60 * 1000

function openBrowser() {
  const browser = createBrowser(server.origin)
  const hub = createChannelHub()
  const locks = createLockManager()
  return { browser, hub, tab: (options) => createTab(browser, { hub, locks, ...options }) }
}

async function providerSetsCookie(browser, account) {
  const other = createBrowser(server.origin)
  await createTab(other).session.login(account)
  browser.cookies.set(REFRESH_COOKIE, other.cookies.get(REFRESH_COOKIE))
}

/** 로그인 화면의 버튼이 남기는 것과 같은 표시 */
function startedStorage(at) {
  const storage = createMemoryStorage()
  startSocialLogin('google', { apiBaseUrl: '/api/v1', storage, navigate: () => {}, ...(at === undefined ? {} : { now: () => at }) })
  return storage
}

/** options에 status를 undefined로 넣으면 query에 status가 없는 도착이다 */
const arrive = (session, options = {}) => {
  const { storage = createMemoryStorage(), clearAddress = () => {} } = options
  return runOAuthCallback({ status: 'status' in options ? options.status : 'SUCCESS', storage, session, clearAddress })
}

const memberId = async (tab) => (await tab.api.get('/members/me')).memberId
const refreshRequests = (browser) => browser.requests.filter((r) => r.path.endsWith('/auth/refresh'))
const reused = () => server.mock.snapshot().sessions.filter((s) => s.endedBy === 'refresh-reused')

async function settleTabs(...tabs) {
  await flushChannelDeliveries()
  for (let i = 0; i < 200 && tabs.some((t) => t.session.getState().busy !== null); i += 1) await delay(5)
}

describe('1. 콜백 화면이 세션을 시작하지 못하면 첫 로딩 복원이 대신한다', () => {
  const blank = { render: () => null }
  function appRouter(callbackComponent) {
    return createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: blank },
        { path: '/auth/oauth/callback', name: 'oauth-callback', component: callbackComponent },
      ],
    })
  }
  /** main.js의 순서: 첫 내비게이션이 시작된 뒤 startAppSession */
  function boot(router, session, storage) {
    const navigation = router.push('/auth/oauth/callback?status=SUCCESS').catch(() => {})
    startAppSession('oauth-callback', { session, storage, router })
    return navigation
  }
  const counting = () => {
    const calls = []
    return { calls, session: { initialize: async () => calls.push('initialize') } }
  }

  it('지연 로딩 실패: initializing에 머물지 않는다. 표시는 다시 열 콜백을 위해 남긴다', async () => {
    const { browser, tab } = openBrowser()
    await providerSetsCookie(browser, first)
    const arrived = tab()
    const storage = startedStorage()
    await boot(appRouter(() => Promise.reject(new Error('chunk load failed'))), arrived.session, storage)
    await delay(0)
    await settleTabs(arrived)
    assert.equal(arrived.session.getState().status, 'authenticated')
    assert.equal(refreshRequests(browser).length, 1)
    assert.notEqual(storage.getItem(OAUTH_STARTED_KEY), null)
  })

  it('마운트 전에 다른 화면으로 이동: 기존 initialize()를 한 번 실행하고 표시를 지운다', async () => {
    const { calls, session } = counting()
    const storage = startedStorage()
    let load
    const router = appRouter(() => new Promise((resolve) => (load = resolve)))
    const initial = boot(router, session, storage)
    await delay(0)
    await router.push('/')
    load?.({ default: blank })
    await initial
    await delay(0)
    assert.deepEqual(calls, ['initialize'])
    assert.equal(storage.getItem(OAUTH_STARTED_KEY), null)
  })

  it('콜백 화면에서 첫 내비게이션이 끝나면 아무것도 대신 실행하지 않는다', async () => {
    const { calls, session } = counting()
    const storage = startedStorage()
    const router = appRouter(() => Promise.resolve({ default: blank }))
    await boot(router, session, storage)
    await delay(0)
    await router.push('/') // 그 뒤의 이동에도 실행하지 않는다
    await delay(0)
    assert.deepEqual(calls, [])
    assert.notEqual(storage.getItem(OAUTH_STARTED_KEY), null)
  })
})

describe('2. 주소를 지우지 못한 경우', () => {
  const rejecting = () => Promise.reject(new Error('replace failed'))

  for (const [name, status, expected] of [
    ['SUCCESS(표시 있음)', 'SUCCESS', 'FAILED'],
    ['SUCCESS(표시 없음)', 'SUCCESS', 'FAILED'],
    ['status 없음', undefined, 'FAILED'],
    ['NEED_PROFILE', 'NEED_PROFILE', 'NEED_PROFILE'],
  ]) {
    it(`${name}: 거부하지 않고 끝나며, 요청 없이 첫 로딩 상태를 끝낸다`, async () => {
      const { browser, tab } = openBrowser()
      await providerSetsCookie(browser, first)
      browser.storage.setItem(REFRESH_BARRIER_KEY, OLD_MARK)
      const arrived = tab()
      const storage = name.includes('표시 없음') ? createMemoryStorage() : startedStorage()
      assert.equal(await arrive(arrived.session, { status, storage, clearAddress: rejecting }), expected)
      await settleTabs(arrived)
      const state = arrived.session.getState()
      assert.equal(state.status, 'anonymous')
      assert.equal(state.notice.kind, 'startup-unknown')
      assert.equal(refreshRequests(browser).length, 0, 'query가 남은 주소에서는 요청하지 않는다')
      assert.equal(browser.storage.getItem(REFRESH_BARRIER_KEY), OLD_MARK)
      assert.equal(storage.getItem(OAUTH_STARTED_KEY), null)
    })
  }
})

describe('4. 일회용 표시의 수명', () => {
  it('시작 시각을 담고, 10분까지는 유효하며 넘으면 지우고 없는 것으로 본다', () => {
    const at = 1_000_000_000
    const fresh = startedStorage(at)
    assert.equal(fresh.getItem(OAUTH_STARTED_KEY), String(at))
    assert.equal(takeOAuthStarted(fresh, at + TEN_MINUTES), at)
    const stale = startedStorage(at)
    assert.equal(takeOAuthStarted(stale, at + TEN_MINUTES + 1), null)
    assert.equal(stale.getItem(OAUTH_STARTED_KEY), null)
  })

  it('시각이 아니거나 미래 시각인 값은 없는 것으로 본다', () => {
    for (const raw of ['1', 'x', '', ' 5', String(Date.now() + 60_000)]) {
      const storage = createMemoryStorage()
      storage.setItem(OAUTH_STARTED_KEY, raw)
      assert.equal(takeOAuthStarted(storage), null, JSON.stringify(raw))
    }
  })

  it('10분이 지난 표시의 SUCCESS는 표시 없는 도착이다: 표식이 있으면 보내지 않는다', async () => {
    const { browser, tab } = openBrowser()
    await providerSetsCookie(browser, first)
    browser.storage.setItem(REFRESH_BARRIER_KEY, OLD_MARK)
    const storage = startedStorage(Date.now() - TEN_MINUTES - 1000)
    assert.equal(await arrive(tab().session, { storage }), 'FAILED')
    assert.equal(refreshRequests(browser).length, 0)
    assert.equal(browser.storage.getItem(LOGIN_SEQ_KEY), null)
  })
})

describe('5. 시작 뒤에 쓰인 표식과 진행 중인 재발급', () => {
  for (const [name, mark] of [
    ['시작 뒤의 불명확 표식', () => JSON.stringify({ v: 1, at: Date.now() })],
    ['시작 뒤의 요청 중 표식', () => JSON.stringify({ v: 1, at: Date.now(), pending: true })],
    ['시각을 알 수 없는 표식', () => 'garbage'],
  ]) {
    it(`${name}: 무시하지 않고 요청 없이 차단한다`, async () => {
      const { browser, tab } = openBrowser()
      await providerSetsCookie(browser, first)
      const storage = startedStorage(Date.now() - 1000)
      const raw = mark()
      browser.storage.setItem(REFRESH_BARRIER_KEY, raw)
      const arrived = tab()
      assert.equal(await arrive(arrived.session, { storage }), 'FAILED')
      assert.equal(refreshRequests(browser).length, 0)
      assert.equal(browser.storage.getItem(REFRESH_BARRIER_KEY), raw)
      assert.equal(browser.storage.getItem(LOGIN_SEQ_KEY), null)
      assert.equal(arrived.session.getState().status, 'anonymous')
      assert.equal(arrived.session.getState().notice.kind, 'startup-unknown')
    })
  }

  it('진행 중이던 재발급의 응답이 유실되면 소비된 쿠키로 다시 보내지 않는다 (AUTH_REFRESH_REUSED 없음)', async () => {
    const { browser, tab } = openBrowser()
    await providerSetsCookie(browser, first)
    server.control('refresh-timeout')
    const arrived = tab({ refreshTimeoutMs: 50 })
    const startedAt = Date.now() - 1000
    const initial = arrived.session.initialize()
    const external = await arrived.session.completeExternalLogin({ startedAt })
    await initial
    await delay(500) // mock이 늦은 응답을 끝낼 때까지
    assert.equal(external.ok, false)
    assert.equal(refreshRequests(browser).length, 1)
    assert.deepEqual(reused(), [])
  })

  it('진행 중이던 재발급이 성공하면 A-5를 다시 보내지 않고 순번 증가·session-started로 완료한다', async () => {
    const { browser, hub, tab } = openBrowser()
    const old = tab({ hub: null })
    await old.session.login(first)
    const seqBefore = Number(browser.storage.getItem(LOGIN_SEQ_KEY))
    await providerSetsCookie(browser, second)
    const arrived = tab()
    const initial = arrived.session.initialize()
    const external = arrived.session.completeExternalLogin({ startedAt: Date.now() - 1000 })
    const twice = arrived.session.completeExternalLogin({ startedAt: Date.now() - 1000 })
    assert.equal((await initial).ok, true)
    assert.equal((await external).ok, true)
    assert.equal((await twice).ok, true)
    assert.equal(refreshRequests(browser).length, 1)
    assert.equal(arrived.session.getState().status, 'authenticated')
    assert.equal(browser.storage.getItem(LOGIN_SEQ_KEY), String(seqBefore + 1))
    assert.equal(browser.storage.getItem(REFRESH_BARRIER_KEY), null)
    assert.deepEqual(hub.sent, [{ type: 'session-started', seq: seqBefore + 1 }])
    assert.equal((await old.session.refresh()).outcome, 'superseded')
    assert.equal((await arrived.session.refresh()).ok, true, '완료한 탭은 자기 순번으로 계속 재발급한다')
  })

  it('진행 중이던 재발급이 안전한 503이면 곧바로 다시 보내지 않고 다시 시도를 기다린다', async () => {
    const { browser, tab } = openBrowser()
    await providerSetsCookie(browser, first)
    server.control('refresh-503')
    const arrived = tab()
    const initial = arrived.session.initialize()
    const external = await arrived.session.completeExternalLogin({ startedAt: Date.now() })
    await initial
    assert.equal(external.outcome, 'unavailable')
    assert.equal(refreshRequests(browser).length, 1)
    assert.equal((await arrived.session.refresh()).ok, true)
    assert.equal(browser.storage.getItem(LOGIN_SEQ_KEY), '1')
  })
})

describe('6. 표시 있는 SUCCESS의 A-5가 503이면 재발급만 다시 시도한다', () => {
  for (const [name, mark] of [['표식 없음', null], ['이전 표식 있음', OLD_MARK]]) {
    it(`${name}: 다시 시도 성공은 처음 성공과 같다 (표식 해제·순번 증가·알림, 이전 계정 탭 종료)`, async () => {
      const { browser, hub, tab } = openBrowser()
      const old = tab()
      await old.session.login(first)
      const oldMember = await memberId(old)
      await providerSetsCookie(browser, second)
      if (mark) browser.storage.setItem(REFRESH_BARRIER_KEY, mark)
      hub.sent.length = 0
      server.control('refresh-503')
      const arrived = tab()
      assert.equal(await arrive(arrived.session, { storage: startedStorage() }), 'UNAVAILABLE')
      assert.deepEqual(arrived.session.getState().notice, { kind: 'refresh-unavailable', cause: 'unavailable', retry: 'refresh', session: 'unconfirmed' })
      assert.equal(arrived.session.getState().status, 'anonymous')
      assert.equal(browser.storage.getItem(REFRESH_BARRIER_KEY), mark)
      assert.equal(browser.storage.getItem(LOGIN_SEQ_KEY), '1')
      assert.deepEqual(hub.sent, [])

      server.control('refresh-503') // 다시 시도도 503이면 같은 상태로 남는다
      assert.equal((await arrived.session.refresh()).outcome, 'unavailable')
      assert.equal(browser.storage.getItem(REFRESH_BARRIER_KEY), mark)

      assert.equal((await arrived.session.refresh()).ok, true)
      await settleTabs(old, arrived)
      assert.equal(arrived.session.getState().status, 'authenticated')
      assert.equal(arrived.session.getState().notice, null)
      assert.notEqual(await memberId(arrived), oldMember)
      assert.equal(browser.storage.getItem(REFRESH_BARRIER_KEY), null)
      assert.equal(browser.storage.getItem(LOGIN_SEQ_KEY), '2')
      assert.deepEqual(hub.sent, [{ type: 'session-started', seq: 2 }])
      assert.equal(old.session.getState().notice.kind, 'replaced-elsewhere')
      assert.equal(refreshRequests(browser).length, 3)
    })
  }

  it('503과 다시 시도 사이에 새 계정 토큰을 받은 이전 계정 탭도 다시 시도가 성공하면 끝난다', async () => {
    const { browser, tab } = openBrowser()
    const old = tab()
    await old.session.login(first)
    const oldMember = await memberId(old)
    await providerSetsCookie(browser, second)
    server.control('refresh-503')
    const arrived = tab()
    assert.equal(await arrive(arrived.session, { storage: startedStorage() }), 'UNAVAILABLE')
    assert.equal((await old.session.refresh()).ok, true)
    assert.notEqual(await memberId(old), oldMember, '다시 시도 전의 틈은 남는다 (알려진 한계)')
    assert.equal((await arrived.session.refresh()).ok, true)
    await settleTabs(old, arrived)
    assert.equal(old.session.getState().notice.kind, 'replaced-elsewhere')
    assert.equal(old.session.getAccessToken(), null)
  })

  it('그 사이 시작 뒤의 불명확 표식이 생기면 다시 시도는 보내지 않는다', async () => {
    const { browser, tab } = openBrowser()
    await providerSetsCookie(browser, first)
    server.control('refresh-503')
    const arrived = tab()
    assert.equal(await arrive(arrived.session, { storage: startedStorage(Date.now() - 1000) }), 'UNAVAILABLE')
    browser.storage.setItem(REFRESH_BARRIER_KEY, JSON.stringify({ v: 1, at: Date.now() }))
    assert.equal((await arrived.session.refresh()).outcome, 'blocked')
    assert.equal(refreshRequests(browser).length, 1)
    assert.equal(arrived.session.getState().notice.kind, 'reauth-required')
  })

  it('다른 탭이 그 사이 이메일 로그인하면 그 세션을 가져오며 순번을 다시 올리지 않는다 (알림 있음)', async () => {
    const { browser, tab } = openBrowser()
    await providerSetsCookie(browser, first)
    server.control('refresh-503')
    const arrived = tab()
    assert.equal(await arrive(arrived.session, { storage: startedStorage() }), 'UNAVAILABLE')
    const other = tab()
    await other.session.login(second)
    await settleTabs(arrived, other)
    assert.equal(arrived.session.getState().status, 'authenticated')
    assert.equal(other.session.getState().status, 'authenticated')
    assert.equal(browser.storage.getItem(LOGIN_SEQ_KEY), '1')
  })

  it('알림이 아직 안 왔어도 순번이 달라졌으면 다시 시도는 기존 재발급만 쓴다', async () => {
    const { browser, tab } = openBrowser()
    await providerSetsCookie(browser, first)
    server.control('refresh-503')
    const arrived = tab({ hub: null })
    assert.equal(await arrive(arrived.session, { storage: startedStorage() }), 'UNAVAILABLE')
    const other = tab({ hub: null })
    await other.session.login(second)
    assert.equal((await arrived.session.refresh()).ok, true)
    assert.equal(browser.storage.getItem(LOGIN_SEQ_KEY), '1')
  })

  it('다시 시도의 응답이 유실되면 불명확 표식을 남기고 더 보내지 않는다', async () => {
    const { browser, tab } = openBrowser()
    await providerSetsCookie(browser, first)
    server.control('refresh-503')
    const arrived = tab({ refreshTimeoutMs: 50 })
    assert.equal(await arrive(arrived.session, { storage: startedStorage() }), 'UNAVAILABLE')
    server.control('refresh-timeout')
    assert.equal((await arrived.session.refresh()).outcome, 'uncertain')
    await delay(500)
    assert.equal((await arrived.session.refresh()).outcome, 'blocked')
    assert.equal(refreshRequests(browser).length, 2)
    assert.deepEqual(reused(), [])
  })
})

describe('7. SUCCESS가 아닌 도착과 이미 있는 세션', () => {
  for (const status of [undefined, 'nope', ['SUCCESS', 'SUCCESS']]) {
    it(`status ${JSON.stringify(status)}: 복원 결과가 로그인 상태면 SIGNED_IN, 쿠키가 없으면 FAILED`, async () => {
      const { browser, tab } = openBrowser()
      await providerSetsCookie(browser, first)
      assert.equal(await arrive(tab().session, { status }), 'SIGNED_IN')
      assert.equal(browser.storage.getItem(LOGIN_SEQ_KEY), null)
      assert.equal(await arrive(openBrowser().tab().session, { status }), 'FAILED')
    })
  }

  it('이미 로그인한 탭이 query 없는 콜백으로 돌아오면 요청 없이 SIGNED_IN', async () => {
    const { browser, tab } = openBrowser()
    const signedIn = tab()
    await signedIn.session.login(first)
    assert.equal(await arrive(signedIn.session, { status: undefined }), 'SIGNED_IN')
    assert.equal(refreshRequests(browser).length, 0)
  })

  for (const status of ['NEED_PROFILE', 'NEED_EMAIL_VERIFICATION', 'EMAIL_CONFLICT', 'FAILED']) {
    it(`A-8이 명시한 ${status}는 로그인 상태여도 그대로다`, async () => {
      const { tab } = openBrowser()
      const signedIn = tab()
      await signedIn.session.login(first)
      assert.equal(await arrive(signedIn.session, { status }), status)
    })
  }
})

describe('8. 이미 로그인한 탭의 completeExternalLogin', () => {
  for (const control of [null, 'refresh-503']) {
    it(`${control ?? '정상 서버'}: 이전 세션을 유지하지 않고, 요청·다른 탭 알림 없이 끝낸다`, async () => {
      const { browser, hub, tab } = openBrowser()
      const held = tab()
      await held.session.login(first)
      await providerSetsCookie(browser, second)
      if (control) server.control(control)
      hub.sent.length = 0
      const result = await held.session.completeExternalLogin({ startedAt: Date.now() })
      assert.equal(result.ok, false)
      assert.equal(held.session.getState().status, 'anonymous')
      assert.equal(held.session.getAccessToken(), null)
      assert.equal(held.session.getState().notice.kind, 'reauth-required')
      assert.equal(refreshRequests(browser).length, 0)
      assert.deepEqual(hub.sent, [])
    })
  }
})
