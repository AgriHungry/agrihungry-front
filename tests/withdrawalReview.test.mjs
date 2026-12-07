import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError } from '../src/api/ApiError.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import {
  createWithdrawalCompletion,
  createWithdrawalFlow,
  describeWithdrawalResult,
  formatWait,
  MAX_WAIT_SECONDS,
} from '../src/features/profile/withdrawal.js'
import { MOCK_ACCOUNT, MOCK_ACCOUNT_2 } from '../mock-server/authMock.js'
import { createBrowser, createChannelHub, createLockManager, createTab, delay, flushChannelDeliveries, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-89 PR #56 검토 지적 반영: 정확히 204만 완료, 요청 중 세대 변경, INVALID_INPUT 방어, Retry-After 상한,
 * 완료 흐름·네트워크 실패·타임아웃·뒤로 가기의 실행 테스트. 실제 session.js·httpClient.js를 개발용 인증 mock에 연결한다(실제 백엔드가 아니다).
 */
let server
before(async () => {
  server = await startMockServer()
})
after(() => server.close())
beforeEach(() => server.control('reset'))
afterEach(() => settleAuthHarness())

const M6 = '/api/v1/members/me/withdrawal'
const PASSWORD = MOCK_ACCOUNT.password
const credentials = { email: MOCK_ACCOUNT.email, password: PASSWORD }
const withdrawalRequests = (browser) => browser.requests.filter((r) => r.path === M6)
const problemError = (status, code, extra = {}) => new ApiError({ kind: 'http', status, code, problem: true, ...extra })

/** M-6만 가로채는 브라우저 대역. 나머지는 실제 mock 서버로 간다 */
function interceptM6(browser, handler) {
  return { ...browser, fetch: (input, init) => (new URL(String(input), 'http://x').pathname === M6 ? handler(input, init, browser) : browser.fetch(input, init)) }
}

describe('지적 1: 공용 클라이언트 withStatus는 덧붙인 옵션이고 기존 동작은 그대로다', () => {
  const clientFor = (response) => createHttpClient({ env: mockEnv(async () => response()) })
  const json = (status, body) => () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const cases = [
    ['204', () => new Response(null, { status: 204 }), 204, null],
    ['200 빈 본문', () => new Response('', { status: 200 }), 200, null],
    ['200 JSON', json(200, { ok: 1 }), 200, { ok: 1 }],
    ['201 JSON', json(201, { id: 3 }), 201, { id: 3 }],
  ]
  for (const [name, make, status, data] of cases) {
    it(`${name}: 기본은 본문(또는 null)만, withStatus는 { status, data }`, async () => {
      const client = clientFor(make)
      assert.deepEqual(await client.post('/x', {}), data, '기존 호출부의 반환값 무변경')
      assert.deepEqual(await client.post('/x', {}, { withStatus: true }), { status, data })
      assert.deepEqual(await client.get('/x', { withStatus: false }), data)
    })
  }
  it('실패는 withStatus와 관계없이 같은 ApiError이고, 2xx HTML은 둘 다 parse 오류다', async () => {
    const failing = clientFor(() => new Response(JSON.stringify({ code: 'X' }), { status: 400, headers: { 'Content-Type': 'application/problem+json' } }))
    const plain = await failing.post('/x', {}).catch((e) => e)
    const withStatus = await failing.post('/x', {}, { withStatus: true }).catch((e) => e)
    for (const e of [plain, withStatus]) assert.ok(e instanceof ApiError && e.status === 400 && e.code === 'X')
    const html = clientFor(() => new Response('<html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))
    for (const init of [undefined, { withStatus: true }]) await assert.rejects(html.get('/x', init), (e) => e.kind === 'parse')
  })
  it('기존 인증 호출부(login·refresh·logout·비밀번호 변경)는 withStatus를 쓰지 않는다', async () => {
    const { readFileSync } = await import('node:fs')
    const source = readFileSync(new URL('../src/auth/session.js', import.meta.url), 'utf8')
    assert.equal((source.match(/withStatus:/g) ?? []).length, 1, '탈퇴 요청의 옵션 한 곳만 쓴다')
    const withdrawal = source.slice(source.indexOf("authClient.post('/members/me/withdrawal'"), source.indexOf("authClient.post('/members/me/withdrawal'") + 400)
    assert.match(withdrawal, /withStatus: true/)
  })
})

describe('지적 1: 204가 아닌 응답은 탈퇴 완료가 아니다 (세션 실행 테스트)', () => {
  for (const [name, make] of [
    ['200 빈 본문', () => new Response('', { status: 200 })],
    ['200 JSON', () => new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } })],
    ['205', () => new Response(null, { status: 205 })],
  ]) {
    it(`${name}: uncertain, 세션 유지, 탈퇴 안내·종료 알림 없음, 자동 재시도 없음, 다시 로그인해 확인 안내`, async () => {
      const browser = createBrowser(server.origin)
      const hub = createChannelHub()
      const tab = createTab(interceptM6(browser, async () => make()), { hub, locks: createLockManager() })
      await tab.session.login(credentials)
      const token = tab.session.getAccessToken()
      const result = await tab.session.withdraw({ password: PASSWORD })
      await flushChannelDeliveries()
      await delay(30)
      assert.deepEqual(result, { ok: false, outcome: 'uncertain', error: null })
      assert.equal(tab.session.getState().status, 'authenticated')
      assert.equal(tab.session.getAccessToken(), token)
      assert.notEqual(tab.session.getState().notice?.kind, 'withdrawn')
      assert.equal(tab.session.getState().busy, null)
      assert.ok(!hub.sent.some((m) => m.type === 'session-ended'), '다른 탭에 종료를 알리지 않는다')
      assert.equal(server.counters().withdrawal, 0, '실제 서버는 탈퇴를 처리하지 않았다')
      const view = describeWithdrawalResult(result)
      assert.match(view.message, /확인하지 못했습니다/)
      assert.match(view.message, /다시 로그인해 확인/)
      assert.deepEqual(view.clear, ['password'])
    })
  }
  it('정확히 204는 그대로 완료다', async () => {
    const browser = createBrowser(server.origin)
    const tab = createTab(browser, { hub: createChannelHub(), locks: createLockManager() })
    await tab.session.login(credentials)
    assert.deepEqual(await tab.session.withdraw({ password: PASSWORD }), { ok: true, outcome: 'withdrawn' })
    assert.equal(tab.session.getState().status, 'anonymous')
    assert.equal(withdrawalRequests(browser).length, 1)
  })
})

