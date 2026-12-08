import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import {
  createReauthReturnFlow,
  createSocialWithdrawalApi,
  createSocialWithdrawalStart,
  describeStartError,
  parseReauthStatus,
  safeAuthorizationUrl,
  socialWithdrawalProviders,
  SOCIAL_MESSAGES,
} from '../src/features/profile/socialWithdrawal.js'
import { withdrawalAvailability } from '../src/features/profile/withdrawal.js'
import { MOCK_ACCOUNT, MOCK_REAUTH_CODE, MOCK_SOCIAL_ACCOUNT } from '../mock-server/authMock.js'
import { createBrowser, createChannelHub, createLockManager, createTab, flushChannelDeliveries, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-28 소셜 전용 계정의 탈퇴: 순수 규칙(가용성·status·주소 검사·오류 문구)과, 실제 session.js·HTTP 클라이언트를 개발 mock(M-15~M-18·M-6)에
 * 연결한 요청 순서·본문 확인. 실제 BE·Google·네이버 확인이 아니다.
 */
const problem = (status, code, extra = {}) =>
  new ApiError({ kind: 'http', status, code, problem: true, detail: 'mock-internal secret', ...extra })
const network = () => new ApiError({ kind: 'network' })

describe('가용성: 스위치·hasPassword·socialProviders', () => {
  const ids = (profile, enabled) => socialWithdrawalProviders(profile, enabled).map((p) => p.id)
  const social = { hasPassword: false, socialProviders: ['GOOGLE', 'NAVER'] }

  it('스위치가 켜지고 비밀번호가 없고 google·naver가 있을 때만 소셜 단계다', () => {
    assert.deepEqual(ids(social, true), ['google', 'naver'])
    assert.deepEqual(ids({ hasPassword: false, socialProviders: ['naver'] }, true), ['naver'])
    assert.deepEqual(ids({ hasPassword: false, socialProviders: ['GOOGLE', 'KAKAO'] }, true), ['google'])
  })
  it('스위치가 꺼져 있으면 항상 없다 (기존 unsupported 안내가 남는다)', () => {
    for (const enabled of [false, undefined, 'true']) assert.deepEqual(ids(social, enabled), [])
    assert.equal(withdrawalAvailability(social), 'unsupported')
  })
  it('비밀번호가 있거나 알 수 없으면 비밀번호 경로만 쓴다', () => {
    for (const hasPassword of [true, undefined]) {
      assert.deepEqual(ids({ ...social, hasPassword }, true), [])
      assert.equal(withdrawalAvailability({ ...social, hasPassword }), 'password')
    }
  })
  it('지원하지 않는 제공자뿐이거나 목록이 없으면 소셜 단계가 없다', () => {
    for (const socialProviders of [[], ['KAKAO'], undefined, 'GOOGLE']) {
      assert.deepEqual(ids({ hasPassword: false, socialProviders }, true), [])
    }
    assert.deepEqual(ids(null, true), [])
  })
})

describe('복귀 status와 authorizationUrl 검사', () => {
  it('세 값만 받고 그 밖(없음·모름·중복·대소문자 다름)은 FAILED', () => {
    for (const value of ['SUCCESS', 'NEED_EMAIL_CODE', 'FAILED']) assert.equal(parseReauthStatus(value), value)
    for (const value of [undefined, null, '', 'success', 'NEED_PROFILE', ['SUCCESS'], ['SUCCESS', 'FAILED']]) {
      assert.equal(parseReauthStatus(value), 'FAILED')
    }
  })
  it('운영: 계정 정보 없는 절대 https만', () => {
    assert.equal(safeAuthorizationUrl('https://accounts.google.com/o/oauth2/v2/auth?x=1'), 'https://accounts.google.com/o/oauth2/v2/auth?x=1')
    for (const value of [
      'http://accounts.google.com/auth',
      'http://localhost:8080/auth',
      '/__mock-auth/reauth/authorize',
      '//evil.example/auth',
      'javascript:alert(1)',
      'data:text/html,x',
      'https://user:pw@evil.example/',
      'https://evil.example\\@accounts.google.com/',
      ' https://accounts.google.com/',
      'https:/accounts.google.com/',
      'https://',
      '',
      null,
      undefined,
      {},
    ]) {
      assert.equal(safeAuthorizationUrl(value), null, String(value))
    }
  })
  it('개발 서버: 같은 origin(mock)과 loopback http만 더 허용한다', () => {
    const devOrigin = 'http://192.168.0.5:5173'
    assert.ok(safeAuthorizationUrl(`${devOrigin}/__mock-auth/reauth/authorize?attempt=a`, { devOrigin }))
    for (const url of ['http://localhost:9999/a', 'http://127.0.0.1:9999/a', 'http://[::1]:9999/a']) {
      assert.ok(safeAuthorizationUrl(url, { devOrigin }), url)
    }
    assert.equal(safeAuthorizationUrl('http://evil.example/a', { devOrigin }), null)
    assert.equal(safeAuthorizationUrl('http://127.0.0.1.evil.example/a', { devOrigin }), null)
  })
})

describe('시작 단계 (M-15)', () => {
  function startWith(respond, options = {}) {
    const calls = []
    const moved = []
    const flow = createSocialWithdrawalStart({
      api: { start: async (provider) => (calls.push(provider), respond()) },
      navigate: (url) => moved.push(url),
      ...options,
    })
    return { flow, calls, moved, state: flow.state }
  }
  const ok = () => ({ authorizationUrl: 'https://accounts.google.com/auth' })

  it('동의 전에는 요청하지 않고 동의 칸 오류를 낸다', async () => {
    const { flow, calls, state } = startWith(ok)
    assert.equal(await flow.start('google'), 'invalid')
    assert.equal(calls.length, 0)
    assert.equal(state.agreeError, '탈퇴하려면 위 내용을 확인하고 동의해 주세요.')
    flow.setAgreed(true)
    assert.equal(state.agreeError, '')
  })
  it('동의하면 한 번만 요청해 https 주소로 이동하고, 이동 중 다시 눌러도 보내지 않는다', async () => {
    const { flow, calls, moved } = startWith(ok)
    flow.setAgreed(true)
    const first = flow.start('google')
    assert.equal(await flow.start('naver'), 'ignored')
    assert.equal(await first, 'moved')
    assert.equal(await flow.start('google'), 'ignored')
    assert.deepEqual(calls, ['google'])
    assert.deepEqual(moved, ['https://accounts.google.com/auth'])
    flow.restore() // bfcache 복원
    assert.equal(await flow.start('google'), 'moved')
  })
  it('안전하지 않은 주소·빈 응답이면 이동하지 않고 실패로 안내한다', async () => {
    for (const authorizationUrl of ['http://evil.example/', 'javascript:alert(1)', '/relative', undefined]) {
      const { flow, moved, state } = startWith(() => ({ authorizationUrl }))
      flow.setAgreed(true)
      assert.equal(await flow.start('google'), 'error')
      assert.deepEqual(moved, [])
      assert.equal(state.message, SOCIAL_MESSAGES.unsafeUrl)
      assert.equal(state.busy, null)
    }
  })
  it('오류는 code로 가른다. REAUTH_UNAVAILABLE은 상태가 400이든 503이든 같다. 자동 재전송·서버 원문 없음', async () => {
    const cases = [
      [problem(503, 'REAUTH_UNAVAILABLE'), /지금은 소셜 계정 본인 확인을 사용할 수 없습니다/],
      [problem(400, 'REAUTH_UNAVAILABLE'), /지금은 소셜 계정 본인 확인을 사용할 수 없습니다/],
      [problem(400, 'UNSUPPORTED_PROVIDER'), /이 소셜 계정으로는/],
      [problem(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 30 }), /30초 뒤에 다시 시도/],
      [problem(503, 'AUTH_STATE_UNAVAILABLE'), /서버가 잠시 바쁩니다/],
      [problem(403, 'AUTH_FORBIDDEN'), /처리하지 못했습니다/],
      [network(), /서버에 연결할 수 없습니다/],
    ]
    for (const [error, expected] of cases) {
      const { flow, calls, moved, state } = startWith(() => {
        throw error
      })
      flow.setAgreed(true)
      assert.equal(await flow.start('google'), 'error')
      assert.match(state.message, expected)
      assert.match(state.message, /탈퇴는 처리되지 않았습니다/)
      assert.doesNotMatch(state.message, /mock-internal/)
      assert.equal(calls.length, 1)
      assert.deepEqual(moved, [])
    }
    assert.equal(describeStartError(problem(401, 'AUTH_UNAUTHORIZED')), null, '401은 세션 안내에 맡긴다')
  })
})

