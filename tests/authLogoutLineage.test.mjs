import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { LOGIN_SEQ_KEY } from '../src/auth/session.js'
import { MOCK_ACCOUNT, MOCK_ACCOUNT_2, REFRESH_COOKIE } from '../mock-server/authMock.js'
import { createBrowser, createChannelHub, createLockManager, createTab, delay, flushChannelDeliveries, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-28 명시적 로그아웃(A-6)과 다른 탭의 새 로그인 사이의 경합 회귀 테스트.
 * 실제 session.js를 개발용 인증 mock(HTTP, HttpOnly 쿠키)과 Web Locks·BroadcastChannel 대역에 연결한다. 실제 백엔드·브라우저 검증이 아니다.
 * mock의 A-6은 BE와 달리 access와 쿠키의 세션이 달라도 400을 주지 않으므로, 여기서는 요청을 보냈는지 자체를 확인한다.
 */
let server
before(async () => {
  server = await startMockServer()
})
after(() => server.close())
beforeEach(() => server.control('reset'))
afterEach(() => settleAuthHarness())

const LOCK = 'agrihungry-auth-session'
const credentials = { email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password }
const other = { email: MOCK_ACCOUNT_2.email, password: MOCK_ACCOUNT_2.password }
const changeInput = { currentPassword: MOCK_ACCOUNT.password, newPassword: 'synthetic-new-pass-9' }
const notSent = { kind: 'replaced-elsewhere', cause: 'logout-not-sent' }

const logoutRequests = (browser) => browser.requests.filter((r) => r.path === '/api/v1/auth/logout')

/** A는 로그인했고 B의 알림을 받지 않는다(알림이 아직 안 온 탭). 알림은 deliver로 원하는 때에 넣는다 */
async function staleTab({ aOptions = {} } = {}) {
  const browser = createBrowser(server.origin)
  const locks = createLockManager()
  const hub = createChannelHub()
  const a = createTab(browser, { locks, hub, ...aOptions })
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

/** 새 로그인 B는 그대로이고, A는 서버 폐기를 주장하지 않은 채 이전 로그인만 끝냈는지 */
async function assertNewLoginUntouched({ browser, hub, a, b }, cookie) {
  assert.equal(logoutRequests(browser).length, 0, 'A-6을 보내지 않는다')
  assert.equal(browser.cookies.get(REFRESH_COOKIE)?.value, cookie, '새 로그인의 쿠키가 남는다')
  assert.deepEqual(server.mock.snapshot().sessions.map((s) => s.active), [true, true])
  assert.equal(a.session.getAccessToken(), null)
  assert.deepEqual(a.session.getState().notice, notSent)
  assert.ok(!hub.sent.some((m) => m.type === 'session-ended'), '다른 탭을 끝내지 않는다')
  assert.equal(b.session.getState().status, 'authenticated')
  assert.equal((await b.api.get('/members/me')).email, MOCK_ACCOUNT_2.email)
}

describe('다른 로그인의 쿠키에는 A-6을 보내지 않는다', () => {
  for (const expired of [false, true]) {
    it(`알림 전 이전 탭의 로그아웃 (access ${expired ? '만료: 쿠키만 보내게 되는 경우' : '유효'})`, async () => {
      let clock = Date.now()
      const tabs = await staleTab({ aOptions: { now: () => clock } })
      await tabs.b.session.login(other)
      const cookie = tabs.browser.cookies.get(REFRESH_COOKIE).value
      if (expired) clock += 31 * 60_000

      assert.deepEqual(await tabs.a.session.logout(), { ok: false, cause: 'superseded' })

      await assertNewLoginUntouched(tabs, cookie)
      const { refresh } = server.counters()
      await tabs.deliver({ type: 'session-started', seq: 2 })
      assert.equal(tabs.a.session.getAccessToken(), null, '늦은 알림으로 다른 로그인을 가져오지 않는다')
      assert.equal(server.counters().refresh, refresh)
    })
  }

  for (const noticeFirst of [false, true]) {
    it(`다른 탭의 로그인이 잠금을 잡은 동안 누른 로그아웃 (알림이 ${noticeFirst ? '잠금 부여보다 먼저' : '늦게'} 도착)`, async () => {
      const tabs = await staleTab()
      const login = tabs.b.session.login(other)
      // 로그인과 로그아웃의 잠금 사이에 알림이 도착하는 순서를 만든다
      const between = tabs.locks.request(LOCK, async () => {
        if (noticeFirst) await tabs.deliver({ type: 'session-started', seq: 2 })
      })
      const leaving = tabs.a.session.logout()
      await Promise.all([login, between])
      assert.deepEqual(await leaving, { ok: false, cause: 'superseded' })
      if (!noticeFirst) await tabs.deliver({ type: 'session-started', seq: 2 })
      await assertNewLoginUntouched(tabs, tabs.browser.cookies.get(REFRESH_COOKIE).value)
    })
  }

  it('먼저 대기하던 이 탭의 재발급이 다른 로그인을 발견해도 뒤따른 로그아웃은 보내지 않는다', async () => {
    const tabs = await staleTab()
    const login = tabs.b.session.login(other)
    const refreshing = tabs.a.session.refresh()
    const leaving = tabs.a.session.logout()
    await login
    assert.equal((await refreshing).outcome, 'superseded')
    assert.equal((await leaving).ok, false)
    await assertNewLoginUntouched(tabs, tabs.browser.cookies.get(REFRESH_COOKIE).value)
  })

  it('먼저 대기하던 이 탭의 새 로그인은 그 전에 누른 로그아웃이 끝내지 않는다', async () => {
    const { browser, a } = await staleTab()
    const login = a.session.login(other)
    const leaving = a.session.logout()
    await login
    assert.equal((await leaving).ok, false)
    assert.equal(logoutRequests(browser).length, 0)
    assert.equal((await a.api.get('/members/me')).email, MOCK_ACCOUNT_2.email)
  })

  it('비밀번호 변경 결과가 불명이던 이전 탭: 보내지 않고 어느 비밀번호로 확인할지 안내를 남긴다', async () => {
    const { browser, a, b } = await staleTab()
    server.control('password-unknown')
    assert.equal((await a.session.changePassword(changeInput)).outcome, 'outcome-unknown')
    await b.session.login(other)

    assert.equal((await a.session.logout()).ok, false)

    assert.equal(logoutRequests(browser).length, 0)
    assert.deepEqual(a.session.getState().notice, { kind: 'reauth-required', cause: 'password-uncertain' })
    assert.equal((await b.api.get('/members/me')).email, MOCK_ACCOUNT_2.email)
  })

  it('로그인 순번을 읽을 수 없으면 보내지 않고 로그인 상태를 유지한다. 확인되면 다시 시도할 수 있다', async () => {
    const { browser, a } = await staleTab()
    browser.storage.setItem(LOGIN_SEQ_KEY, 'broken')

    assert.deepEqual(await a.session.logout(), { ok: false, cause: 'unverifiable' })

    assert.equal(logoutRequests(browser).length, 0)
    assert.equal(a.session.getState().status, 'authenticated')
    assert.deepEqual(a.session.getState().notice, { kind: 'logout-failed', cause: 'unverifiable', retry: 'logout' })
    browser.storage.setItem(LOGIN_SEQ_KEY, '1')
    assert.deepEqual(await a.session.logout(), { ok: true })
  })
})

describe('같은 로그인의 로그아웃은 그대로 보낸다', () => {
  it('다른 탭의 재발급·비밀번호 변경 뒤(알림 전)에도 서버 세션을 폐기한다', async () => {
    const { browser, a, b } = await staleTab()
    await b.session.initialize()
    assert.equal((await b.session.changePassword(changeInput)).outcome, 'changed')

    assert.deepEqual(await a.session.logout(), { ok: true })

    assert.deepEqual(a.session.getState().notice, { kind: 'logged-out' })
    assert.equal(server.mock.snapshot().sessions[0].active, false)
    assert.equal(browser.cookies.get(REFRESH_COOKIE), undefined)
  })

  it('이 탭의 비밀번호 변경 뒤에 대기한 로그아웃도 보낸다', async () => {
    const { a } = await staleTab()
    const changing = a.session.changePassword(changeInput)
    const leaving = a.session.logout()
    assert.equal((await changing).outcome, 'changed')
    assert.deepEqual(await leaving, { ok: true })
    assert.equal(server.mock.snapshot().sessions[0].active, false)
  })

  it('다른 탭이 먼저 로그아웃해 대기 중 세션이 끝나도 로그아웃 완료로 처리한다', async () => {
    const browser = createBrowser(server.origin)
    const locks = createLockManager()
    const hub = createChannelHub()
    const a = createTab(browser, { locks, hub })
    const b = createTab(browser, { locks, hub })
    await a.session.login(credentials)
    await flushChannelDeliveries()
    await b.session.initialize()

    const first = b.session.logout()
    const between = locks.request(LOCK, () => flushChannelDeliveries())
    const second = a.session.logout()
    await between

    assert.deepEqual(await first, { ok: true })
    assert.deepEqual(await second, { ok: true })
    assert.equal(a.session.getState().notice.kind, 'logged-out')
    assert.equal(logoutRequests(browser).length, 2)
  })
})

describe('세션이 끝난 탭의 로그아웃 다시 시도', () => {
  /** A의 로그아웃이 503으로 실패하는 동안 A의 세션이 다른 신호로 끝난 상태 */
  async function failedAfterSessionEnded() {
    const tabs = await staleTab()
    server.control('logout-503')
    server.holdRequests('/auth/logout', 2, { maxWaitMs: 150 })
    const leaving = tabs.a.session.logout()
    await tabs.deliver({ type: 'session-ended', reason: 'unauthorized', seq: 1 })
    assert.deepEqual(await leaving, { ok: false, cause: 'unavailable' })
    assert.equal(tabs.a.session.getAccessToken(), null)
    assert.equal(tabs.a.session.getState().notice.kind, 'logout-failed', '확인하지 못한 결과 안내는 남는다')
    return tabs
  }

  it('그 뒤 새 로그인이 있었으면 쿠키만으로 보내지 않는다', async () => {
    const { browser, a, b } = await failedAfterSessionEnded()
    await b.session.login(other)
    const cookie = browser.cookies.get(REFRESH_COOKIE).value

    assert.equal((await a.session.logout()).ok, false)

    assert.equal(logoutRequests(browser).length, 1)
    assert.equal(browser.cookies.get(REFRESH_COOKIE).value, cookie)
    assert.deepEqual(a.session.getState().notice, notSent)
    assert.equal((await b.api.get('/members/me')).email, MOCK_ACCOUNT_2.email)
  })

  it('같은 로그인이면 보낸다', async () => {
    const { browser, a } = await failedAfterSessionEnded()
    assert.deepEqual(await a.session.logout(), { ok: true })
    assert.equal(logoutRequests(browser).length, 2)
    assert.equal(server.mock.snapshot().sessions[0].active, false)
  })

  it('새 로그인 알림으로 새 세션을 가져온 탭에는 이전 로그아웃의 다시 시도 안내가 남지 않는다', async () => {
    const tabs = await failedAfterSessionEnded()
    await tabs.b.session.login(other)
    await tabs.deliver({ type: 'session-started', seq: 2 })
    assert.equal(tabs.a.session.getState().status, 'authenticated')
    assert.equal(tabs.a.session.getState().notice, null)
  })
})

describe('순번을 쓸 수 없는 탭 (저장소 불가)', () => {
  it('세션이 그대로면 기존대로 보내고, 대기 중 새 로그인으로 끝났으면 보내지 않는다', async () => {
    const browser = createBrowser(server.origin)
    browser.storage.failRead = true
    const locks = createLockManager()
    const hub = createChannelHub()
    const a = createTab(browser, { locks, hub })
    const b = createTab(browser, { locks })
    await a.session.login(credentials)
    assert.deepEqual(await a.session.logout(), { ok: true })

    await a.session.login(credentials)
    const sender = hub.create()
    const login = b.session.login(other)
    const between = locks.request(LOCK, async () => {
      sender.postMessage({ type: 'session-started' })
      await flushChannelDeliveries()
    })
    const leaving = a.session.logout()
    await Promise.all([login, between])

    assert.deepEqual(await leaving, { ok: false, cause: 'unverifiable' })
    assert.equal(logoutRequests(browser).length, 1)
    assert.deepEqual(a.session.getState().notice, { kind: 'replaced-elsewhere' })
    assert.equal((await b.api.get('/members/me')).email, MOCK_ACCOUNT_2.email)
  })
})
