import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import { parseRetryAfter } from '../src/api/httpClient.js'
import { createAuthSession, LOGIN_SEQ_KEY } from '../src/auth/session.js'
import { describeSessionNotice, WITHDRAWN_DONE_TEXT } from '../src/auth/sessionNoticeView.js'
import {
  createWithdrawalFlow,
  describeWithdrawalResult,
  formatWait,
  PASSWORD_MAX_LENGTH,
  validateWithdrawal,
  WITHDRAWAL_NOTES,
  WITHDRAWAL_TEXT,
  withdrawalAvailability,
} from '../src/features/profile/withdrawal.js'
import { MOCK_ACCOUNT, MOCK_ACCOUNT_2, REFRESH_COOKIE } from '../mock-server/authMock.js'
import { createBrowser, createChannelHub, createLockManager, createTab, delay, flushChannelDeliveries, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-89 회원 탈퇴(M-6): 화면 규칙(순수 모듈), 세션 정리(session.js), 개발 mock의 M-6 규칙.
 * 실제 session.js·authInterceptors.js·httpClient.js(Axios)를 개발용 인증 mock(HTTP, HttpOnly 쿠키)에 연결한다. 실제 백엔드 검증이 아니다.
 */
let server
before(async () => {
  server = await startMockServer()
})
after(() => server.close())
beforeEach(() => server.control('reset'))
afterEach(() => settleAuthHarness())

const M6 = '/api/v1/members/me/withdrawal'
const credentials = { email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password }
const PASSWORD = MOCK_ACCOUNT.password

async function loggedIn({ tabs = 1, browser = createBrowser(server.origin), hub = createChannelHub(), locks = createLockManager(), ...opts } = {}) {
  const list = Array.from({ length: tabs }, () => createTab(browser, { locks, hub, ...opts }))
  await list[0].session.login(credentials)
  await flushChannelDeliveries()
  for (const tab of list.slice(1)) await tab.session.initialize()
  return { browser, tabs: list, hub, locks }
}
const withdrawalRequests = (browser) => browser.requests.filter((r) => r.path === M6)

function problemError(status, code, extra = {}) {
  return new ApiError({ kind: 'http', status, code, problem: true, ...extra })
}

describe('화면 규칙: 입력 검사', () => {
  it('동의하지 않았거나 비밀번호가 비면 막고 이유를 칸별로 알린다', () => {
    assert.deepEqual(validateWithdrawal({ agreed: true, password: 'x' }), {})
    assert.deepEqual(validateWithdrawal({ agreed: false, password: 'x' }), { agreed: '탈퇴하려면 위 내용을 확인하고 동의해 주세요.' })
    assert.deepEqual(validateWithdrawal({ agreed: true, password: '' }), { password: '현재 비밀번호를 입력해 주세요.' })
    assert.deepEqual(Object.keys(validateWithdrawal({ agreed: false, password: '' })), ['agreed', 'password'])
    assert.ok(validateWithdrawal({ agreed: 'true', password: 'x' }).agreed, '참 값만 동의로 본다')
  })
  it('비밀번호는 다듬지 않는다: 공백만 있는 값도 입력으로 본다. 1000자 초과만 막는다', () => {
    assert.deepEqual(validateWithdrawal({ agreed: true, password: '   ' }), {})
    assert.deepEqual(validateWithdrawal({ agreed: true, password: 'a'.repeat(PASSWORD_MAX_LENGTH) }), {})
    assert.ok(validateWithdrawal({ agreed: true, password: 'a'.repeat(PASSWORD_MAX_LENGTH + 1) }).password)
  })
  it('hasPassword:false(소셜 전용 계정)만 이 화면에서 탈퇴할 수 없다', () => {
    assert.equal(withdrawalAvailability({ hasPassword: false }), 'unsupported')
    assert.equal(withdrawalAvailability({ hasPassword: true }), 'password')
    assert.equal(withdrawalAvailability({}), 'password')
    assert.equal(withdrawalAvailability(null), 'password')
    assert.equal(WITHDRAWAL_TEXT.unsupported, '이 계정은 비밀번호가 없는 소셜 로그인 계정이라, 지금은 이 화면에서 탈퇴할 수 없습니다.')
  })
  it('안내문은 서버가 하는 일만 적고 보관 기간 같은 법적 문구를 만들지 않는다', () => {
    const text = WITHDRAWAL_NOTES.join('\n')
    assert.match(text, /‘탈퇴한 회원’/)
    assert.match(text, /좋아요와 팔로우/)
    assert.match(text, /같은 이메일로 바로 다시 가입/)
    assert.match(text, /이어지지 않습니다/)
    assert.doesNotMatch(text, /보관|1년|개월|연락|문의|고객센터/)
  })
})

describe('화면 규칙: 오류 코드별 안내', () => {
  const rejected = (error) => describeWithdrawalResult({ ok: false, outcome: 'rejected', error })

  it('INVALID_CURRENT_PASSWORD: 비밀번호 칸 오류, 비밀번호만 비우고 초점은 비밀번호 칸', () => {
    const view = rejected(problemError(400, 'INVALID_CURRENT_PASSWORD'))
    assert.deepEqual(view, { kind: 'error', fields: { password: '현재 비밀번호가 올바르지 않습니다.' }, clear: ['password'], focus: 'password' })
  })
  it('REAUTH_REQUIRED: 소셜 계정 안내', () => {
    const view = rejected(problemError(400, 'REAUTH_REQUIRED'))
    assert.equal(view.message, WITHDRAWAL_TEXT.unsupported)
    assert.deepEqual(view.clear, ['password'])
  })
  it('429: Retry-After가 있으면 올림한 남은 시간, 없으면 "잠시 후". 비밀번호는 유지', () => {
    assert.match(rejected(problemError(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 30 })).message, /30초 뒤에 다시 시도/)
    assert.match(rejected(problemError(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 61 })).message, /2분 뒤에 다시 시도/)
    assert.match(rejected(problemError(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 59 })).message, /59초 뒤/)
    const noHeader = rejected(problemError(429, 'TOO_MANY_REQUESTS'))
    assert.match(noHeader.message, /잠시 후 다시 시도/)
    assert.doesNotMatch(noHeader.message, /초 뒤|분 뒤/)
    assert.deepEqual(noHeader.clear, [])
    assert.match(noHeader.message, /탈퇴는 처리되지 않았습니다/)
  })
  it('503: 일시 장애 안내, 탈퇴 여부를 단정하지 않고 비밀번호는 유지', () => {
    const view = describeWithdrawalResult({ ok: false, outcome: 'unavailable', error: problemError(503, 'AUTH_STATE_UNAVAILABLE') })
    assert.equal(view.kind, 'error')
    assert.match(view.message, /일시적으로 탈퇴를 처리하지 못했습니다/)
    assert.deepEqual(view.clear, [])
  })
  it('INVALID_INPUT: 서버 칸 이름을 화면 문구로, 모르는 칸은 일반 안내', () => {
    const view = rejected(problemError(400, 'INVALID_INPUT', { errors: [{ field: 'agreed', message: 'server text' }, { field: 'password', message: 'server text' }] }))
    assert.deepEqual(view.fields, { agreed: '탈퇴하려면 위 내용을 확인하고 동의해 주세요.', password: '현재 비밀번호를 확인해 주세요.' })
    assert.match(rejected(problemError(400, 'INVALID_INPUT', { errors: [{ field: 'other', message: 'x' }] })).message, /입력 값을 확인/)
  })
  it('그 밖의 4xx(REAUTH_TOKEN_INVALID 포함): 탈퇴 안 됨 일반 안내, 서버 원문 미표시', () => {
    for (const code of ['REAUTH_TOKEN_INVALID', 'AUTH_FORBIDDEN', 'SOMETHING_NEW']) {
      const view = rejected(problemError(400, code, { detail: 'mock-internal secret', title: 'server title' }))
      assert.match(view.message, /탈퇴는 처리되지 않았습니다/)
      assert.doesNotMatch(JSON.stringify(view), /mock-internal|server title/)
    }
  })
  it('응답을 못 받은 경우(uncertain): 자동 재시도 없이 다시 로그인해 확인하라고 안내하고 비밀번호를 지운다', () => {
    const view = describeWithdrawalResult({ ok: false, outcome: 'uncertain' })
    assert.match(view.message, /탈퇴가 처리되었는지 확인하지 못했습니다/)
    assert.match(view.message, /자동으로 다시 시도하지 않습니다/)
    assert.match(view.message, /다시 로그인해 확인/)
    assert.deepEqual(view.clear, ['password'])
  })
  it('401·재발급 실패·종료된 세션: 세션 안내에 맡기고 비밀번호를 지운다. 성공: 완료', () => {
    for (const outcome of ['unauthorized', 'session-lost', 'discarded']) {
      assert.deepEqual(describeWithdrawalResult({ ok: false, outcome }), { kind: 'session', clear: ['password'] })
    }
    assert.deepEqual(describeWithdrawalResult({ ok: true, outcome: 'withdrawn' }), { kind: 'done', clear: ['password'] })
  })
  it('요청을 보내지 않은 경우: 이유 안내', () => {
    for (const outcome of ['locks-unavailable', 'storage-unavailable', 'unverifiable', 'superseded']) {
      const view = describeWithdrawalResult({ ok: false, outcome })
      assert.equal(view.kind, 'error')
      assert.match(view.message, /요청을 보내지 않았습니다|보내지 않았/)
    }
  })
  it('Retry-After 해석: 초 정수·HTTP 날짜·잘못된 값', () => {
    assert.equal(parseRetryAfter('30'), 30)
    assert.equal(parseRetryAfter('0'), 0)
    assert.equal(parseRetryAfter(null), null)
    assert.equal(parseRetryAfter('abc'), null)
    assert.equal(parseRetryAfter('-5'), null)
    assert.equal(parseRetryAfter('Thu, 01 Jan 1970 00:01:00 GMT', 0), 60)
    assert.equal(parseRetryAfter('Thu, 01 Jan 1970 00:00:00 GMT', 10_000), 0)
    assert.equal(formatWait(0), null)
    assert.equal(formatWait(null), null)
  })
})