describe('네트워크 실패·타임아웃 (세션 수준): 세션 유지, 자동 재시도 없음', () => {
  it('연결 끊김(fetch 거부): uncertain, 요청은 한 번, 세션 유지, 이중 호출 없음', async () => {
    const browser = createBrowser(server.origin)
    let calls = 0
    const tab = createTab(
      interceptM6(browser, async () => {
        calls += 1
        throw new TypeError('network down')
      }),
      { hub: createChannelHub(), locks: createLockManager() },
    )
    await tab.session.login(credentials)
    const result = await tab.session.withdraw({ password: PASSWORD })
    await delay(50)
    assert.equal(result.outcome, 'uncertain')
    assert.equal(calls, 1)
    assert.equal(tab.session.getState().status, 'authenticated')
    assert.equal(tab.session.getState().busy, null)
    assert.equal(describeWithdrawalResult(result).kind, 'error')
  })
  it('제한 시간 초과: 요청을 취소하고 uncertain, 세션 유지, 자동 재시도 없음. 사용자가 직접 다시 보낼 수 있다', async () => {
    const browser = createBrowser(server.origin)
    let calls = 0
    const tab = createTab(
      interceptM6(browser, (input, init) => {
        calls += 1
        if (calls > 1) return browser.fetch(input, init)
        return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
      }),
      { hub: createChannelHub(), locks: createLockManager(), passwordTimeoutMs: 40 },
    )
    await tab.session.login(credentials)
    const result = await tab.session.withdraw({ password: PASSWORD })
    await delay(80)
    assert.equal(result.outcome, 'uncertain')
    assert.equal(calls, 1, '자동 재시도 없음')
    assert.equal(tab.session.getState().status, 'authenticated')
    assert.equal(tab.session.getState().busy, null)
    assert.match(describeWithdrawalResult(result).message, /다시 로그인해 확인/)
    assert.deepEqual(await tab.session.withdraw({ password: PASSWORD }), { ok: true, outcome: 'withdrawn' })
    assert.equal(calls, 2)
  })
})