describe('복귀 흐름: 오류 코드별 처리 (가짜 요청)', () => {
  function build(status, { verify, email, withdraw, signedIn = () => true } = {}) {
    const calls = []
    let time = 1_000_000
    const flow = createReauthReturnFlow({
      status,
      isSignedIn: signedIn,
      now: () => time,
      api: {
        verify: async (code) => {
          calls.push(['M-17', code])
          return verify ? verify(code) : { reauthToken: 'proof-secret', expiresIn: 300 }
        },
        requestEmailCode: async () => {
          calls.push(['M-18'])
          return email ? email() : { expiresIn: 300 }
        },
      },
      withdraw: async (input) => {
        calls.push(['M-6', input])
        return withdraw ? withdraw(input) : { ok: true, outcome: 'withdrawn' }
      },
    })
    return { flow, calls, state: () => flow.getState(), advance: (ms) => (time += ms) }
  }
  const raise = (error) => () => {
    throw error
  }

  it('FAILED는 요청 없이 실패 화면이고, 로그인 상태가 아니면 어떤 M-* 요청도 보내지 않는다', async () => {
    const failed = build('FAILED')
    await failed.flow.start()
    await failed.flow.requestCode()
    await failed.flow.confirm()
    assert.equal(failed.state().step, 'failed')
    assert.deepEqual(failed.calls, [])
    for (const status of ['SUCCESS', 'NEED_EMAIL_CODE']) {
      const anonymous = build(status, { signedIn: () => false })
      await anonymous.flow.start()
      await anonymous.flow.requestCode()
      assert.equal(anonymous.state().step, 'signed-out')
      assert.deepEqual(anonymous.calls, [])
    }
  })
  it('SUCCESS: M-17까지만 자동이고, 마지막 확인 전에는 M-6이 나가지 않는다. 증명은 상태에 없다', async () => {
    const { flow, calls, state, advance } = build('SUCCESS')
    await flow.start()
    await flow.start()
    advance(200_000)
    flow.checkExpiry()
    assert.equal(state().step, 'confirm')
    assert.deepEqual(calls, [['M-17', null]])
    assert.doesNotMatch(JSON.stringify(state()), /proof-secret/)
    const first = flow.confirm()
    const second = flow.confirm()
    await Promise.all([first, second])
    assert.equal(state().step, 'done')
    assert.deepEqual(calls.slice(1), [['M-6', { reauthToken: 'proof-secret' }]])
  })
  it('증명 시간이 지나면 M-6을 보내지 않고 처음부터로 안내한다 (누를 때·시계 모두)', async () => {
    for (const act of ['confirm', 'checkExpiry']) {
      const { flow, calls, state, advance } = build('SUCCESS')
      await flow.start()
      advance(300_000)
      await flow[act]()
      assert.equal(state().step, 'stopped')
      assert.equal(state().message, SOCIAL_MESSAGES.proofExpired)
      assert.equal(calls.filter(([name]) => name === 'M-6').length, 0)
    }
  })
  it('M-17 {} 실패: 다시 보내지 않고 처음부터', async () => {
    const cases = [
      [problem(400, 'REAUTH_REQUIRED'), SOCIAL_MESSAGES.reauthStale],
      [problem(400, 'REAUTH_TOKEN_INVALID'), SOCIAL_MESSAGES.reauthStale],
      [problem(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 90 }), SOCIAL_MESSAGES.verifyLimited('2분 뒤')],
      [problem(503, 'AUTH_STATE_UNAVAILABLE'), SOCIAL_MESSAGES.busy],
      [network(), SOCIAL_MESSAGES.network],
    ]
    for (const [error, message] of cases) {
      const { flow, calls, state } = build('SUCCESS', { verify: raise(error) })
      await flow.start()
      assert.equal(state().step, 'stopped')
      assert.equal(state().message, message)
      await flow.start()
      assert.equal(calls.length, 1)
    }
    const odd = build('SUCCESS', { verify: () => ({ reauthToken: 'x' }) })
    await odd.flow.start()
    assert.equal(odd.state().step, 'stopped', 'expiresIn 없는 응답은 증명으로 쓰지 않는다')
    const unauthorized = build('SUCCESS', { verify: raise(problem(401, 'AUTH_UNAUTHORIZED')) })
    await unauthorized.flow.start()
    assert.equal(unauthorized.state().step, 'signed-out')
  })
  it('M-18: 불가·만료는 끝, 429는 대기, 결과를 모르면 코드 입력으로 가되 다시 보내지 않는다', async () => {
    const run = async (error) => {
      const built = build('NEED_EMAIL_CODE', { email: raise(error) })
      await built.flow.start()
      assert.deepEqual(built.calls, [], '"코드 받기"를 누르기 전에는 보내지 않는다')
      await built.flow.requestCode()
      assert.equal(built.calls.length, 1)
      return built
    }
    for (const status of [503, 400]) {
      const unavailable = await run(problem(status, 'REAUTH_UNAVAILABLE'))
      assert.equal(unavailable.state().step, 'stopped')
      assert.equal(unavailable.state().message, SOCIAL_MESSAGES.emailUnavailable)
    }
    assert.equal((await run(problem(400, 'REAUTH_REQUIRED'))).state().message, SOCIAL_MESSAGES.reauthStale)

    const limited = await run(problem(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 45 }))
    assert.equal(limited.state().step, 'email')
    assert.equal(limited.state().error.message, SOCIAL_MESSAGES.sendLimited('45초 뒤'))
    await limited.flow.requestCode()
    assert.equal(limited.calls.length, 1, '대기 중에는 보내지 않는다')
    limited.advance(45_000)
    await limited.flow.requestCode()
    assert.equal(limited.calls.length, 2)

    const lost = await run(network())
    assert.equal(lost.state().step, 'code')
    assert.equal(lost.state().notice, 'unsure')
    assert.equal(lost.state().codeExpiresAt, null)
    assert.equal(lost.state().codeUsable, true)
  })
  it('코드: 60초 안에는 다시 받지 않고, 형식 오류는 보내지 않는다', async () => {
    const { flow, calls, state, advance } = build('NEED_EMAIL_CODE')
    await flow.start()
    await flow.requestCode()
    await flow.requestCode()
    await flow.submitCode('12ab')
    assert.equal(calls.length, 1)
    assert.equal(state().error.input, true)
    advance(60_000)
    await flow.requestCode()
    assert.equal(calls.length, 2)
    assert.equal(state().issue, 2)
    await flow.submitCode(' 123-456 ')
    assert.deepEqual(calls.at(-1), ['M-17', '123456'])
    assert.equal(state().step, 'confirm')
  })
  it('코드 틀림·만료·시도 초과를 구분하고 자동으로 다시 보내지 않는다', async () => {
    const run = async (error) => {
      const built = build('NEED_EMAIL_CODE', { verify: raise(error) })
      await built.flow.start()
      await built.flow.requestCode()
      await built.flow.submitCode('000000')
      assert.equal(built.calls.filter(([name]) => name === 'M-17').length, 1)
      assert.equal(built.state().step, error.code?.startsWith('REAUTH') ? 'stopped' : 'code')
      return built
    }
    const wrong = await run(problem(400, 'EMAIL_CODE_INVALID'))
    assert.deepEqual(wrong.state().error, { message: SOCIAL_MESSAGES.codeInvalid, input: true })
    assert.equal(wrong.state().codeUsable, true)
    const expired = await run(problem(400, 'EMAIL_CODE_EXPIRED'))
    assert.deepEqual(expired.state().error, { message: SOCIAL_MESSAGES.codeExpired, input: true })
    assert.equal(expired.state().codeUsable, false)
    const exceeded = await run(problem(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 120 }))
    assert.equal(exceeded.state().error.message, SOCIAL_MESSAGES.codeLimited('2분 뒤'))
    assert.equal(exceeded.state().codeUsable, false)
    await exceeded.flow.requestCode()
    assert.equal(exceeded.calls.filter(([name]) => name === 'M-18').length, 1, 'Retry-After 안에는 다시 받지 않는다')
    assert.equal((await run(problem(400, 'REAUTH_TOKEN_INVALID'))).state().message, SOCIAL_MESSAGES.reauthStale)
    const busy = await run(problem(503, 'AUTH_STATE_UNAVAILABLE'))
    assert.deepEqual(busy.state().error, { message: SOCIAL_MESSAGES.busy, input: false })
  })
  it('M-6 결과별 안내: 재전송 없이 처음부터, 결과 불명은 비밀번호 경로와 같은 문구', async () => {
    const run = async (result) => {
      const built = build('SUCCESS', { withdraw: () => result })
      await built.flow.start()
      await built.flow.confirm()
      await built.flow.confirm()
      assert.equal(built.calls.filter(([name]) => name === 'M-6').length, 1)
      assert.doesNotMatch(JSON.stringify(built.state()), /proof-secret|mock-internal/)
      return built.state()
    }
    const rejected = (error) => ({ ok: false, outcome: 'rejected', error })
    assert.equal((await run(rejected(problem(400, 'REAUTH_TOKEN_INVALID')))).message, SOCIAL_MESSAGES.reauthStale)
    assert.equal((await run(rejected(problem(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 30 })))).message, SOCIAL_MESSAGES.withdrawLimited('30초 뒤'))
    assert.equal((await run({ ok: false, outcome: 'unavailable' })).message, SOCIAL_MESSAGES.withdrawUnavailable)
    const uncertain = await run({ ok: false, outcome: 'uncertain' })
    assert.equal(uncertain.uncertain, true)
    assert.match(uncertain.message, /탈퇴가 처리되었는지 확인하지 못했습니다\. 자동으로 다시 시도하지 않습니다\./)
    for (const outcome of ['unauthorized', 'session-lost', 'discarded']) {
      assert.equal((await run({ ok: false, outcome })).step, 'signed-out')
    }
    assert.match((await run({ ok: false, outcome: 'superseded' })).message, /요청을 보내지 않았습니다/)
  })
  it('세션이 끝나면 증명을 버린다. dispose 뒤의 늦은 응답은 상태를 바꾸지 않는다', async () => {
    const ended = build('SUCCESS')
    await ended.flow.start()
    ended.flow.signedOut()
    await ended.flow.confirm()
    assert.equal(ended.state().step, 'signed-out')
    assert.equal(ended.calls.length, 1)

    let release
    const late = build('SUCCESS', { verify: () => new Promise((resolve) => (release = resolve)) })
    const pending = late.flow.start()
    late.flow.dispose()
    release({ reauthToken: 'proof-secret', expiresIn: 300 })
    await pending
    await late.flow.confirm()
    assert.equal(late.state().step, 'verifying')
    assert.equal(late.calls.length, 1)
  })
})