describe('화면 규칙: 확인 단계와 이중 제출 방지 (흐름)', () => {
  function flowWith(withdraw) {
    const calls = []
    const flow = createWithdrawalFlow({
      withdraw: async (input) => {
        calls.push(input)
        return withdraw(input)
      },
    })
    return { flow, calls, state: flow.state }
  }
  const ok = () => ({ ok: true, outcome: 'withdrawn' })

  it('동의·비밀번호 없이는 확인 단계로 가지 않고 첫 오류 칸으로 초점을 안내한다', () => {
    const { flow, state, calls } = flowWith(ok)
    assert.deepEqual(flow.askConfirm(), { ok: false, focus: 'agreed' })
    assert.equal(state.step, 'form')
    flow.setAgreed(true)
    assert.deepEqual(flow.askConfirm(), { ok: false, focus: 'password' })
    assert.equal(state.errors.password, '현재 비밀번호를 입력해 주세요.')
    flow.setPassword('x')
    assert.equal(state.errors.password, '', '입력하면 그 칸의 오류가 사라진다')
    assert.deepEqual(flow.askConfirm(), { ok: true, focus: 'confirm' }, '확인 구역(tabindex -1)에 초점: 글·댓글 삭제 확인과 같은 방식')
    assert.equal(state.step, 'confirm')
    assert.equal(calls.length, 0, '확인 단계까지는 요청하지 않는다')
  })
  it('확인 단계의 취소는 요청 없이 입력을 둔 채 폼으로 돌아간다. 확인 단계가 아니면 제출되지 않는다', async () => {
    const { flow, state, calls } = flowWith(ok)
    flow.setAgreed(true)
    flow.setPassword(' pw ')
    assert.deepEqual(await flow.submit(), { kind: 'ignored' })
    flow.askConfirm()
    assert.deepEqual(flow.cancelConfirm(), { ok: true, focus: 'submit' })
    assert.equal(state.step, 'form')
    assert.equal(state.agreed, true)
    assert.equal(state.password, ' pw ')
    assert.deepEqual(await flow.submit(), { kind: 'ignored' })
    assert.equal(calls.length, 0)
  })
  it('요청은 한 번만: 진행 중의 반복 제출·확인·취소는 무시한다', async () => {
    let release
    const gate = new Promise((resolve) => (release = resolve))
    const { flow, state, calls } = flowWith(() => gate.then(ok))
    flow.setAgreed(true)
    flow.setPassword('pw')
    flow.askConfirm()
    const first = flow.submit()
    assert.equal(state.submitting, true)
    assert.deepEqual(await flow.submit(), { kind: 'ignored' })
    assert.deepEqual(flow.askConfirm(), { ok: false })
    assert.deepEqual(flow.cancelConfirm(), { ok: false })
    assert.equal(state.step, 'confirm')
    release()
    assert.equal((await first).kind, 'done')
    assert.equal(calls.length, 1)
    assert.equal(state.submitting, false)
    assert.deepEqual(await flow.submit(), { kind: 'ignored' }, '완료 뒤에도 다시 보내지 않는다')
    assert.equal(calls.length, 1)
  })
  it('요청 입력은 { password } 그대로(다듬지 않음)이고, 성공하면 비밀번호를 지운다', async () => {
    const { flow, state, calls } = flowWith(ok)
    flow.setAgreed(true)
    flow.setPassword('  p w\t')
    flow.askConfirm()
    const view = await flow.submit()
    assert.deepEqual(calls, [{ password: '  p w\t' }])
    assert.equal(view.kind, 'done')
    assert.equal(state.password, '')
    assert.equal(state.done, true)
  })
  it('틀린 비밀번호: 동의 표시는 유지하고 비밀번호만 비우며 폼으로 돌아가 칸 오류를 보인다', async () => {
    const { flow, state } = flowWith(() => ({ ok: false, outcome: 'rejected', error: problemError(400, 'INVALID_CURRENT_PASSWORD') }))
    flow.setAgreed(true)
    flow.setPassword('wrong')
    flow.askConfirm()
    const view = await flow.submit()
    assert.equal(view.kind, 'error')
    assert.equal(state.agreed, true)
    assert.equal(state.password, '')
    assert.equal(state.step, 'form')
    assert.equal(state.errors.password, '현재 비밀번호가 올바르지 않습니다.')
    assert.equal(state.submitting, false)
  })
  it('429·503: 동의와 비밀번호를 모두 유지하고 폼 안내를 보인다', async () => {
    for (const outcome of ['unavailable', 'rejected']) {
      const error = outcome === 'rejected' ? problemError(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 12 }) : problemError(503, 'AUTH_STATE_UNAVAILABLE')
      const { flow, state } = flowWith(() => ({ ok: false, outcome, error }))
      flow.setAgreed(true)
      flow.setPassword('keep-me')
      flow.askConfirm()
      await flow.submit()
      assert.equal(state.agreed, true)
      assert.equal(state.password, 'keep-me')
      assert.ok(state.message)
      assert.equal(state.step, 'form')
    }
  })
  it('응답 없음(예외·uncertain): 자동 재시도 없이 요청 한 번, 비밀번호는 지우고 동의는 유지, 다시 로그인해 확인 안내', async () => {
    for (const impl of [() => Promise.reject(new Error('boom')), () => ({ ok: false, outcome: 'uncertain' })]) {
      const { flow, state, calls } = flowWith(impl)
      flow.setAgreed(true)
      flow.setPassword('pw')
      flow.askConfirm()
      await flow.submit()
      assert.equal(calls.length, 1)
      assert.match(state.message, /다시 로그인해 확인/)
      assert.equal(state.password, '')
      assert.equal(state.agreed, true)
      assert.equal(state.submitting, false)
    }
  })
  it('reset: 동의와 비밀번호를 남기지 않는다', () => {
    const { flow, state } = flowWith(ok)
    flow.setAgreed(true)
    flow.setPassword('pw')
    flow.reset()
    assert.equal(state.agreed, false)
    assert.equal(state.password, '')
  })
})