describe('지적 2: 요청 중 세션 세대가 바뀌어도 204면 완료로 알린다', () => {
  /** 서버가 처리한 응답(204)을 gate가 열릴 때까지 붙잡는다 */
  function gated(browser) {
    let open
    const gate = new Promise((resolve) => (open = resolve))
    let arrived
    const reached = new Promise((resolve) => (arrived = resolve))
    const wrapped = interceptM6(browser, async (input, init, real) => {
      const response = await real.fetch(input, init)
      arrived()
      await gate
      return response
    })
    return { wrapped, open, reached }
  }

  it('이 탭의 세션이 먼저 지워진 경우: 세션을 다시 끝내지도 알리지도 않고, withdrawn 안내만 남기며 sessionEnded:false로 알린다', async () => {
    const browser = createBrowser(server.origin)
    const hub = createChannelHub()
    const { wrapped, open, reached } = gated(browser)
    const tab = createTab(wrapped, { hub, locks: createLockManager() })
    await tab.session.login(credentials)
    const pending = tab.session.withdraw({ password: PASSWORD })
    await reached
    tab.session.clearLocalSession() // 응답을 기다리는 사이 이 탭의 세션이 지워진다 (세대 변경)
    const sentBefore = hub.sent.length
    open()
    const result = await pending
    assert.deepEqual(result, { ok: true, outcome: 'withdrawn', sessionEnded: false })
    assert.deepEqual(tab.session.getState().notice, { kind: 'withdrawn' })
    assert.equal(tab.session.getState().status, 'anonymous')
    assert.equal(hub.sent.length, sentBefore, '이미 끝난 세션을 다시 끝내며 알리지 않는다')
    assert.equal(server.counters().withdrawal, 1)
  })

  it('세대가 바뀐 204 처리 뒤 같은 탭의 다른 계정 로그인: 탈퇴 처리가 그 세션을 끝내지 않고 종료 알림도 보내지 않는다', async () => {
    const browser = createBrowser(server.origin)
    const hub = createChannelHub()
    const { wrapped, open, reached } = gated(browser)
    const tab = createTab(wrapped, { hub, locks: createLockManager() })
    await tab.session.login(credentials)
    const pending = tab.session.withdraw({ password: PASSWORD })
    await reached
    tab.session.clearLocalSession()
    // 로그인이 요청과 같은 잠금을 기다릴 수 있어, 요청 중에 로그인을 겹치지 않고 응답 처리 뒤에 로그인한다(요청 중 겹침은 이 하네스로 만들지 못했다).
    open()
    const result = await pending
    await tab.session.login({ email: MOCK_ACCOUNT_2.email, password: MOCK_ACCOUNT_2.password })
    assert.equal(result.outcome, 'withdrawn')
    assert.equal(result.sessionEnded, false)
    assert.equal(tab.session.getState().status, 'authenticated', '다른 계정의 새 로그인은 그대로')
    assert.ok(!hub.sent.some((m) => m.type === 'session-ended' && m.reason === 'withdrawn'))
  })

  it('화면 규칙: 이 경우에도 완료를 한 번 알려 홈으로 보낸다 (실제 세션)', async () => {
    const browser = createBrowser(server.origin)
    const { wrapped, open, reached } = gated(browser)
    const tab = createTab(wrapped, { hub: createChannelHub(), locks: createLockManager() })
    await tab.session.login(credentials)
    let finishedCount = 0
    const completion = createWithdrawalCompletion({ session: tab.session, onFinished: () => (finishedCount += 1) })
    const pending = completion.withdraw({ password: PASSWORD })
    await reached
    tab.session.clearLocalSession()
    open()
    assert.equal((await pending).outcome, 'withdrawn')
    assert.equal(finishedCount, 1)
    assert.equal(completion.finished, true)
    assert.deepEqual(tab.session.getState().notice, { kind: 'withdrawn' }, '완료 안내는 세션 안내 영역에 한 번')
    completion.dispose()
  })
})