describe('실제 세션·HTTP 클라이언트 + 개발 mock: 세 흐름의 요청 순서와 본문', () => {
  let server
  before(async () => {
    server = await startMockServer()
  })
  after(() => server?.close())
  beforeEach(() => server.control('reset'))
  afterEach(() => settleAuthHarness())

  /** 로그인 → M-15 → 가짜 제공자(M-16) → 새 페이지(A-5로 같은 세션 복구)까지 */
  async function comeBack(result, { account = MOCK_SOCIAL_ACCOUNT } = {}) {
    const browser = createBrowser(server.origin)
    const hub = createChannelHub()
    const locks = createLockManager()
    const first = createTab(browser, { hub, locks })
    await first.session.login({ email: account.email, password: account.password })
    const { authorizationUrl } = await createSocialWithdrawalApi(first.api).start('google')
    const attempt = new URL(authorizationUrl).searchParams.get('attempt')
    assert.equal(safeAuthorizationUrl(authorizationUrl), null, '운영 규칙으로는 http mock 주소로 가지 않는다')
    assert.ok(safeAuthorizationUrl(authorizationUrl, { devOrigin: server.origin }))
    const redirected = await browser.fetch(`/__mock-auth/reauth/callback?attempt=${attempt}&result=${result}`, {
      credentials: 'include',
      redirect: 'manual',
    })
    assert.equal(redirected.headers.get('location'), `/auth/oauth/reauth?status=${result}`)
    first.session.dispose()
    const tab = createTab(browser, { hub, locks })
    await tab.session.initialize()
    const mark = browser.requests.length
    const flow = createReauthReturnFlow({
      status: result,
      api: createSocialWithdrawalApi(tab.api),
      withdraw: (input) => tab.session.withdraw(input),
      isSignedIn: () => tab.session.getState().status === 'authenticated',
    })
    const sent = () =>
      browser.requests.slice(mark).map((r) => ({
        path: r.path.replace('/api/v1', ''),
        body: r.body === undefined ? undefined : JSON.parse(r.body),
        credentials: r.credentials,
        bearer: /^Bearer /.test(r.headers.get('authorization') ?? ''),
      }))
    return { browser, hub, tab, flow, sent, mark }
  }
  const request = (path, body) => ({ path, body, credentials: 'include', bearer: true })

  function assertNowhere(secrets, { browser, hub }) {
    const places = JSON.stringify([
      [...browser.storage.data],
      browser.requests.map((r) => r.url),
      hub.sent,
      server.mock.snapshot(),
    ])
    for (const secret of secrets) assert.ok(!places.includes(secret), '증명·코드가 URL·저장소·탭 알림·기록에 없다')
  }
  const proofIn = (browser) => JSON.parse(browser.requests.findLast((r) => r.path.endsWith('/members/me/withdrawal')).body).reauthToken

  it('M-15: Bearer + credentials include, 본문 없음', async () => {
    const { browser } = await comeBack('SUCCESS')
    const start = browser.requests.find((r) => r.path.endsWith('/auth/oauth2/google/reauth'))
    assert.equal(start.method, 'POST')
    assert.equal(start.credentials, 'include')
    assert.equal(start.body, undefined)
    assert.match(start.headers.get('authorization'), /^Bearer /)
  })
  it('SUCCESS: M-17 {} → (확인) → M-6 { agreed: true, reauthToken } → 세션 종료', async () => {
    const context = await comeBack('SUCCESS')
    const { flow, tab, sent, browser } = context
    await flow.start()
    assert.deepEqual(sent(), [request('/members/me/withdrawal-verifications', {})])
    assert.equal(server.counters().withdrawal, 0, '확인을 누르기 전에는 M-6이 없다')
    assert.equal(await flow.confirm(), true)
    const proof = proofIn(browser)
    assert.deepEqual(sent()[1], request('/members/me/withdrawal', { agreed: true, reauthToken: proof }))
    assert.equal(sent().length, 2)
    assert.equal(tab.session.getState().status, 'anonymous')
    assert.equal(tab.session.getState().notice.kind, 'withdrawn')
    await flushChannelDeliveries()
    assert.equal(server.mock.memberIdOf(MOCK_SOCIAL_ACCOUNT.email), null)
    assertNowhere([proof], context)
  })
  it('NEED_EMAIL_CODE: M-18 {} → M-17 {code} → (확인) → M-6', async () => {
    const context = await comeBack('NEED_EMAIL_CODE')
    const { flow, sent, browser } = context
    await flow.start()
    assert.deepEqual(sent(), [])
    await flow.requestCode()
    await flow.submitCode('000000')
    assert.equal(flow.getState().error.message, SOCIAL_MESSAGES.codeInvalid)
    await flow.submitCode(MOCK_REAUTH_CODE)
    assert.equal(server.counters().withdrawal, 0)
    assert.equal(await flow.confirm(), true)
    const proof = proofIn(browser)
    assert.deepEqual(sent(), [
      request('/members/me/withdrawal-verifications/email-codes', {}),
      request('/members/me/withdrawal-verifications', { code: '000000' }),
      request('/members/me/withdrawal-verifications', { code: MOCK_REAUTH_CODE }),
      request('/members/me/withdrawal', { agreed: true, reauthToken: proof }),
    ])
    assertNowhere([proof, `"${MOCK_REAUTH_CODE}"`], context)
  })
  it('FAILED: 요청 0건이고 회원은 그대로다', async () => {
    const { flow, sent } = await comeBack('FAILED')
    await flow.start()
    await flow.confirm()
    assert.deepEqual(sent(), [])
    assert.ok(server.mock.memberIdOf(MOCK_SOCIAL_ACCOUNT.email))
  })
  it('mock 오류: 코드 5번째 실패는 429, 증명 거절은 REAUTH_TOKEN_INVALID로 세션을 유지한다', async () => {
    const context = await comeBack('NEED_EMAIL_CODE')
    await context.flow.start()
    await context.flow.requestCode()
    for (let i = 0; i < 5; i += 1) await context.flow.submitCode('000000')
    assert.match(context.flow.getState().error.message, /여러 번 틀렸거나/)
    assert.equal(context.flow.getState().codeUsable, false)

    const rejected = await comeBack('SUCCESS')
    await rejected.flow.start()
    server.control('withdrawal-token-invalid')
    await rejected.flow.confirm()
    assert.equal(rejected.flow.getState().message, SOCIAL_MESSAGES.reauthStale)
    assert.equal(rejected.tab.session.getState().status, 'authenticated')
  })
  it('다시 로그인한 새 세션은 확인 기록과 맞지 않는다', async () => {
    const { tab, flow } = await comeBack('SUCCESS')
    await tab.session.login({ email: MOCK_SOCIAL_ACCOUNT.email, password: MOCK_SOCIAL_ACCOUNT.password })
    await flow.start()
    assert.equal(flow.getState().message, SOCIAL_MESSAGES.reauthStale)
  })
  it('M-6 AUTH_TOKEN_EXPIRED는 기존 규칙대로 재발급 뒤 한 번만 다시 보낸다', async () => {
    const { flow } = await comeBack('SUCCESS')
    await flow.start()
    server.control('expire-access')
    assert.equal(await flow.confirm(), true)
    assert.equal(server.counters().withdrawal, 2)
  })
  it('session.withdraw의 비밀번호 본문은 그대로다', async () => {
    const browser = createBrowser(server.origin)
    const tab = createTab(browser)
    await tab.session.login({ email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password })
    await tab.session.withdraw({ password: MOCK_ACCOUNT.password })
    assert.deepEqual(JSON.parse(browser.requests.at(-1).body), { agreed: true, password: MOCK_ACCOUNT.password })
  })
  it('소셜 계정의 M-1은 hasPassword:false와 socialProviders를 준다', async () => {
    const tab = createTab(createBrowser(server.origin))
    await tab.session.login({ email: MOCK_SOCIAL_ACCOUNT.email, password: MOCK_SOCIAL_ACCOUNT.password })
    const me = await tab.api.get('/members/me')
    assert.equal(me.hasPassword, false)
    assert.deepEqual(me.socialProviders, ['GOOGLE', 'NAVER'])
  })
})
