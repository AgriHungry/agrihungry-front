import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { describePasswordResult, validateNewPassword, validatePasswordChange } from '../src/auth/passwordChange.js'
import { classifyPasswordFailure, createAuthSession, LOGIN_SEQ_KEY, REFRESH_BARRIER_KEY } from '../src/auth/session.js'
import { MOCK_ACCOUNT, MOCK_ACCOUNT_2, REFRESH_COOKIE } from '../mock-server/authMock.js'
import { createBrowser, createChannelHub, createLockManager, createMemoryStorage, createTab, delay, flushChannelDeliveries, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-28 M-5 비밀번호 변경의 세션 반영 회귀 테스트.
 * 실제 session.js·authInterceptors.js·httpClient.js(Axios)를 개발용 인증 mock(HTTP, HttpOnly 쿠키)에 연결한다. 실제 백엔드 검증이 아니다.
 */
let server
before(async () => {
  server = await startMockServer()
})
after(() => server.close())
beforeEach(() => server.control('reset'))
let openGates = []
afterEach(async () => {
  for (const release of openGates.splice(0)) release() // 단언이 실패해도 붙잡은 응답이 남지 않게 한다
  await settleAuthHarness()
})

const M5 = '/api/v1/members/me/password'
const credentials = { email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password }
const NEW_PASSWORD = 'synthetic-new-pass-9'
const change = { currentPassword: MOCK_ACCOUNT.password, newPassword: NEW_PASSWORD }

/** M-5 응답(쿠키 적용까지 끝난 상태)을 붙잡을 수 있는 브라우저: 서버 커밋 뒤, FE가 응답을 받기 전의 구간을 만든다 */
function gatedBrowser() {
  const browser = createBrowser(server.origin)
  const inner = browser.fetch
  let gate = null
  browser.fetch = async (input, init) => {
    const response = await inner(input, init)
    if (gate && String(input).endsWith('/members/me/password')) {
      const current = gate
      gate = null
      current.arrived()
      await current.opened
    }
    return response
  }
  browser.holdPasswordResponse = () => {
    let arrived
    let release
    const reached = new Promise((resolve) => (arrived = resolve))
    const opened = new Promise((resolve) => (release = resolve))
    gate = { arrived, opened }
    openGates.push(release)
    return { reached, release }
  }
  return browser
}

async function loggedIn({ tabs = 1, browser = gatedBrowser(), hub = createChannelHub(), locks = createLockManager(), ...opts } = {}) {
  const list = Array.from({ length: tabs }, () => createTab(browser, { locks, hub, ...opts }))
  await list[0].session.login(credentials)
  await flushChannelDeliveries()
  for (const tab of list.slice(1)) await tab.session.initialize()
  return { browser, tabs: list, hub, locks }
}

/** 상태가 바뀐 순서를 모은다 */
function watchStatus(session) {
  const seen = []
  session.subscribe((state) => seen.push(state.status))
  return seen
}

async function until(condition, message) {
  for (let i = 0; i < 400; i += 1) {
    if (condition()) return
    await delay(5)
  }
  assert.fail(`조건을 기다리다 끝남: ${message}`)
}

const passwordRequests = (browser) => browser.requests.filter((r) => r.path === M5)

describe('M-5 정상 200: 새 토큰 반영과 현재 기기 유지', () => {
  it('새 토큰·회전 쿠키로 로그인을 유지하고, 다른 기기 세션은 끝난다', async () => {
    const otherDevice = createTab(createBrowser(server.origin))
    await otherDevice.session.login(credentials)
    const { browser, tabs } = await loggedIn()
    const [a] = tabs
    const oldToken = a.session.getAccessToken()
    const oldCookie = browser.cookies.get(REFRESH_COOKIE).value

    const result = await a.session.changePassword(change)

    assert.deepEqual(result, { ok: true, outcome: 'changed' })
    assert.equal(a.session.getState().status, 'authenticated')
    assert.equal(a.session.getState().notice, null)
    assert.equal(a.session.getState().busy, null)
    assert.notEqual(a.session.getAccessToken(), oldToken)
    assert.notEqual(browser.cookies.get(REFRESH_COOKIE).value, oldCookie)
    assert.equal(browser.storage.data.get(REFRESH_BARRIER_KEY), undefined)
    assert.equal((await a.api.get('/members/me')).email, MOCK_ACCOUNT.email)
    assert.equal((await a.session.refresh()).ok, true, '새 쿠키로 재발급할 수 있다')
    await assert.rejects(otherDevice.api.get('/members/me'), (e) => e.code === 'AUTH_UNAUTHORIZED')
  })

  it('요청은 Bearer + credentials include + JSON 본문 한 번이고, 비밀번호·토큰은 저장소·탭 알림·상태·URL에 없다', async () => {
    const { browser, tabs, hub } = await loggedIn({ tabs: 2 })
    const [a, b] = tabs
    const oldToken = a.session.getAccessToken()
    await a.session.changePassword(change)
    await flushChannelDeliveries()
    await until(() => b.session.getState().busy === null, 'B의 재발급 종료')

    const [request, ...rest] = passwordRequests(browser)
    assert.equal(rest.length, 0)
    assert.equal(request.method, 'PATCH')
    assert.equal(request.credentials, 'include', '교차 출처에서도 새 쿠키가 적용되어야 한다')
    assert.equal(request.headers.get('Authorization'), `Bearer ${oldToken}`)
    assert.equal(request.headers.get('content-type'), 'application/json')
    assert.deepEqual(JSON.parse(request.body), change)

    const exposed = JSON.stringify([
      [...browser.storage.data],
      hub.sent,
      a.session.getState(),
      b.session.getState(),
      browser.requests.map((r) => r.url),
    ])
    for (const secret of [MOCK_ACCOUNT.password, NEW_PASSWORD, oldToken, a.session.getAccessToken()]) {
      assert.ok(!exposed.includes(secret))
    }
    assert.ok(hub.sent.every((m) => Object.keys(m).every((k) => ['type', 'reason', 'seq'].includes(k))))
  })

  it('다른 탭은 로그아웃을 거치지 않고 새 쿠키로 새 토큰을 받는다', async () => {
    const { tabs, hub } = await loggedIn({ tabs: 2 })
    const [a, b] = tabs
    const oldToken = b.session.getAccessToken()
    const statuses = watchStatus(b.session)
    const refreshes = server.counters().refresh

    await a.session.changePassword(change)
    await flushChannelDeliveries()
    await until(() => b.session.getAccessToken() !== oldToken && b.session.getState().busy === null, 'B의 새 토큰')

    assert.deepEqual(hub.sent.at(-1), { type: 'session-started', seq: 2, reason: 'password-changed' })
    assert.equal(server.counters().refresh - refreshes, 1)
    assert.ok(!statuses.includes('anonymous'), statuses.join())
    assert.equal(b.session.getState().notice, null)
    assert.equal((await b.api.get('/members/me')).email, MOCK_ACCOUNT.email)
    assert.equal((await a.api.get('/members/me')).email, MOCK_ACCOUNT.email)
  })

  it('새 토큰을 받는 중인 다른 탭이 이전 토큰으로 401을 받아도 끝내지 않는다', async () => {
    const { tabs } = await loggedIn({ tabs: 2 })
    const [a, b] = tabs
    const oldToken = b.session.getAccessToken()
    const statuses = watchStatus(b.session)
    server.control('refresh-slow')
    await a.session.changePassword(change)
    await flushChannelDeliveries()
    assert.equal(b.session.getAccessToken(), oldToken, '아직 재발급 중')
    await assert.rejects(b.api.get('/members/me'), (e) => e.code === 'AUTH_UNAUTHORIZED')
    await until(() => b.session.getAccessToken() !== oldToken && b.session.getState().busy === null, 'B의 새 토큰')
    assert.ok(!statuses.includes('anonymous'), statuses.join())
    assert.equal(a.session.getState().status, 'authenticated')
  })

  it('중복 호출은 요청 하나를 공유한다', async () => {
    const { browser, tabs } = await loggedIn()
    const [first, second] = [tabs[0].session.changePassword(change), tabs[0].session.changePassword(change)]
    assert.equal(first, second)
    assert.equal(tabs[0].session.getState().busy, 'changing-password')
    await first
    assert.equal(passwordRequests(browser).length, 1)
  })

  it('access가 만료돼 인증 단계에서 거절되면 공통 재발급 뒤 한 번만 다시 보낸다', async () => {
    const { browser, tabs } = await loggedIn()
    const refreshes = server.counters().refresh
    server.control('expire-access')
    assert.equal((await tabs[0].session.changePassword(change)).outcome, 'changed')
    assert.equal(passwordRequests(browser).length, 2)
    assert.equal(server.counters().refresh - refreshes, 1)
    assert.equal(tabs[0].session.getState().status, 'authenticated')
  })

  it('만료 뒤 재발급이 503이면 다시 보내지 않고 세션을 유지한다', async () => {
    const { browser, tabs } = await loggedIn()
    server.control('expire-access')
    server.control('refresh-503')
    assert.deepEqual(await tabs[0].session.changePassword(change), { ok: false, outcome: 'unavailable' })
    assert.equal(passwordRequests(browser).length, 1)
    assert.equal(tabs[0].session.getState().status, 'authenticated')
  })
})

describe('M-5 재로그인 필요·거절·503: 자동 재시도 없음', () => {
  it('200 재로그인 필요: 세션을 끝내고 같은 로그인의 다른 탭도 끝낸다', async () => {
    const { browser, tabs } = await loggedIn({ tabs: 2 })
    const [a, b] = tabs
    const refreshes = server.counters().refresh
    server.control('password-reauth')
    assert.deepEqual(await a.session.changePassword(change), { ok: true, outcome: 'reauth-required' })
    await flushChannelDeliveries()
    for (const tab of tabs) {
      assert.equal(tab.session.getState().status, 'anonymous')
      assert.equal(tab.session.getAccessToken(), null)
    }
    assert.deepEqual(a.session.getState().notice, { kind: 'reauth-required', cause: 'password-changed' })
    assert.deepEqual(b.session.getState().notice, { kind: 'ended-elsewhere', cause: 'password-changed' })
    assert.equal(browser.cookies.has(REFRESH_COOKIE), false)
    assert.equal(server.counters().refresh, refreshes)
    assert.equal(passwordRequests(browser).length, 1)
    await a.session.login({ email: MOCK_ACCOUNT.email, password: NEW_PASSWORD })
    assert.equal(a.session.getState().status, 'authenticated')
  })

  for (const [name, control, input, outcome] of [
    ['현재 비밀번호 불일치(400)', null, { ...change, currentPassword: 'wrong-current-0' }, 'rejected'],
    ['새 비밀번호 규칙 위반(400)', null, { ...change, newPassword: 'short' }, 'rejected'],
    ['503 AUTH_STATE_UNAVAILABLE', 'password-503', change, 'unavailable'],
  ]) {
    it(`${name}: 변경 없음, 같은 토큰으로 로그인 유지, 한 번만 보낸다`, async () => {
      const { browser, tabs, hub } = await loggedIn()
      const [a] = tabs
      const token = a.session.getAccessToken()
      const sent = hub.sent.length
      if (control) server.control(control)
      const result = await a.session.changePassword(input)
      assert.equal(result.outcome, outcome)
      assert.ok(result.error instanceof ApiError)
      assert.ok(!('usedToken' in result), '결과에 토큰을 싣지 않는다')
      assert.equal(a.session.getAccessToken(), token)
      assert.equal(a.session.getState().status, 'authenticated')
      assert.equal(passwordRequests(browser).length, 1)
      assert.equal(hub.sent.length, sent)
      assert.equal(browser.storage.data.get(REFRESH_BARRIER_KEY), undefined)
    })
  }

  it('503 결과 불명(미반영): 쿠키·세션을 유지하고 안내하며 자동으로 다시 보내지 않는다', async () => {
    const { browser, tabs } = await loggedIn()
    const [a] = tabs
    const token = a.session.getAccessToken()
    const cookie = browser.cookies.get(REFRESH_COOKIE).value
    const refreshes = server.counters().refresh
    server.control('password-unknown')
    assert.equal((await a.session.changePassword(change)).outcome, 'outcome-unknown')
    await delay(50)
    assert.equal(passwordRequests(browser).length, 1)
    assert.equal(server.counters().refresh, refreshes)
    assert.equal(a.session.getAccessToken(), token)
    assert.equal(browser.cookies.get(REFRESH_COOKIE).value, cookie)
    assert.deepEqual(a.session.getState().notice, { kind: 'password-outcome-unknown', retry: 'logout' })
    assert.equal((await a.session.refresh()).ok, true)
  })

  it('503 결과 불명(반영됨): 다음 401에서 끝내되 비밀번호 확인 안내를 유지한다', async () => {
    const { browser, tabs } = await loggedIn()
    const [a] = tabs
    server.control('password-unknown-committed')
    assert.equal((await a.session.changePassword(change)).outcome, 'outcome-unknown')
    await assert.rejects(a.api.get('/members/me'), (e) => e.code === 'AUTH_UNAUTHORIZED')
    assert.deepEqual(a.session.getState().notice, { kind: 'reauth-required', cause: 'password-uncertain' })
    assert.equal(passwordRequests(browser).length, 1)
  })

  it('401 AUTH_UNAUTHORIZED: 세션을 끝내고 다시 보내지 않는다', async () => {
    const { browser, tabs } = await loggedIn()
    server.control('revoke-all')
    assert.equal((await tabs[0].session.changePassword(change)).outcome, 'unauthorized')
    assert.equal(tabs[0].session.getState().status, 'anonymous')
    assert.equal(passwordRequests(browser).length, 1)
  })

  it('응답 유실(코드 없는 502): 세션을 끝내고, 어느 탭도 소비됐을 수 있는 쿠키로 재발급하지 않는다', async () => {
    const { browser, tabs, locks, hub } = await loggedIn({ tabs: 2 })
    const [a, b] = tabs
    const refreshes = server.counters().refresh
    server.control('password-lost')
    assert.deepEqual(await a.session.changePassword(change), { ok: false, outcome: 'uncertain' })
    await flushChannelDeliveries()
    assert.deepEqual(a.session.getState().notice, { kind: 'reauth-required', cause: 'password-uncertain' })
    assert.equal(b.session.getState().status, 'anonymous')
    const fresh = createTab(browser, { locks, hub })
    await fresh.session.initialize()
    assert.equal(server.counters().refresh, refreshes)
    assert.equal(passwordRequests(browser).length, 1)
    await a.session.login({ email: MOCK_ACCOUNT.email, password: NEW_PASSWORD })
    assert.equal(browser.storage.data.get(REFRESH_BARRIER_KEY), undefined)
  })

  it('제한 시간 초과: 결과 불명확으로 세션을 끝내고 늦은 응답을 반영하지 않는다', async () => {
    const browser = createBrowser(server.origin)
    const { session } = createTab(browser, { passwordTimeoutMs: 40 })
    await session.login(credentials)
    server.control('password-slow')
    assert.equal((await session.changePassword(change)).outcome, 'uncertain')
    await delay(200)
    assert.equal(session.getState().status, 'anonymous')
    assert.equal(session.getAccessToken(), null)
    assert.equal(server.counters().password, 1)
  })

  for (const [name, respond] of [
    ['연결 실패', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['형태가 다른 200', () => Response.json({ passwordChanged: true })],
    ['본문 없는 204', () => new Response(null, { status: 204 })],
  ]) {
    it(`${name}: 결과 불명확으로 세션을 끝내고 표식을 남긴다`, async () => {
      let calls = 0
      const stub = async (url) => {
        if (String(url).endsWith('/members/me/password')) {
          calls += 1
          return respond()
        }
        return Response.json({ accessToken: 'synthetic', tokenType: 'Bearer', expiresIn: 1800 })
      }
      const storage = createMemoryStorage()
      const session = createAuthSession({ authClient: createHttpClient({ env: mockEnv(stub) }), locks: createLockManager(), channel: null, storage })
      await session.login({ email: 'a@b.c', password: 'x' })
      assert.equal((await session.changePassword(change)).outcome, 'uncertain')
      assert.equal(session.getAccessToken(), null)
      assert.ok(storage.data.has(REFRESH_BARRIER_KEY))
      assert.equal(calls, 1)
    })
  }

  it('실패 분류: 서버가 만든 problem+json만 "바뀌지 않음"으로 본다', () => {
    const http = (status, code, problem = true) => new ApiError({ kind: 'http', status, code, problem })
    const of = (error) => classifyPasswordFailure(error).outcome
    assert.equal(of(http(400, 'INVALID_CURRENT_PASSWORD')), 'rejected')
    assert.equal(of(http(429, 'TOO_MANY_REQUESTS')), 'rejected')
    assert.equal(of(http(401, 'AUTH_TOKEN_EXPIRED')), 'expired')
    assert.equal(of(http(401, 'AUTH_UNAUTHORIZED')), 'unauthorized')
    assert.equal(of(http(503, 'AUTH_STATE_UNAVAILABLE')), 'unavailable')
    assert.equal(of(http(503, 'PASSWORD_CHANGE_OUTCOME_UNKNOWN')), 'outcome-unknown')
    for (const error of [http(401, null, false), http(503, null, false), http(429, null, false), http(500, 'INTERNAL_ERROR'), new ApiError({ kind: 'network' })]) {
      assert.equal(of(error), 'uncertain', error.message)
    }
  })
})

describe('M-5 도중의 늦은 401이 변경한 탭을 끊지 않는다', () => {
  it('같은 탭의 다른 요청: 커밋 뒤 응답 전의 401은 보류하고 새 토큰으로 유지한다', async () => {
    const { browser, tabs } = await loggedIn()
    const [a] = tabs
    const gate = browser.holdPasswordResponse()
    const changing = a.session.changePassword(change)
    await gate.reached
    await assert.rejects(a.api.get('/members/me'), (e) => e.code === 'AUTH_UNAUTHORIZED')
    assert.equal(a.session.getState().status, 'authenticated')
    gate.release()
    assert.equal((await changing).outcome, 'changed')
    assert.equal(a.session.getState().notice, null)
    assert.equal((await a.api.get('/members/me')).email, MOCK_ACCOUNT.email)
  })

  it('다른 탭의 401 알림: 변경한 탭은 유지하고, 401로 끝난 탭은 변경 알림 뒤 새 쿠키로 되찾는다', async () => {
    const { browser, tabs } = await loggedIn({ tabs: 3 })
    const [a, b, c] = tabs
    const gate = browser.holdPasswordResponse()
    const changing = a.session.changePassword(change)
    await gate.reached
    await assert.rejects(b.api.get('/members/me'), (e) => e.code === 'AUTH_UNAUTHORIZED')
    await assert.rejects(c.api.get('/members/me'), (e) => e.code === 'AUTH_UNAUTHORIZED') // 알림이 겹쳐도 같다
    await flushChannelDeliveries()
    assert.equal(a.session.getState().status, 'authenticated')
    assert.equal(b.session.getState().status, 'anonymous')
    assert.equal(c.session.getState().status, 'anonymous')
    gate.release()
    assert.equal((await changing).outcome, 'changed')
    await flushChannelDeliveries()
    await until(() => [b, c].every((t) => t.session.getState().status === 'authenticated' && t.session.getState().busy === null), 'B·C 복구')
    assert.equal(b.session.getState().notice, null)
    for (const tab of tabs) assert.equal((await tab.api.get('/members/me')).email, MOCK_ACCOUNT.email)
    assert.equal(server.mock.snapshot().sessions.filter((s) => s.active).length, 1)
  })

  it('보류한 401은 변경이 되지 않았으면 적용한다 (실제 폐기를 놓치지 않음)', async () => {
    const { browser, tabs } = await loggedIn({ tabs: 2 })
    const [a, b] = tabs
    const gate = browser.holdPasswordResponse()
    const changing = a.session.changePassword({ ...change, currentPassword: 'wrong-current-0' })
    await gate.reached
    server.control('revoke-all')
    await assert.rejects(b.api.get('/members/me'))
    await flushChannelDeliveries()
    assert.equal(a.session.getState().status, 'authenticated', '결과가 정해질 때까지 보류')
    gate.release()
    assert.equal((await changing).outcome, 'rejected')
    assert.equal(a.session.getState().status, 'anonymous')
    assert.equal(a.session.getAccessToken(), null)
  })

  it('변경 성공 뒤에 도착한 이전 토큰의 401 알림은 무시한다', async () => {
    const hub = createChannelHub()
    const { tabs } = await loggedIn({ hub })
    const [a] = tabs
    await a.session.changePassword(change)
    hub.create().postMessage({ type: 'session-ended', reason: 'unauthorized', seq: 1 })
    await flushChannelDeliveries()
    assert.equal(a.session.getState().status, 'authenticated')
  })
})

describe('M-5와 로그아웃·재발급: 끝난 세션을 늦은 응답이 되살리지 않는다', () => {
  for (const [name, index] of [
    ['같은 탭', 0],
    ['다른 탭', 1],
  ]) {
    it(`${name}의 명시 로그아웃은 변경 뒤에 실행되고 최종 상태는 모든 탭 비로그인이다`, async () => {
      const { browser, tabs } = await loggedIn({ tabs: 2 })
      const gate = browser.holdPasswordResponse()
      const changing = tabs[0].session.changePassword(change)
      await gate.reached
      const leaving = tabs[index].session.logout()
      await delay(20)
      assert.equal(server.counters().logout, 0, '잠금에서 기다린다')
      gate.release()
      await changing
      assert.equal((await leaving).ok, true)
      await flushChannelDeliveries()
      await until(() => tabs.every((t) => t.session.getState().busy === null), '남은 작업')
      await delay(30)
      for (const tab of tabs) {
        assert.equal(tab.session.getState().status, 'anonymous')
        assert.equal(tab.session.getAccessToken(), null)
        assert.equal((await tab.session.refresh()).ok, false)
      }
      assert.equal(server.mock.snapshot().sessions.some((s) => s.active), false)
    })
  }

  for (const [name, end] of [
    ['이 탭의 로그인 정보 지우기', (tab) => tab.session.clearLocalSession()],
    ['잠금 없는 탭의 로그아웃 알림', (_tab, hub) => hub.create().postMessage({ type: 'session-ended', reason: 'logged-out' })],
  ]) {
    it(`${name} 뒤에 도착한 성공 응답은 버린다`, async () => {
      const { browser, tabs, hub } = await loggedIn()
      const [a] = tabs
      const gate = browser.holdPasswordResponse()
      const changing = a.session.changePassword(change)
      await gate.reached
      end(a, hub)
      await flushChannelDeliveries()
      assert.equal(a.session.getState().status, 'anonymous')
      const statuses = watchStatus(a.session)
      gate.release()
      assert.deepEqual(await changing, { ok: false, outcome: 'discarded' })
      assert.equal(a.session.getAccessToken(), null)
      assert.ok(!statuses.includes('authenticated'))
    })
  }

  it('스스로 로그인 정보를 지운 탭은 다른 탭의 비밀번호 변경으로 되살아나지 않는다', async () => {
    const { tabs } = await loggedIn({ tabs: 2 })
    const [a, b] = tabs
    b.session.clearLocalSession()
    const refreshes = server.counters().refresh
    await a.session.changePassword(change)
    await flushChannelDeliveries()
    await delay(30)
    assert.equal(b.session.getState().status, 'anonymous')
    assert.equal(server.counters().refresh, refreshes)
  })

  it('401로 끝난 탭도 그 뒤 로그아웃 알림을 받으면 늦은 변경 알림으로 되살아나지 않는다', async () => {
    const { tabs, hub } = await loggedIn()
    const [a] = tabs
    const other = hub.create()
    other.postMessage({ type: 'session-ended', reason: 'unauthorized', seq: 1 })
    other.postMessage({ type: 'session-ended', reason: 'logged-out' })
    other.postMessage({ type: 'session-started', reason: 'password-changed', seq: 2 })
    const refreshes = server.counters().refresh
    await flushChannelDeliveries()
    await delay(30)
    assert.equal(a.session.getState().status, 'anonymous')
    assert.equal(server.counters().refresh, refreshes)
  })

  it('먼저 진행 중인 재발급 뒤에 새 토큰으로 보내고, 기다리던 다른 탭의 재발급은 새 쿠키를 쓴다 (재사용 오류 없음)', async () => {
    const { browser, tabs } = await loggedIn({ tabs: 2 })
    const [a, b] = tabs
    server.control('refresh-slow')
    const first = a.session.refresh()
    const gate = browser.holdPasswordResponse()
    const changing = a.session.changePassword(change)
    await gate.reached
    assert.equal((await first).ok, true)
    assert.equal(passwordRequests(browser)[0].headers.get('Authorization'), `Bearer ${a.session.getAccessToken()}`)
    const waiting = b.session.refresh()
    gate.release()
    assert.equal((await changing).outcome, 'changed')
    assert.equal((await waiting).ok, true)
    await flushChannelDeliveries()
    assert.equal(server.mock.snapshot().sessions[0].active, true)
    assert.equal(a.session.getState().status, 'authenticated')
    assert.equal(b.session.getState().status, 'authenticated')
  })
})

describe('M-5를 보내지 않는 경우 (fail closed)', () => {
  for (const [name, options, outcome] of [
    ['Web Locks 미지원', { locks: null }, 'locks-unavailable'],
    ['Web Locks 거부', { locks: { request: () => Promise.reject(new DOMException('denied', 'SecurityError')) } }, 'locks-unavailable'],
    ['저장소 없음', { storage: null }, 'storage-unavailable'],
  ]) {
    it(`${name}: 요청 없이 로그인 유지`, async () => {
      const browser = createBrowser(server.origin)
      const { session } = createTab(browser, options)
      await session.login(credentials)
      assert.equal((await session.changePassword(change)).outcome, outcome)
      assert.equal(server.counters().password, 0)
      assert.equal(session.getState().status, 'authenticated')
    })
  }

  it('표식을 쓸 수 없으면 보내지 않는다', async () => {
    const { browser, tabs } = await loggedIn()
    browser.storage.failWrite = true
    assert.equal((await tabs[0].session.changePassword(change)).outcome, 'storage-unavailable')
    assert.equal(server.counters().password, 0)
  })

  it('재발급 결과 불명확 표식이 있으면 보내지 않고 재로그인을 안내한다', async () => {
    const { browser, tabs } = await loggedIn()
    browser.storage.setItem(REFRESH_BARRIER_KEY, '{"v":1,"at":1}')
    assert.equal((await tabs[0].session.changePassword(change)).outcome, 'blocked')
    assert.equal(server.counters().password, 0)
    assert.equal(tabs[0].session.getState().notice.kind, 'reauth-required')
  })

  it('알림이 늦은 다른 탭의 새 로그인 뒤에는 이전 세션으로 보내지 않는다 (새 쿠키를 덮지 않음)', async () => {
    const browser = createBrowser(server.origin)
    const locks = createLockManager()
    const a = createTab(browser, { locks }) // 알림을 받지 못하는 탭
    const b = createTab(browser, { locks })
    await a.session.login(credentials)
    await b.session.login(credentials)
    const cookie = browser.cookies.get(REFRESH_COOKIE).value
    assert.equal((await a.session.changePassword(change)).outcome, 'superseded')
    assert.equal(server.counters().password, 0)
    assert.equal(browser.cookies.get(REFRESH_COOKIE).value, cookie)
  })

  for (const [name, expired] of [
    ['앞선 재발급이', false],
    ['만료 뒤 재발급 전에', true],
  ]) {
    it(`${name} 다른 로그인의 쿠키를 만나면 그 계정으로 변경을 보내지 않는다`, async () => {
      const browser = gatedBrowser()
      const locks = createLockManager()
      const a = createTab(browser, { locks }) // 알림을 받지 못하는 탭
      const b = createTab(browser, { locks })
      await a.session.login(credentials)
      let changing
      if (expired) {
        server.control('expire-access')
        const gate = browser.holdPasswordResponse()
        changing = a.session.changePassword(change)
        await gate.reached // 첫 M-5가 AUTH_TOKEN_EXPIRED를 받음
        const other = b.session.login({ email: MOCK_ACCOUNT_2.email, password: MOCK_ACCOUNT_2.password })
        gate.release()
        await other
      } else {
        await b.session.login({ email: MOCK_ACCOUNT_2.email, password: MOCK_ACCOUNT_2.password })
        const refreshing = a.session.refresh()
        changing = a.session.changePassword(change)
        await refreshing
      }
      assert.equal((await changing).outcome, 'superseded')
      assert.equal(server.counters().password, expired ? 1 : 0)
      await b.session.logout()
      await b.session.login({ email: MOCK_ACCOUNT_2.email, password: MOCK_ACCOUNT_2.password }) // 두 번째 계정의 비밀번호는 그대로
    })
  }

  it('두 탭이 동시에 변경하면 뒤의 탭은 이전 토큰으로 보내지 않는다', async () => {
    const { browser, tabs } = await loggedIn({ tabs: 2 })
    const [a, b] = tabs
    const results = await Promise.all([a.session.changePassword(change), b.session.changePassword(change)])
    assert.deepEqual(results.map((r) => r.outcome), ['changed', 'superseded'])
    assert.equal(passwordRequests(browser).length, 1)
    await flushChannelDeliveries()
    await until(() => b.session.getState().busy === null, 'B의 재발급')
    assert.equal(b.session.getState().status, 'authenticated')
  })

  it('더 이전 로그인의 세션을 가진 탭은 변경 알림에 이전 세션을 끝내고 재발급하지 않는다', async () => {
    const { tabs, hub } = await loggedIn()
    const refreshes = server.counters().refresh
    hub.create().postMessage({ type: 'session-started', reason: 'password-changed', seq: 3 })
    await flushChannelDeliveries()
    assert.equal(tabs[0].session.getState().notice.kind, 'replaced-elsewhere')
    assert.equal(server.counters().refresh, refreshes)
  })

  it('변경 알림을 따라가기 전에 다른 로그인이 있었으면 그 쿠키로 재발급하지 않는다', async () => {
    const { browser, tabs, hub } = await loggedIn()
    const refreshes = server.counters().refresh
    browser.storage.setItem(LOGIN_SEQ_KEY, '3') // 변경(2) 뒤의 새 로그인(3). 그 로그인 알림은 아직 도착 전
    const other = hub.create()
    other.postMessage({ type: 'session-started', reason: 'password-changed', seq: 2 })
    await flushChannelDeliveries()
    await until(() => tabs[0].session.getState().busy === null, '재발급 판단')
    assert.equal(server.counters().refresh, refreshes)
    other.postMessage({ type: 'session-started', seq: 3 })
    await flushChannelDeliveries()
    assert.equal(tabs[0].session.getState().notice.kind, 'replaced-elsewhere')
  })
})

describe('M-5 화면 입력 검사와 안내', () => {
  it('새 비밀번호: 코드포인트 10개 이상, UTF-8 72바이트 이하', () => {
    assert.ok(validateNewPassword(''))
    assert.ok(validateNewPassword('a'.repeat(9)))
    assert.equal(validateNewPassword('a'.repeat(10)), null)
    assert.equal(validateNewPassword('a'.repeat(72)), null)
    assert.ok(validateNewPassword('a'.repeat(73)))
    assert.equal(validateNewPassword('가'.repeat(24)), null)
    assert.ok(validateNewPassword('가'.repeat(25)))
    assert.ok(validateNewPassword('🌱'.repeat(9)))
    assert.equal(validateNewPassword('🌱'.repeat(10)), null)
    assert.deepEqual(validatePasswordChange({ currentPassword: 'x', newPassword: 'a'.repeat(10), confirmPassword: 'a'.repeat(10) }), {})
    assert.deepEqual(
      Object.keys(validatePasswordChange({ currentPassword: '', newPassword: 'a'.repeat(10), confirmPassword: 'b'.repeat(10) })),
      ['currentPassword', 'confirmPassword'],
    )
  })

  it('결과 안내: 서버 원문을 쓰지 않고, 결과가 정해지거나 알 수 없으면 입력을 모두 지운다', () => {
    const rejected = (code, errors = []) => ({
      outcome: 'rejected',
      error: new ApiError({ kind: 'http', status: 400, code, errors, detail: 'server-detail', problem: true }),
    })
    for (const outcome of ['changed', 'reauth-required', 'uncertain', 'outcome-unknown', 'unauthorized']) {
      assert.equal(describePasswordResult({ outcome }).clear.length, 3, outcome)
    }
    assert.equal(describePasswordResult({ outcome: 'reauth-required' }).kind, 'login')
    assert.equal(describePasswordResult({ outcome: 'uncertain' }).kind, 'login')
    assert.equal(describePasswordResult({ outcome: 'outcome-unknown' }).kind, 'session')
    const wrong = describePasswordResult(rejected('INVALID_CURRENT_PASSWORD'))
    assert.ok(wrong.fields.currentPassword)
    assert.deepEqual(wrong.clear, ['currentPassword'])
    const invalid = describePasswordResult(rejected('INVALID_INPUT', [{ field: 'newPassword', message: 'server-detail' }]))
    assert.ok(invalid.fields.newPassword)
    for (const view of [wrong, invalid, describePasswordResult(rejected('PASSWORD_NOT_SET')), describePasswordResult(rejected('TOO_MANY_REQUESTS'))]) {
      assert.ok(!JSON.stringify(view).includes('server-detail'))
    }
    for (const outcome of ['unavailable', 'superseded', 'locks-unavailable', 'storage-unavailable', 'unverifiable']) {
      assert.ok(describePasswordResult({ outcome }).message, outcome)
    }
  })
})