describe('완료 흐름 (구독 → finished → 이동 → 안내 한 번): createWithdrawalCompletion', () => {
  async function started() {
    const browser = createBrowser(server.origin)
    const tab = createTab(browser, { hub: createChannelHub(), locks: createLockManager() })
    await tab.session.login(credentials)
    return { browser, tab }
  }
  it('204: 세션 종료 안내가 생기는 순간 한 번만 알리고, 결과 처리에서 다시 알리지 않는다. 안내는 한 번(withdrawn)', async () => {
    const { tab } = await started()
    const events = []
    const unsubscribe = tab.session.subscribe((s) => events.push(s.notice?.kind ?? null))
    let finishedCount = 0
    let statusAtFinish = null
    const completion = createWithdrawalCompletion({
      session: tab.session,
      onFinished: () => {
        finishedCount += 1
        statusAtFinish = tab.session.getState().status
      },
    })
    const result = await completion.withdraw({ password: PASSWORD })
    assert.deepEqual(result, { ok: true, outcome: 'withdrawn' })
    assert.equal(finishedCount, 1)
    assert.equal(statusAtFinish, 'anonymous', '세션이 끝나는 상태 변화와 같은 때 알린다(폼이 로그인 필요로 바뀌기 전)')
    const appearances = events.filter((kind, i) => kind === 'withdrawn' && events[i - 1] !== 'withdrawn').length
    assert.equal(appearances, 1, '완료 안내(notice)는 한 번만 생긴다(바로 이어진 상태 갱신은 같은 안내)')
    unsubscribe()
    completion.dispose()
  })
  it('실패(틀린 비밀번호·응답 없음)는 완료로 알리지 않는다', async () => {
    const { tab } = await started()
    let finishedCount = 0
    const completion = createWithdrawalCompletion({ session: tab.session, onFinished: () => (finishedCount += 1) })
    assert.equal((await completion.withdraw({ password: 'wrong-password-1!' })).outcome, 'rejected')
    server.control('withdrawal-lost')
    assert.equal((await completion.withdraw({ password: PASSWORD })).outcome, 'uncertain')
    assert.equal(finishedCount, 0)
    assert.equal(completion.finished, false)
    completion.dispose()
  })
  it('이 화면이 보낸 요청이 아닐 때의 withdrawn 안내(다른 경로)에는 반응하지 않는다', async () => {
    const { tab } = await started()
    let finishedCount = 0
    const completion = createWithdrawalCompletion({ session: tab.session, onFinished: () => (finishedCount += 1) })
    await tab.session.withdraw({ password: PASSWORD }) // 완료 규칙을 거치지 않은 직접 호출
    assert.equal(finishedCount, 0)
    completion.dispose()
  })
  it('화면을 떠난(dispose) 뒤에 204가 와도 이동시키지 않는다', async () => {
    const { tab } = await started()
    let finishedCount = 0
    const completion = createWithdrawalCompletion({ session: tab.session, onFinished: () => (finishedCount += 1) })
    const pending = completion.withdraw({ password: PASSWORD })
    completion.dispose()
    assert.equal((await pending).outcome, 'withdrawn')
    assert.equal(finishedCount, 0)
  })
  it('실제 라우터: 완료는 replace로 홈에 가므로 뒤로 가기·앞으로 가기로 탈퇴 화면에 돌아올 수 없다', async () => {
    const { tab } = await started()
    const empty = { render: () => null }
    const router = createRouter({
      history: createMemoryHistory(),
      routes: ['/', '/profile', '/profile/withdrawal'].map((path) => ({ path, name: path === '/' ? 'home' : path.slice(1).replace('/', '-'), component: empty })),
    })
    await router.push('/profile')
    await router.push('/profile/withdrawal')
    const completion = createWithdrawalCompletion({ session: tab.session, onFinished: () => router.replace({ name: 'home' }) })
    await completion.withdraw({ password: PASSWORD })
    await delay(0)
    assert.equal(router.currentRoute.value.path, '/')
    router.back()
    await delay(0)
    assert.equal(router.currentRoute.value.path, '/profile', '뒤로: 탈퇴 화면이 아니라 그 전 화면')
    router.forward()
    await delay(0)
    assert.equal(router.currentRoute.value.path, '/', '앞으로: 홈 (탈퇴 화면 항목은 대체됨)')
    completion.dispose()
  })
})