describe('M-6 세션 정리: 성공(204)', () => {
  it('요청은 Bearer + credentials include + { agreed: true, password } 한 번이고 비밀번호를 다듬지 않는다', async () => {
    const { browser, tabs } = await loggedIn()
    const [a] = tabs
    const token = a.session.getAccessToken()
    assert.deepEqual(await a.session.withdraw({ password: PASSWORD }), { ok: true, outcome: 'withdrawn' })
    const [request, ...rest] = withdrawalRequests(browser)
    assert.equal(rest.length, 0)
    assert.equal(request.method, 'POST')
    assert.equal(request.credentials, 'include')
    assert.equal(request.headers.get('Authorization'), `Bearer ${token}`)
    assert.equal(request.headers.get('content-type'), 'application/json')
    assert.deepEqual(JSON.parse(request.body), { agreed: true, password: PASSWORD })
    assert.equal(JSON.parse(request.body).agreed, true, 'JSON true')
  })

  it('이 탭: 토큰 폐기·로그아웃 요청 없음·탈퇴 안내, 다른 탭에는 종료 알림. 비밀번호·토큰은 저장소·알림·상태·URL에 없다', async () => {
    const { browser, tabs, hub } = await loggedIn({ tabs: 2 })
    const [a, b] = tabs
    const token = a.session.getAccessToken()
    const logoutCalls = server.counters().logout
    await a.session.withdraw({ password: PASSWORD })
    await flushChannelDeliveries()

    assert.equal(a.session.getState().status, 'anonymous')
    assert.equal(a.session.getState().busy, null)
    assert.equal(a.session.getAccessToken(), null)
    assert.deepEqual(a.session.getState().notice, { kind: 'withdrawn' })
    assert.equal(describeSessionNotice(a.session.getState().notice).text, WITHDRAWN_DONE_TEXT)
    assert.match(WITHDRAWN_DONE_TEXT, /탈퇴가 완료되었습니다/)
    assert.equal(server.counters().logout, logoutCalls, '서버 로그아웃 요청을 다시 보내지 않는다')
    assert.equal(browser.cookies.has(REFRESH_COOKIE), false, 'refresh 쿠키 삭제')

    assert.equal(b.session.getState().status, 'anonymous')
    assert.equal(b.session.getAccessToken(), null)
    assert.deepEqual(b.session.getState().notice, { kind: 'ended-elsewhere', cause: 'withdrawn' })
    assert.match(describeSessionNotice(b.session.getState().notice).text, /회원 탈퇴/)
    assert.deepEqual(hub.sent.at(-1), { type: 'session-ended', reason: 'withdrawn' })

    const exposed = JSON.stringify([[...browser.storage.data], hub.sent, a.session.getState(), b.session.getState(), browser.requests.map((r) => r.url)])
    for (const secret of [PASSWORD, token]) assert.ok(!exposed.includes(secret))
  })

  it('탈퇴 뒤 그 계정으로 로그인·재발급이 안 되고, 새 탭의 복원도 로그인 상태가 되지 않는다', async () => {
    const { browser, tabs } = await loggedIn()
    const [a] = tabs
    await a.session.withdraw({ password: PASSWORD })
    const retry = createTab(browser)
    await assert.rejects(retry.session.login(credentials), (e) => e.status === 401 && e.code === 'AUTH_INVALID_CREDENTIALS')
    assert.equal(retry.session.getAccessToken(), null)
    const fresh = createTab(createBrowser(server.origin))
    await fresh.session.initialize()
    assert.equal(fresh.session.getState().status, 'anonymous')
    assert.equal(fresh.session.getAccessToken(), null)
    // 다른 계정은 그대로 쓸 수 있다
    const other = createTab(createBrowser(server.origin))
    assert.equal((await other.session.login({ email: MOCK_ACCOUNT_2.email, password: MOCK_ACCOUNT_2.password })).ok, true)
  })

  it('모든 기기의 세션이 끊긴다: 다른 기기의 보호 요청과 재발급은 401', async () => {
    const otherDevice = createTab(createBrowser(server.origin))
    await otherDevice.session.login(credentials)
    const { tabs } = await loggedIn()
    await tabs[0].session.withdraw({ password: PASSWORD })
    await assert.rejects(otherDevice.api.get('/members/me'), (e) => e.status === 401 && e.code === 'AUTH_UNAUTHORIZED')
    assert.equal((await otherDevice.session.refresh()).ok, false)
  })

  it('mock 초기화(reset)로 탈퇴한 계정이 되살아난다', async () => {
    const { tabs } = await loggedIn()
    await tabs[0].session.withdraw({ password: PASSWORD })
    server.control('reset')
    const again = createTab(createBrowser(server.origin))
    assert.equal((await again.session.login(credentials)).ok, true)
  })

  it('중복 호출은 요청 하나를 공유한다 (이중 제출 방지)', async () => {
    const { browser, tabs } = await loggedIn()
    const [a] = tabs
    const first = a.session.withdraw({ password: PASSWORD })
    const second = a.session.withdraw({ password: PASSWORD })
    assert.equal(first, second)
    assert.equal(a.session.getState().busy, 'withdrawing')
    assert.deepEqual(await first, { ok: true, outcome: 'withdrawn' })
    assert.equal(withdrawalRequests(browser).length, 1)
    assert.deepEqual(await a.session.withdraw({ password: PASSWORD }), { ok: false, outcome: 'superseded' }, '세션이 없으면 보내지 않는다')
    assert.equal(withdrawalRequests(browser).length, 1)
  })

  it('access가 만료돼 인증 단계에서 거절되면 공통 재발급 뒤 한 번만 다시 보낸다', async () => {
    const { browser, tabs } = await loggedIn()
    const [a] = tabs
    server.control('expire-access')
    assert.deepEqual(await a.session.withdraw({ password: PASSWORD }), { ok: true, outcome: 'withdrawn' })
    assert.equal(withdrawalRequests(browser).length, 2)
    assert.equal(a.session.getState().status, 'anonymous')
  })
})

