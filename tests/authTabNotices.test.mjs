import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { MOCK_ACCOUNT } from '../mock-server/authMock.js'
import { isLoginUnconfirmed } from '../src/auth/session.js'
import { createBrowser, createChannelHub, createLockManager, createTab, delay, flushChannelDeliveries, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-23 여러 탭의 세션 안내 회귀 테스트: 안내 문구가 탭의 실제 로그인 상태와 어긋나지 않아야 한다.
 * 실제 session.js를 개발용 인증 mock(HTTP)에 연결한다. 실제 백엔드·브라우저 검증이 아니다.
 */
let server
before(async () => {
  server = await startMockServer()
})
after(() => server.close())
beforeEach(() => server.control('reset'))
afterEach(() => settleAuthHarness())

const credentials = { email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password }

function openBrowser() {
  const browser = createBrowser(server.origin)
  const hub = createChannelHub()
  const locks = createLockManager()
  return { browser, hub, locks, tab: (options) => createTab(browser, { hub, locks, ...options }) }
}

/** 채널 전달과 그 알림으로 시작한 재발급이 끝날 때까지 */
async function settleTabs(...tabs) {
  await flushChannelDeliveries()
  for (let i = 0; i < 200 && tabs.some((t) => t.session.getState().busy !== null); i += 1) await delay(5)
}

describe('세션을 다시 얻은 탭에는 로그아웃 상태의 안내가 남지 않는다', () => {
  it('다른 탭의 로그아웃 → 재로그인: 두 탭 모두 로그인 상태이고 안내가 없다', async () => {
    const { tab } = openBrowser()
    const a = tab()
    const b = tab()
    await a.session.login(credentials)
    await settleTabs(a, b)
    await b.session.initialize()
    await a.session.logout()
    await settleTabs(a, b)
    assert.equal(b.session.getState().notice.kind, 'ended-elsewhere')

    await a.session.login(credentials)
    await settleTabs(a, b)
    assert.equal(b.session.getState().status, 'authenticated')
    assert.equal(b.session.getState().notice, null)
  })

  it('로그아웃한 탭이 다른 탭의 로그인으로 세션을 얻으면 "로그아웃했습니다"를 지운다', async () => {
    const { tab } = openBrowser()
    const a = tab()
    const b = tab()
    await a.session.login(credentials)
    await settleTabs(a, b)
    await a.session.logout()
    await settleTabs(a, b)
    assert.equal(a.session.getState().notice.kind, 'logged-out')

    await b.session.login(credentials)
    await settleTabs(a, b)
    assert.equal(a.session.getState().status, 'authenticated')
    assert.equal(a.session.getState().notice, null)
  })

  it('이 탭 정보만 지운 탭, 이전 로그인이 교체된 탭도 다음 로그인에서 세션을 얻으면 안내를 지운다', async () => {
    const { tab } = openBrowser()
    const a = tab()
    const cleared = tab()
    const replaced = tab()
    await a.session.login(credentials)
    await flushChannelDeliveries()
    await cleared.session.initialize()
    await replaced.session.initialize()
    cleared.session.clearLocalSession()
    await a.session.login(credentials) // replaced는 이전 세션을 끝내고, cleared는 새 세션을 가져온다
    await settleTabs(a, cleared, replaced)
    assert.equal(replaced.session.getState().notice.kind, 'replaced-elsewhere')
    assert.equal(cleared.session.getState().status, 'authenticated')
    assert.equal(cleared.session.getState().notice, null)

    await a.session.login(credentials)
    await settleTabs(a, cleared, replaced)
    assert.equal(replaced.session.getState().status, 'authenticated')
    assert.equal(replaced.session.getState().notice, null)
  })

  it('토큰을 가진 탭의 재발급 성공은 "로그아웃 다시 시도" 안내를 지우지 않는다', async () => {
    const { tab } = openBrowser()
    const a = tab()
    await a.session.login(credentials)
    server.control('logout-503')
    await a.session.logout()
    assert.equal((await a.session.refresh()).ok, true)
    assert.equal(a.session.getState().notice.kind, 'logout-failed')
  })
})

describe('첫 로딩 503의 "다시 시도" 안내 (로그인 유지 안내)', () => {
  /** 로그인한 탭 a와, 첫 로딩 재발급이 503이라 비로그인 + 다시 시도 안내인 탭 b */
  async function startupUnavailable({ channel = true } = {}) {
    const opened = openBrowser()
    const a = opened.tab()
    await a.session.login(credentials)
    await flushChannelDeliveries()
    const b = opened.tab(channel ? {} : { hub: null })
    server.control('refresh-503')
    await b.session.initialize()
    assert.equal(b.session.getState().status, 'anonymous')
    assert.deepEqual(b.session.getState().notice, { kind: 'refresh-unavailable', cause: 'unavailable', retry: 'refresh', session: 'unconfirmed' })
    assert.equal(b.session.getAccessToken(), null)
    assert.equal(isLoginUnconfirmed(b.session.getState()), true)
    return { ...opened, a, b }
  }

  it('다시 시도가 성공하면 쿠키의 세션을 복원하고 안내를 지운다', async () => {
    const { b } = await startupUnavailable()
    assert.equal((await b.session.refresh()).ok, true)
    assert.equal(b.session.getState().status, 'authenticated')
    assert.equal(b.session.getState().notice, null)
    assert.equal(isLoginUnconfirmed(b.session.getState()), false)
  })

  it('다시 시도가 또 503이면 토큰 없이 확인 실패 안내를 유지한다 (인증된 것으로 바꾸지 않음)', async () => {
    const { b } = await startupUnavailable()
    server.control('refresh-503')
    const result = await b.session.refresh()
    assert.equal(result.outcome, 'unavailable')
    assert.equal(b.session.getState().status, 'anonymous')
    assert.equal(b.session.getAccessToken(), null)
    assert.equal(b.session.getState().notice.session, 'unconfirmed')
    assert.equal((await b.session.refresh()).ok, true, '복구 뒤 다시 시도는 쿠키의 세션을 복원한다')
    assert.equal(b.session.getState().status, 'authenticated')
  })

  it('다른 탭이 로그아웃하면 "로그인 상태는 유지" 안내 대신 종료를 알린다', async () => {
    const { a, b } = await startupUnavailable()
    await a.session.logout()
    await settleTabs(a, b)
    assert.deepEqual(b.session.getState().notice, { kind: 'ended-elsewhere', cause: 'logged-out' })
    assert.equal(isLoginUnconfirmed(b.session.getState()), false)
  })

  it('다른 탭의 재발급 결과가 불명확하면 요청 없이 재로그인을 안내한다', async () => {
    const { a, b } = await startupUnavailable()
    server.control('refresh-503-proxy')
    await a.session.refresh()
    await settleTabs(a, b)
    assert.deepEqual(b.session.getState().notice, { kind: 'reauth-required', cause: 'uncertain-elsewhere' })
    assert.equal(isLoginUnconfirmed(b.session.getState()), false)
  })

  it('불명확 알림을 받지 못해도 다시 시도는 반응 없이 남지 않고 요청 없이 재로그인을 안내한다', async () => {
    const { a, b } = await startupUnavailable({ channel: false })
    server.control('refresh-503-proxy')
    await a.session.refresh()
    const before = server.counters().refresh
    assert.equal((await b.session.refresh()).outcome, 'blocked')
    assert.equal(server.counters().refresh, before)
    assert.deepEqual(b.session.getState().notice, { kind: 'reauth-required', cause: 'uncertain-elsewhere' })
  })
})