describe('지적 4: INVALID_INPUT의 errors 방어', () => {
  const rejected = (errors) => describeWithdrawalResult({ ok: false, outcome: 'rejected', error: problemError(400, 'INVALID_INPUT', { errors }) })
  it('프로토타입 키(toString·constructor·__proto__ 등)는 칸으로 보지 않고 일반 입력 안내로 간다', () => {
    for (const field of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
      const view = rejected([{ field, message: 'x' }])
      assert.equal(view.fields, undefined, field)
      assert.match(view.message, /입력 값을 확인해 주세요/)
    }
  })
  it('모양이 어긋난 항목(null·문자열·숫자·field 없음·field가 문자열이 아님)은 건너뛰고 알려진 칸만 쓴다. 예외가 나지 않는다', () => {
    const view = rejected([null, undefined, 'password', 3, {}, { field: 7 }, { field: null }, { field: 'password', message: 's' }])
    assert.deepEqual(view.fields, { password: '현재 비밀번호를 확인해 주세요.' })
    assert.equal(view.focus, 'fields')
    assert.match(rejected([null, 'x']).message, /입력 값을 확인해 주세요/)
  })
  it('errors가 배열이 아니어도(없음·객체) 예외 없이 일반 입력 안내', () => {
    for (const errors of [undefined, null, {}, 'x']) assert.match(rejected(errors).message, /입력 값을 확인해 주세요/)
  })
  it('흐름 끝까지: 400은 400(탈퇴되지 않음) 안내이고 "처리 여부를 확인하지 못했습니다"가 아니다. 동의·비밀번호는 유지', async () => {
    const flow = createWithdrawalFlow({
      withdraw: async () => ({ ok: false, outcome: 'rejected', error: problemError(400, 'INVALID_INPUT', { errors: [{ field: 'toString' }, null] }) }),
    })
    flow.setAgreed(true)
    flow.setPassword('pw')
    flow.askConfirm()
    const view = await flow.submit()
    assert.equal(view.kind, 'error')
    assert.match(flow.state.message, /탈퇴는 처리되지 않았습니다/)
    assert.doesNotMatch(flow.state.message, /확인하지 못했습니다/)
    assert.equal(flow.state.agreed, true)
    assert.equal(flow.state.password, 'pw')
  })
})

describe('지적 5-a: Retry-After 상한', () => {
  it('상한(1시간) 이하는 시간으로, 넘으면 구체적 시간 없이 "잠시 후"', () => {
    assert.equal(formatWait(MAX_WAIT_SECONDS), '60분')
    assert.equal(formatWait(MAX_WAIT_SECONDS + 1), null)
    assert.equal(formatWait(999_999_999), null)
    assert.equal(formatWait(Number.POSITIVE_INFINITY), null)
    const view = describeWithdrawalResult({ ok: false, outcome: 'rejected', error: problemError(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 999_999_999 }) })
    assert.match(view.message, /잠시 후 다시 시도해 주세요/)
    assert.doesNotMatch(view.message, /\d+분|\d+초/)
    assert.equal(view.retryAfterSeconds, null)
    const normal = describeWithdrawalResult({ ok: false, outcome: 'rejected', error: problemError(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 120 }) })
    assert.match(normal.message, /2분 뒤에 다시 시도/)
  })
})

describe('지적 5-b: 요청 중 reset된 흐름은 늦은 결과로 되살아나지 않는다', () => {
  it('세션 종료로 reset된 뒤 도착한 결과는 입력·메시지·단계를 바꾸지 않는다', async () => {
    let release
    const gate = new Promise((resolve) => (release = resolve))
    const flow = createWithdrawalFlow({ withdraw: () => gate })
    flow.setAgreed(true)
    flow.setPassword('pw')
    flow.askConfirm()
    const pending = flow.submit()
    assert.equal(flow.state.submitting, true)
    flow.reset() // 세션이 끝나 패널이 입력을 비운다 (성공 중에도 같은 경로)
    assert.deepEqual([flow.state.agreed, flow.state.password, flow.state.submitting, flow.state.step], [false, '', false, 'form'])
    release({ ok: false, outcome: 'unavailable' })
    await pending
    assert.deepEqual([flow.state.agreed, flow.state.password, flow.state.submitting, flow.state.step, flow.state.message], [false, '', false, 'form', ''])
  })
})