describe('M-6 실패: 세션 유지, 자동 재시도 없음', () => {
  for (const [name, control, input, outcome, check] of [
    ['틀린 비밀번호(INVALID_CURRENT_PASSWORD)', null, { password: 'wrong-password-1' }, 'rejected', (e) => e.code === 'INVALID_CURRENT_PASSWORD' && e.status === 400],
    ['앞뒤 공백이 붙은 비밀번호도 틀린 것(다듬지 않음)', null, { password: ` ${PASSWORD} ` }, 'rejected', (e) => e.code === 'INVALID_CURRENT_PASSWORD'],
    ['72바이트 초과 비밀번호', null, { password: 'a'.repeat(73) }, 'rejected', (e) => e.code === 'INVALID_CURRENT_PASSWORD'],
    ['REAUTH_REQUIRED', 'withdrawal-reauth', { password: PASSWORD }, 'rejected', (e) => e.code === 'REAUTH_REQUIRED'],
    ['429 + Retry-After', 'withdrawal-429', { password: PASSWORD }, 'rejected', (e) => e.status === 429 && e.code === 'TOO_MANY_REQUESTS' && e.retryAfterSeconds === 30],
    ['503 AUTH_STATE_UNAVAILABLE', 'withdrawal-503', { password: PASSWORD }, 'unavailable', (e) => e.status === 503],
  ]) {
    it(`${name}: 탈퇴 없음, 같은 토큰으로 로그인 유지, 한 번만 보낸다`, async () => {
      const { browser, tabs, hub } = await loggedIn()
      const [a] = tabs
      const token = a.session.getAccessToken()
      const sent = hub.sent.length
      if (control) server.control(control)
      const result = await a.session.withdraw(input)
      assert.equal(result.outcome, outcome)
      assert.equal(result.ok, false)
      assert.ok(result.error instanceof ApiError)
      assert.ok(check(result.error), JSON.stringify([result.error.status, result.error.code, result.error.retryAfterSeconds]))
      assert.ok(!('usedToken' in result), '결과에 토큰을 싣지 않는다')
      assert.equal(a.session.getAccessToken(), token)
      assert.equal(a.session.getState().status, 'authenticated')
      assert.equal(a.session.getState().notice, null)
      assert.equal(withdrawalRequests(browser).length, 1)
      assert.equal(hub.sent.length, sent)
      assert.equal(browser.cookies.has(REFRESH_COOKIE), true)
      // 실패 뒤에도 계정은 살아 있다
      assert.equal((await a.api.get('/members/me')).email, MOCK_ACCOUNT.email)
    })
  }

  it('429 뒤 올바른 비밀번호로 다시 보내면 탈퇴된다 (사용자가 직접 다시 시도)', async () => {
    const { tabs } = await loggedIn()
    server.control('withdrawal-429')
    assert.equal((await tabs[0].session.withdraw({ password: PASSWORD })).outcome, 'rejected')
    assert.deepEqual(await tabs[0].session.withdraw({ password: PASSWORD }), { ok: true, outcome: 'withdrawn' })
  })

  it('응답 유실(코드 없는 502, 서버는 탈퇴 확정): uncertain, 세션은 그대로 두고 자동으로 다시 보내지 않으며, 다음 요청의 401이 세션을 끝낸다', async () => {
    const { browser, tabs } = await loggedIn()
    const [a] = tabs
    server.control('withdrawal-lost')
    const result = await a.session.withdraw({ password: PASSWORD })
    assert.equal(result.outcome, 'uncertain')
    assert.equal(describeWithdrawalResult(result).kind, 'error')
    assert.equal(a.session.getState().status, 'authenticated')
    await delay(50)
    assert.equal(withdrawalRequests(browser).length, 1, '자동 재시도 없음')
    await assert.rejects(a.api.get('/members/me'), (e) => e.status === 401)
    assert.equal(a.session.getState().status, 'anonymous')
    const reLogin = createTab(createBrowser(server.origin))
    await assert.rejects(reLogin.session.login(credentials), (e) => e.code === 'AUTH_INVALID_CREDENTIALS', '탈퇴가 확정돼 있었으므로 로그인되지 않는다')
  })

  it('401 AUTH_UNAUTHORIZED(이미 폐기된 세션): 세션을 끝내고 다시 보내지 않는다', async () => {
    const { browser, tabs } = await loggedIn()
    const [a] = tabs
    server.control('revoke-all')
    const result = await a.session.withdraw({ password: PASSWORD })
    assert.equal(result.outcome, 'unauthorized')
    assert.equal(a.session.getState().status, 'anonymous')
    assert.equal(a.session.getState().notice.kind, 'reauth-required')
    assert.equal(withdrawalRequests(browser).length, 1)
  })

  it('잠금·로그인 순번을 확인할 수 없으면 보내지 않는다 (fail closed)', async () => {
    const noLocks = await loggedIn({ locks: null })
    assert.equal((await noLocks.tabs[0].session.withdraw({ password: PASSWORD })).outcome, 'locks-unavailable')
    assert.equal(withdrawalRequests(noLocks.browser).length, 0)

    const { browser, tabs } = await loggedIn()
    browser.storage.data.delete(LOGIN_SEQ_KEY)
    const unverified = await tabs[0].session.withdraw({ password: PASSWORD })
    assert.ok(['unverifiable', 'superseded'].includes(unverified.outcome), unverified.outcome)
    assert.equal(withdrawalRequests(browser).length, 0)
    assert.equal(tabs[0].session.getState().status, 'authenticated')
  })

  it('알림이 늦은 다른 탭의 새 로그인 뒤에는 이전 세션으로 보내지 않는다 (다른 로그인의 쿠키를 지우지 않음)', async () => {
    const browser = createBrowser(server.origin)
    const locks = createLockManager()
    const a = createTab(browser, { locks }) // 알림을 받지 못하는 탭
    const b = createTab(browser, { locks })
    await a.session.login(credentials)
    await b.session.login({ email: MOCK_ACCOUNT_2.email, password: MOCK_ACCOUNT_2.password })
    const cookie = browser.cookies.get(REFRESH_COOKIE).value
    assert.equal((await a.session.withdraw({ password: PASSWORD })).outcome, 'superseded')
    assert.equal(server.counters().withdrawal, 0)
    assert.equal(browser.cookies.get(REFRESH_COOKIE).value, cookie)
  })
})

describe('M-6 mock 규칙 (BE WithdrawalRequest·WithdrawalService 기준)', () => {
  async function call(body, { token = true, contentType = 'application/json' } = {}) {
    const browser = createBrowser(server.origin)
    const login = createTab(browser)
    await login.session.login(credentials)
    const headers = { 'Content-Type': contentType }
    if (token) headers.Authorization = `Bearer ${login.session.getAccessToken()}`
    const response = await fetch(`${server.origin}${M6}`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) })
    const text = await response.text()
    return { response, text, json: text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null, login }
  }

  it('성공은 본문 없는 204 + refresh 쿠키 삭제 + no-store', async () => {
    const { response, text } = await call({ agreed: true, password: PASSWORD })
    assert.equal(response.status, 204)
    assert.equal(text, '')
    assert.match(response.headers.get('set-cookie') ?? '', new RegExp(`${REFRESH_COOKIE}=;.*Max-Age=0`))
    assert.match(response.headers.get('cache-control') ?? '', /no-store/)
  })
  it('인증 없음은 401', async () => {
    const { response, json } = await call({ agreed: true, password: PASSWORD }, { token: false })
    assert.equal(response.status, 401)
    assert.equal(json.code, 'AUTH_UNAUTHORIZED')
  })
  for (const [name, body] of [
    ['agreed 없음', { password: PASSWORD }],
    ['agreed false', { agreed: false, password: PASSWORD }],
    ['agreed가 문자열 "true"', { agreed: 'true', password: PASSWORD }],
    ['agreed가 1', { agreed: 1, password: PASSWORD }],
    ['비밀번호도 재인증 토큰도 없음', { agreed: true }],
    ['둘 다 있음', { agreed: true, password: PASSWORD, reauthToken: 'x' }],
    ['빈 비밀번호', { agreed: true, password: '' }],
    ['1000자 초과 비밀번호', { agreed: true, password: 'a'.repeat(1001) }],
    ['비밀번호가 숫자', { agreed: true, password: 1234 }],
    ['본문이 배열', []],
    ['JSON이 아님', 'not json'],
  ]) {
    it(`400 INVALID_INPUT: ${name}`, async () => {
      const { response, json } = await call(body)
      assert.equal(response.status, 400)
      assert.equal(json.code, 'INVALID_INPUT')
      assert.equal(response.headers.get('set-cookie'), null, '오류 응답은 쿠키를 건드리지 않는다')
    })
  }
  it('reauthToken은 어떤 값이든 400 REAUTH_TOKEN_INVALID (M-15~M-18 미구현)', async () => {
    const { response, json } = await call({ agreed: true, reauthToken: 'whatever' })
    assert.equal(response.status, 400)
    assert.equal(json.code, 'REAUTH_TOKEN_INVALID')
  })
  it('비밀번호 대조: 공백을 다듬지 않는다. 틀리면 400 INVALID_CURRENT_PASSWORD이고 탈퇴되지 않는다', async () => {
    const { response, json, login } = await call({ agreed: true, password: ` ${PASSWORD}` })
    assert.equal(response.status, 400)
    assert.equal(json.code, 'INVALID_CURRENT_PASSWORD')
    assert.equal((await login.api.get('/members/me')).email, MOCK_ACCOUNT.email)
  })
  it('탈퇴한 이메일·닉네임으로 다시 가입할 수 있고 이전 회원과 이어지지 않는다', async () => {
    const { login } = await call({ agreed: true, password: PASSWORD })
    const oldMemberId = server.mock.memberIdOf(MOCK_ACCOUNT.email)
    assert.equal(oldMemberId, null)
    const signup = await login.authClient.post('/members', {
      email: MOCK_ACCOUNT.email,
      password: 'brand-new-pass-1',
      nickname: MOCK_ACCOUNT.nickname,
      agreements: { terms: true, privacy: true },
    })
    assert.equal(signup.email, MOCK_ACCOUNT.email)
    assert.notEqual(signup.memberId, 100)
  })
  it('M-1: 비밀번호가 있는 mock 계정은 hasPassword true', async () => {
    const { login } = await call({ agreed: false })
    assert.equal((await login.api.get('/members/me')).hasPassword, true)
  })
})
