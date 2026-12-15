import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { MOCK_ACCOUNT, MOCK_RESET_CODE } from '../mock-server/authMock.js'
import {
  DEFAULT_CODE_TTL_SECONDS,
  MAX_CODE_FAILURES,
  RESET_MESSAGES,
  createPasswordResetApi,
  createPasswordResetFlow,
  describeResetError,
  isInputError,
  normalizeCode,
  parsePasswordResetEnabled,
  validateResetCode,
  validateResetPassword,
  waitText,
} from '../src/auth/passwordReset.js'
import { settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-28 비밀번호 찾기·재설정 흐름(A-10~A-12)의 로직. Vue·DOM 없이 흐름 객체와 오류 문구 표, 실제 인증 mock(HTTP)과의 연동을 확인한다.
 * BE 계약은 agrihungry-back-spring origin/dev의 PasswordReset* 기준이다(README "비밀번호 찾기·재설정").
 */
const http = (status, code, extra = {}) =>
  new ApiError({ kind: 'http', status, code, detail: 'mock-internal: secret detail', title: 'secret title', problem: true, ...extra })
const network = () => new ApiError({ kind: 'network' })

describe('설정 VITE_PASSWORD_RESET', () => {
  for (const [value, expected] of [
    // 기본(설정 없음·빈 값)은 켜짐. 명시적으로 false일 때만 꺼짐
    [undefined, true],
    [null, true],
    ['', true],
    ['   ', true],
    ['false', false],
    [' False ', false],
    ['FALSE', false],
    ['true', true],
    [' TRUE ', true],
    ['True', true],
    // 그 밖의 값은 모두 켜짐
    ['1', true],
    ['0', true],
    ['yes', true],
    ['on', true],
    ['off', true],
    ['fals', true],
  ]) {
    it(`${JSON.stringify(value)} → ${expected}`, () => assert.equal(parsePasswordResetEnabled(value), expected))
  }
})

describe('설정 문서는 판정과 같다(#8)', () => {
  // 판정은 VITE_OAUTH_PROVIDERS 등 다른 설정의 관례(trim + 소문자)를 따른다. 문서가 "정확히"라고 하면 다르다.
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  it('README·.env.example·env.js는 기본 켜짐과 `false`로 끄는 방법을 말하고 "정확히 true"라고 하지 않는다', () => {
    for (const path of ['README.md', '.env.example', 'src/config/env.js']) {
      const text = read(path)
      assert.ok(text.includes('VITE_PASSWORD_RESET'), path)
      assert.ok(!/정확히\s*`?true`?/.test(text), `${path}: "정확히 true" 표현`)
    }
    assert.match(read('.env.example'), /대소문자·앞뒤 공백은 무시/)
    assert.match(read('README.md'), /대소문자·앞뒤 공백은 무시/)
    for (const path of ['README.md', '.env.example', 'src/config/env.js']) {
      const text = read(path)
      assert.match(text, /기본 켜짐/, path)
      assert.match(text, /VITE_PASSWORD_RESET=false/, path)
      assert.doesNotMatch(text, /VITE_PASSWORD_RESET=true|`true`일 때만 켜짐|true일 때만 (켜진다|등록)/, `${path}: 예전 기본(꺼짐) 설명이 남음`)
    }
  })
  it('D1 운영 BE의 메일 발송은 켜져 있다고 말한다(꺼져 있다·A-10이 503이라는 설명이 없다). 가입 문서 v1 문장은 남기고 v2에서 바로잡았다고 말한다', () => {
    for (const path of ['README.md', '.env.example', 'src/config/env.js']) {
      const text = read(path)
      assert.doesNotMatch(text, /메일 발송이 꺼져 있|발송이 준비된 뒤|발송이 준비되고/, path)
      assert.match(text, /메일 발송은 켜져 있/, path)
      assert.match(text, /가입 문서 v1에 재설정 미제공 문장|재설정 기능은 현재 제공하지 않습니다/, path)
      assert.match(text, /v2( 원문이 이를 |\(SCRUM-141\)에서 )바로잡/, path)
    }
  })
  it('관례를 따른다: 공백·대소문자 변형의 false는 꺼짐, 그 밖의 값(오타 포함)은 켜짐(다른 설정과 같은 trim·소문자 처리)', () => {
    assert.equal(parsePasswordResetEnabled('  fAlSe	'), false)
    for (const value of ['truee', 'true,', 'ture', '0', 'FALSE1', 'on', 'no']) assert.equal(parsePasswordResetEnabled(value), true, value)
  })
})

describe('입력 검사', () => {
  it('코드는 공백·하이픈을 지운 숫자 6자리만 통과한다', () => {
    assert.equal(normalizeCode(' 123 456 '), '123456')
    assert.equal(normalizeCode('123-456'), '123456')
    assert.equal(validateResetCode('123456'), null)
    assert.equal(validateResetCode('123 456'), null)
    for (const bad of ['', '12345', '1234567', 'abcdef', '12345a', '１２３４５６']) assert.ok(validateResetCode(bad), bad)
  })
  it('새 비밀번호는 가입·변경과 같은 규칙(10자 이상, 72바이트 이하)이고 확인 입력이 같아야 한다', () => {
    assert.deepEqual(validateResetPassword({ newPassword: 'abcdefghij', confirmPassword: 'abcdefghij' }), {})
    assert.ok(validateResetPassword({ newPassword: 'short', confirmPassword: 'short' }).newPassword)
    assert.ok(validateResetPassword({ newPassword: 'a'.repeat(73), confirmPassword: 'a'.repeat(73) }).newPassword)
    assert.ok(validateResetPassword({ newPassword: 'abcdefghij', confirmPassword: '' }).confirmPassword)
    assert.ok(validateResetPassword({ newPassword: 'abcdefghij', confirmPassword: 'abcdefghik' }).confirmPassword)
  })
  it('대기 시간 문구', () => {
    assert.equal(waitText(null), '잠시 뒤')
    assert.equal(waitText(0), '잠시 뒤')
    assert.equal(waitText(30), '30초 뒤')
    assert.equal(waitText(61), '2분 뒤')
    assert.equal(waitText(900), '15분 뒤')
    assert.equal(waitText(3601), '2시간 뒤')
  })
})

describe('오류 코드별 문구와 다음 행동', () => {
  const cases = [
    // [단계, 오류, 문맥, kind, next, 문구 조각]
    ['request', http(503, 'PASSWORD_RESET_UNAVAILABLE'), {}, 'unavailable', 'none', '지금은 사용할 수 없습니다'],
    ['request', http(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 30 }), {}, 'rate-limited', 'retry', '30초 뒤'],
    ['request', http(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 900 }), {}, 'rate-limited', 'retry', '15분 뒤'],
    ['request', http(429, 'TOO_MANY_REQUESTS'), {}, 'rate-limited', 'retry', '잠시 뒤'],
    ['request', http(400, 'INVALID_INPUT'), {}, 'invalid-input', 'retry', '이메일 형식'],
    ['request', http(503, 'AUTH_STATE_UNAVAILABLE'), {}, 'busy', 'retry', '잠시 뒤에 다시'],
    ['request', network(), {}, 'network', 'retry', '서버에 연결할 수 없습니다'],
    ['verify', http(400, 'RESET_CODE_INVALID'), { failCount: 1 }, 'code-invalid', 'retry', '남은 기회는 4번'],
    ['verify', http(400, 'RESET_CODE_INVALID'), { failCount: 4 }, 'code-invalid', 'retry', '남은 기회는 1번'],
    ['verify', http(400, 'RESET_CODE_INVALID'), { failCount: 5 }, 'attempts-exceeded', 'resend', '5번 틀려서'],
    ['verify', http(400, 'RESET_CODE_INVALID'), { failCount: 1, codeExpired: true }, 'code-expired', 'resend', '사용 시간이 지났습니다'],
    ['verify', http(400, 'RESET_CODE_EXPIRED'), { failCount: 0 }, 'code-expired', 'resend', '다시 보내기'],
    ['verify', http(400, 'INVALID_INPUT'), {}, 'invalid-input', 'retry', '숫자 6자리'],
    ['verify', http(503, 'AUTH_STATE_UNAVAILABLE'), {}, 'busy', 'retry', '잠시 뒤에 다시'],
    ['verify', network(), {}, 'network', 'retry', '서버에 연결할 수 없습니다'],
    ['reset', http(400, 'RESET_TOKEN_INVALID'), {}, 'token-invalid', 'restart', '처음부터 다시'],
    ['reset', http(503, 'PASSWORD_RESET_OUTCOME_UNKNOWN'), {}, 'outcome-unknown', 'login', '먼저 새 비밀번호로 로그인해 보세요'],
    ['reset', http(503, 'AUTH_STATE_UNAVAILABLE'), {}, 'busy', 'retry', '잠시 뒤에 다시'],
    ['reset', http(400, 'INVALID_INPUT'), {}, 'invalid-input', 'retry', '비밀번호 조건'],
    ['reset', network(), {}, 'network', 'retry', '서버에 연결할 수 없습니다'],
    ['reset', http(500, null), {}, 'generic', 'retry', '처리하지 못했습니다'],
    ['reset', new Error('boom'), {}, 'generic', 'retry', '처리하지 못했습니다'],
  ]
  for (const [step, error, context, kind, next, snippet] of cases) {
    it(`${step} ${error.code ?? error.kind ?? error.message} ${JSON.stringify(context)} → ${kind}/${next}`, () => {
      const view = describeResetError(step, error, context)
      assert.equal(view.kind, kind)
      assert.equal(view.next, next)
      assert.ok(view.message.includes(snippet), view.message)
      // 서버 원문(detail·title)은 화면 문구에 나오지 않는다
      assert.doesNotMatch(view.message, /mock-internal|secret/)
    })
  }
  it('계정이 있는지 알려 주는 문구가 없다', () => {
    for (const [name, text] of Object.entries(RESET_MESSAGES)) {
      assert.doesNotMatch(text, /가입되지 않|존재하지 않|없는 계정|등록되지 않|찾을 수 없는 이메일/, name)
    }
    assert.match(RESET_MESSAGES.sent, /가입된 이메일이면/)
    assert.match(RESET_MESSAGES.resent, /이전 코드는 이제 쓸 수 없습니다/)
  })
})

/** 응답을 직접 정하는 대역 API. 호출 기록과 signal을 남긴다. */
function fakeApi(handlers = {}) {
  const calls = { request: [], verify: [], reset: [] }
  const api = {
    calls,
    requestCode: async (email, signal) => {
      calls.request.push({ email, signal })
      return (handlers.request ?? (() => ({ expiresIn: 300 })))(email, signal, calls.request.length)
    },
    verifyCode: async (email, code, signal) => {
      calls.verify.push({ email, code, signal })
      return (handlers.verify ?? (() => ({ resetToken: 'T'.repeat(43), expiresIn: 600 })))(email, code, signal, calls.verify.length)
    },
    reset: async (token, password, signal) => {
      calls.reset.push({ token, password, signal })
      return (handlers.reset ?? (() => null))(token, password, signal, calls.reset.length)
    },
  }
  return api
}
function makeFlow(handlers, clock = { t: 1_000_000 }) {
  const api = fakeApi(handlers)
  const states = []
  const flow = createPasswordResetFlow({ api, now: () => clock.t, onChange: (s) => states.push(s) })
  return { flow, api, clock, states }
}
const EMAIL = 'farmer@example.test'
const PW = 'new-password-1234'
const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((res, rej) => ((resolve = res), (reject = rej)))
  return { promise, resolve, reject }
}

describe('흐름 (대역 API)', () => {
  it('성공: 이메일 → 코드 → 새 비밀번호 → 완료. 각 단계의 안내와 시각', async () => {
    const { flow, api, clock } = makeFlow()
    assert.equal(flow.getState().step, 'email')
    assert.equal(await flow.requestCode(` ${EMAIL} `), true)
    let state = flow.getState()
    assert.equal(state.step, 'code')
    assert.equal(state.email, EMAIL)
    assert.equal(state.notice, 'sent')
    assert.equal(state.codeExpiresAt, clock.t + 300_000, '코드 5분')
    assert.equal(state.resendAt, clock.t + 60_000, '재전송 60초')
    assert.equal(state.failCount, 0)
    assert.deepEqual(api.calls.request.map((c) => c.email), [EMAIL])

    assert.equal(await flow.verifyCode('123 456'), true)
    assert.deepEqual(api.calls.verify.map((c) => [c.email, c.code]), [[EMAIL, '123456']])
    state = flow.getState()
    assert.equal(state.step, 'password')
    assert.equal(state.codeUsable, false)

    assert.equal(await flow.resetPassword(PW, PW), true)
    assert.equal(api.calls.reset[0].token, 'T'.repeat(43))
    assert.equal(api.calls.reset[0].password, PW)
    assert.equal(flow.getState().step, 'done')
  })

  it('상태 스냅샷에는 코드·재설정 토큰·비밀번호가 들어가지 않는다', async () => {
    const { flow, states } = makeFlow({ verify: () => ({ resetToken: 'SECRET-TOKEN-' + 'x'.repeat(30) }) })
    await flow.requestCode(EMAIL)
    await flow.verifyCode('654321')
    await flow.resetPassword(PW, PW)
    const dump = JSON.stringify(states)
    for (const secret of ['SECRET-TOKEN', '654321', PW]) assert.ok(!dump.includes(secret), secret)
  })

  it('유효하지 않은 이메일은 요청 없이 막는다', async () => {
    const { flow, api } = makeFlow()
    assert.equal(await flow.requestCode('not-an-email'), false)
    assert.equal(api.calls.request.length, 0)
    assert.equal(flow.getState().step, 'email')
    assert.ok(flow.getState().error.message)
  })

  it('A-10 실패는 이메일 단계에 남고, 다시 누르면 보낼 수 있다', async () => {
    const { flow, api } = makeFlow({ request: (e, s, n) => { if (n === 1) throw http(503, 'PASSWORD_RESET_UNAVAILABLE'); return { expiresIn: 300 } } })
    assert.equal(await flow.requestCode(EMAIL), false)
    assert.equal(flow.getState().step, 'email')
    assert.equal(flow.getState().error.kind, 'unavailable')
    assert.equal(flow.getState().email, '', '실패한 이메일은 코드 단계로 가지 않는다')
    assert.equal(await flow.requestCode(EMAIL), true)
    assert.equal(api.calls.request.length, 2)
  })

  it('재전송은 60초 동안 잠기고(요청 없음), 지난 뒤 보내면 이전 코드가 무효가 되어 실패 횟수가 0이 된다', async () => {
    const wrong = makeFlow({ verify: () => { throw http(400, 'RESET_CODE_INVALID') } })
    await wrong.flow.requestCode(EMAIL)
    await wrong.flow.verifyCode('000000')
    assert.equal(wrong.flow.getState().failCount, 1)
    // 59초: 잠김
    wrong.clock.t += 59_000
    assert.equal(await wrong.flow.requestCode(EMAIL), false)
    assert.equal(wrong.api.calls.request.length, 1, '잠긴 동안은 요청을 보내지 않는다')
    // 60초: 보낼 수 있다
    wrong.clock.t += 1_000
    const issueBefore = wrong.flow.getState().issue
    assert.equal(await wrong.flow.requestCode(EMAIL), true)
    const state = wrong.flow.getState()
    assert.equal(wrong.api.calls.request.length, 2)
    assert.equal(state.notice, 'resent')
    assert.equal(state.failCount, 0)
    assert.equal(state.codeUsable, true)
    assert.equal(state.issue, issueBefore + 1, '화면이 코드 입력칸을 비우는 신호')
    assert.equal(state.resendAt, wrong.clock.t + 60_000, '다시 60초 잠금')
  })

  it('재전송이 429이면 Retry-After까지 더 잠근다', async () => {
    const { flow, clock } = makeFlow({ request: (e, s, n) => { if (n === 2) throw http(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 300 }); return { expiresIn: 300 } } })
    await flow.requestCode(EMAIL)
    clock.t += 60_000
    assert.equal(await flow.requestCode(EMAIL), false)
    assert.equal(flow.getState().error.kind, 'rate-limited')
    assert.equal(flow.getState().resendAt, clock.t + 300_000)
    assert.equal(flow.getState().step, 'code')
  })

  it('코드 틀림 → 남은 기회 안내, 5번째에 횟수 초과로 이 코드를 잠그고 다시 보내기로 안내한다', async () => {
    const { flow, api, clock } = makeFlow({ verify: () => { throw http(400, 'RESET_CODE_INVALID') } })
    await flow.requestCode(EMAIL)
    for (let i = 1; i < MAX_CODE_FAILURES; i += 1) {
      assert.equal(await flow.verifyCode('000000'), false)
      assert.equal(flow.getState().error.kind, 'code-invalid')
      assert.equal(flow.getState().failCount, i)
      assert.equal(flow.getState().codeUsable, true)
    }
    assert.equal(await flow.verifyCode('000000'), false)
    let state = flow.getState()
    assert.equal(state.error.kind, 'attempts-exceeded')
    assert.equal(state.error.next, 'resend')
    assert.equal(state.codeUsable, false)
    const calls = api.calls.verify.length
    assert.equal(await flow.verifyCode('000000'), false)
    assert.equal(api.calls.verify.length, calls, '횟수를 넘긴 코드는 더 보내지 않는다')
    // 다시 받으면 다시 입력할 수 있다
    clock.t += 60_000
    assert.equal(await flow.requestCode(EMAIL), true)
    state = flow.getState()
    assert.equal(state.codeUsable, true)
    assert.equal(state.failCount, 0)
  })

  it('형식이 틀린 코드는 요청도, 실패 횟수도 쓰지 않는다', async () => {
    const { flow, api } = makeFlow()
    await flow.requestCode(EMAIL)
    assert.equal(await flow.verifyCode('12345'), false)
    assert.equal(api.calls.verify.length, 0)
    assert.equal(flow.getState().failCount, 0)
    assert.match(flow.getState().error.message, /숫자 6자리/)
  })

  it('만료: RESET_CODE_EXPIRED, 또는 만료 뒤 기록이 사라져 RESET_CODE_INVALID가 와도 우리 시계로 만료 안내', async () => {
    const a = makeFlow({ verify: () => { throw http(400, 'RESET_CODE_EXPIRED') } })
    await a.flow.requestCode(EMAIL)
    await a.flow.verifyCode('123456')
    assert.equal(a.flow.getState().error.kind, 'code-expired')
    assert.equal(a.flow.getState().codeUsable, false, '만료된 코드는 다시 입력하게 하지 않는다')
    assert.equal(a.flow.getState().failCount, 0)

    const b = makeFlow({ verify: () => { throw http(400, 'RESET_CODE_INVALID') } })
    await b.flow.requestCode(EMAIL)
    b.clock.t += 11 * 60_000
    await b.flow.verifyCode('123456')
    assert.equal(b.flow.getState().error.kind, 'code-expired')
  })

  it('중복 제출 방지: 요청 중에는 같은 단계의 호출을 무시한다', async () => {
    const gate = deferred()
    const { flow, api } = makeFlow({ verify: () => gate.promise })
    await flow.requestCode(EMAIL)
    const first = flow.verifyCode('123456')
    assert.equal(flow.getState().busy, true)
    assert.equal(await flow.verifyCode('123456'), false)
    assert.equal(await flow.requestCode(EMAIL), false)
    gate.resolve({ resetToken: 'T'.repeat(43) })
    assert.equal(await first, true)
    assert.equal(api.calls.verify.length, 1)
    assert.equal(flow.getState().busy, false)

    const gate2 = deferred()
    api.reset = async (...args) => {
      api.calls.reset.push(args)
      return gate2.promise
    }
    const a = flow.resetPassword(PW, PW)
    assert.equal(await flow.resetPassword(PW, PW), false)
    gate2.resolve(null)
    assert.equal(await a, true)
    assert.equal(api.calls.reset.length, 1)
  })

  it('화면을 떠나면(dispose) 진행 중 요청을 취소하고 늦은 응답은 버린다', async () => {
    const gate = deferred()
    const { flow, api, states } = makeFlow({ verify: () => gate.promise })
    await flow.requestCode(EMAIL)
    const pending = flow.verifyCode('123456')
    const { signal } = api.calls.verify[0]
    assert.equal(signal.aborted, false)
    flow.dispose()
    assert.equal(signal.aborted, true)
    const before = states.length
    gate.resolve({ resetToken: 'T'.repeat(43) }) // 늦게 온 성공 응답
    assert.equal(await pending, false)
    assert.equal(states.length, before, '상태를 바꾸지 않는다')
    assert.equal(flow.getState().step, 'code')
    assert.equal(await flow.resetPassword(PW, PW), false)
    assert.equal(api.calls.reset.length, 0, '토큰은 버려졌다')
  })

  it('취소된 요청의 AbortError는 오류 안내가 되지 않는다', async () => {
    const { flow } = makeFlow({ request: () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }) } })
    assert.equal(await flow.requestCode(EMAIL), false)
    assert.equal(flow.getState().error, null)
    assert.equal(flow.getState().busy, false)
  })

  it('A-12: 비밀번호 규칙·확인 불일치는 요청 없이 칸별로 알린다(토큰 유지)', async () => {
    const { flow, api } = makeFlow()
    await flow.requestCode(EMAIL)
    await flow.verifyCode('123456')
    const short = await flow.resetPassword('short', 'short')
    assert.ok(short.fields.newPassword)
    const mismatch = await flow.resetPassword(PW, PW + 'x')
    assert.ok(mismatch.fields.confirmPassword)
    assert.equal(api.calls.reset.length, 0)
    assert.equal(flow.getState().step, 'password')
    assert.equal(await flow.resetPassword(PW, PW), true)
  })

  it('A-12 토큰 무효: 이메일 단계로 돌아가 처음부터 다시 안내(이메일은 남고 토큰은 버려진다)', async () => {
    const { flow, api } = makeFlow({ reset: () => { throw http(400, 'RESET_TOKEN_INVALID') } })
    await flow.requestCode(EMAIL)
    await flow.verifyCode('123456')
    assert.equal(await flow.resetPassword(PW, PW), false)
    const state = flow.getState()
    assert.equal(state.step, 'email')
    assert.equal(state.notice, 'restart')
    assert.equal(state.email, EMAIL)
    assert.equal(await flow.resetPassword(PW, PW), false)
    assert.equal(api.calls.reset.length, 1)
  })

  it('A-12 결과 불명: 다시 보내지 않고 로그인 확인·처음부터 다시를 안내한다', async () => {
    const { flow, api } = makeFlow({ reset: () => { throw http(503, 'PASSWORD_RESET_OUTCOME_UNKNOWN') } })
    await flow.requestCode(EMAIL)
    await flow.verifyCode('123456')
    assert.equal(await flow.resetPassword(PW, PW), false)
    assert.equal(flow.getState().step, 'unknown')
    assert.equal(flow.getState().notice, 'outcome-unknown')
    assert.equal(await flow.resetPassword(PW, PW), false)
    assert.equal(api.calls.reset.length, 1, '자동으로 다시 보내지 않는다')
    flow.restart()
    assert.equal(flow.getState().step, 'email')
    assert.equal(flow.getState().email, EMAIL)
  })

  it('A-12 503(AUTH_STATE_UNAVAILABLE)·연결 실패는 같은 단계에서 다시 시도할 수 있다', async () => {
    for (const failure of [http(503, 'AUTH_STATE_UNAVAILABLE'), network()]) {
      const { flow, api } = makeFlow({ reset: (t, p, s, n) => { if (n === 1) throw failure; return null } })
      await flow.requestCode(EMAIL)
      await flow.verifyCode('123456')
      assert.equal(await flow.resetPassword(PW, PW), false)
      assert.equal(flow.getState().step, 'password')
      assert.equal(flow.getState().error.next, 'retry')
      assert.equal(await flow.resetPassword(PW, PW), true)
      assert.equal(api.calls.reset[0].token, api.calls.reset[1].token)
    }
  })

  it('이메일 다시 입력(restart): 진행 중 요청 취소·토큰 폐기, 상태는 이메일 단계', async () => {
    const gate = deferred()
    const { flow, api } = makeFlow({ verify: () => gate.promise })
    await flow.requestCode(EMAIL)
    const pending = flow.verifyCode('123456')
    flow.restart()
    assert.equal(api.calls.verify[0].signal.aborted, true)
    gate.resolve({ resetToken: 'T'.repeat(43) })
    await pending
    assert.equal(flow.getState().step, 'email')
    assert.equal(flow.getState().busy, false)
    assert.equal(await flow.resetPassword(PW, PW), false)
    assert.equal(api.calls.reset.length, 0)
  })

  it('expiresIn이 없거나 이상하면 코드 수명은 5분', async () => {
    for (const body of [null, {}, { expiresIn: 'x' }, { expiresIn: -1 }]) {
      const { flow, clock } = makeFlow({ request: () => body })
      await flow.requestCode(EMAIL)
      assert.equal(flow.getState().codeExpiresAt, clock.t + DEFAULT_CODE_TTL_SECONDS * 1000)
    }
  })
})

describe('SCRUM-28 검토 반영: 흐름 (대역 API)', () => {
  const wrongCode = () => {
    throw http(400, 'RESET_CODE_INVALID')
  }

  describe('#1 코드 단계에서 이메일 다시 입력', () => {
    it('같은 이메일(대소문자·공백 무시)이고 코드가 아직 유효하면 요청 없이 코드 단계로 돌아온다. 남은 시간·재전송 잠금·실패 횟수를 유지한다', async () => {
      const { flow, api, clock } = makeFlow({ verify: wrongCode })
      await flow.requestCode(EMAIL)
      await flow.verifyCode('000000')
      const before = flow.getState()
      clock.t += 20_000
      flow.changeEmail()
      assert.equal(flow.getState().step, 'email')
      assert.equal(flow.getState().email, EMAIL)
      assert.equal(await flow.requestCode(`  ${EMAIL.toUpperCase()} `), true)
      const state = flow.getState()
      assert.equal(api.calls.request.length, 1, '서버는 같은 이메일 재발급을 429로 막으므로 요청하지 않는다')
      assert.equal(state.step, 'code')
      assert.equal(state.notice, 'returned')
      assert.equal(state.codeExpiresAt, before.codeExpiresAt, '남은 시간 유지')
      assert.equal(state.resendAt, before.resendAt, '재전송 잠금 유지')
      assert.equal(state.failCount, 1, '실패 횟수 유지')
      assert.equal(state.codeUsable, true)
      assert.equal(state.issue, before.issue, '새 발급이 아니므로 입력칸 비움 신호도 없다')
      assert.equal(await flow.verifyCode('123456'), false, 'wrongCode')
      assert.equal(flow.getState().failCount, 2)
    })

    it('다른 이메일이면 지금처럼 새로 시작한다', async () => {
      const { flow, api } = makeFlow({ verify: wrongCode })
      await flow.requestCode(EMAIL)
      await flow.verifyCode('000000')
      flow.changeEmail()
      assert.equal(await flow.requestCode('other@example.test'), true)
      const state = flow.getState()
      assert.equal(api.calls.request.length, 2)
      assert.equal(state.email, 'other@example.test')
      assert.equal(state.notice, 'sent')
      assert.equal(state.failCount, 0)
      // 이어서 처음 이메일로 돌아가도 앞서 기억은 버려졌다: 새로 요청한다
      flow.changeEmail()
      await flow.requestCode(EMAIL)
      assert.equal(api.calls.request.length, 3)
    })

    it('코드가 이미 못 쓰는 상태(만료·횟수 초과·다시 받음)이면 새로 요청한다', async () => {
      // 만료
      let ctx = makeFlow()
      await ctx.flow.requestCode(EMAIL)
      ctx.flow.changeEmail()
      ctx.clock.t += 300_000
      await ctx.flow.requestCode(EMAIL)
      assert.equal(ctx.api.calls.request.length, 2)
      // 횟수 초과
      ctx = makeFlow({ verify: wrongCode })
      await ctx.flow.requestCode(EMAIL)
      for (let i = 0; i < MAX_CODE_FAILURES; i += 1) await ctx.flow.verifyCode('000000')
      assert.equal(ctx.flow.getState().codeUsable, false)
      ctx.flow.changeEmail()
      ctx.clock.t += 60_000
      await ctx.flow.requestCode(EMAIL)
      assert.equal(ctx.api.calls.request.length, 2)
      assert.equal(ctx.flow.getState().failCount, 0)
      // 처음부터 다시(restart)는 기억을 버린다
      ctx = makeFlow()
      await ctx.flow.requestCode(EMAIL)
      ctx.flow.changeEmail()
      ctx.flow.restart()
      ctx.clock.t += 60_000
      await ctx.flow.requestCode(EMAIL)
      assert.equal(ctx.api.calls.request.length, 2)
    })

    it('코드를 확인한 뒤(토큰 무효로 처음부터)에는 앞서 보낸 코드를 다시 쓰지 않는다', async () => {
      const { flow, api, clock } = makeFlow({ reset: () => { throw http(400, 'RESET_TOKEN_INVALID') } })
      await flow.requestCode(EMAIL)
      await flow.verifyCode('123456')
      await flow.resetPassword(PW, PW)
      assert.equal(flow.getState().step, 'email')
      clock.t += 60_000
      await flow.requestCode(EMAIL)
      assert.equal(api.calls.request.length, 2)
    })

    it('429(1단계): 서버가 말한 시간으로 안내하고 "이미 받은 코드 입력"을 권한다. 시간·횟수는 모른다고 표시한다', async () => {
      const { flow, api, clock } = makeFlow({ request: () => { throw http(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 45 }) } })
      assert.equal(await flow.requestCode(EMAIL), false)
      let state = flow.getState()
      assert.equal(state.step, 'email')
      assert.equal(state.error.kind, 'rate-limited')
      assert.equal(state.error.message, '방금 코드를 보냈거나 요청이 많습니다. 45초 뒤에 다시 보낼 수 있습니다.')
      assert.equal(state.canEnterReceivedCode, true)
      assert.equal(flow.useReceivedCode(EMAIL), true)
      assert.equal(api.calls.request.length, 1, '요청 없이 코드 단계로')
      state = flow.getState()
      assert.equal(state.step, 'code')
      assert.equal(state.notice, 'received')
      assert.equal(state.codeKnown, false)
      assert.equal(state.codeExpiresAt, null)
      assert.equal(state.codeUsable, true)
      assert.equal(state.resendAt, clock.t + 45_000, '재전송은 서버가 말한 시간까지 잠긴다')
      assert.equal(state.canEnterReceivedCode, false)
    })

    it('받은 코드를 입력한 코드 단계: FE 추정으로 입력을 잠그지 않고 서버 응답만 따른다', async () => {
      const ctx = makeFlow({ request: () => { throw http(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 45 }) }, verify: wrongCode })
      await ctx.flow.requestCode(EMAIL)
      ctx.flow.useReceivedCode(EMAIL)
      ctx.clock.t += 24 * 3_600_000 // 우리 시계로는 만료를 알 수 없다
      for (let i = 0; i < MAX_CODE_FAILURES + 2; i += 1) {
        assert.equal(await ctx.flow.verifyCode('000000'), false)
        assert.equal(ctx.flow.getState().error.kind, 'code-invalid')
        assert.doesNotMatch(ctx.flow.getState().error.message, /남은 기회/)
        assert.equal(ctx.flow.getState().codeUsable, true)
      }
      assert.equal(ctx.api.calls.verify.length, MAX_CODE_FAILURES + 2, '모두 서버에 보낸다')
      // 서버가 만료라고 하면 그때 잠근다
      ctx.api.verifyCode = async () => { throw http(400, 'RESET_CODE_EXPIRED') }
      await ctx.flow.verifyCode('000000')
      assert.equal(ctx.flow.getState().error.kind, 'code-expired')
      assert.equal(ctx.flow.getState().codeUsable, false)
    })

    it('이 이메일로 보낸 코드가 이미 못 쓰는 것으로 알려졌다면 429에서 받은 코드 입력을 권하지 않는다', async () => {
      const ctx = makeFlow({ verify: wrongCode })
      await ctx.flow.requestCode(EMAIL)
      for (let i = 0; i < MAX_CODE_FAILURES; i += 1) await ctx.flow.verifyCode('000000')
      ctx.flow.changeEmail()
      ctx.api.requestCode = async () => { throw http(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 30 }) }
      await ctx.flow.requestCode(EMAIL)
      assert.equal(ctx.flow.getState().error.kind, 'rate-limited')
      assert.equal(ctx.flow.getState().canEnterReceivedCode, false)
      assert.equal(ctx.flow.useReceivedCode(EMAIL), false)
    })

    it('429 문구는 원인을 단정하지 않고 가입 여부를 말하지 않는다', () => {
      for (const seconds of [null, 30, 900]) {
        const { message } = describeResetError('request', http(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: seconds }))
        assert.match(message, /^방금 코드를 보냈거나 요청이 많습니다\. .+에 다시 보낼 수 있습니다\.$/)
        assert.doesNotMatch(message, /가입|계정/)
      }
      assert.match(describeResetError('request', http(429, 'X', { retryAfterSeconds: 900 })).message, /15분 뒤에 다시/)
    })
  })

  describe('#2 A-12 AUTH_STATE_UNAVAILABLE와 이어진 RESET_TOKEN_INVALID', () => {
    const unavailable = () => http(503, 'AUTH_STATE_UNAVAILABLE')
    const tokenInvalid = () => http(400, 'RESET_TOKEN_INVALID')
    const run = async (...failures) => {
      const ctx = makeFlow({ reset: (t, p, s, n) => { throw failures[n - 1]() } })
      await ctx.flow.requestCode(EMAIL)
      await ctx.flow.verifyCode('123456')
      for (let i = 0; i < failures.length; i += 1) await ctx.flow.resetPassword(PW, PW)
      return ctx.flow.getState()
    }

    it('503 뒤 안내: 잠시 뒤 다시 누르고, 계속 안 되면 처음부터. "이미 바뀌었다면 로그인"은 말하지 않는다', async () => {
      const state = await run(unavailable)
      assert.equal(state.step, 'password')
      assert.equal(state.error.message, '서버가 잠시 바쁩니다. 잠시 뒤에 다시 눌러 주세요. 계속 안 되면 처음부터 다시 해 주세요.')
      assert.doesNotMatch(state.error.message, /로그인|이미 바뀌/)
    })

    it('503 뒤에 이어진 토큰 무효는 "비밀번호가 바뀌지 않았습니다. 처음부터 다시 해 주세요."', async () => {
      for (const failures of [[unavailable, tokenInvalid], [unavailable, unavailable, tokenInvalid]]) {
        const state = await run(...failures)
        assert.equal(state.step, 'email')
        assert.equal(state.notice, 'restart-unchanged')
        assert.equal(RESET_MESSAGES.restartUnchanged, '비밀번호가 바뀌지 않았습니다. 처음부터 다시 해 주세요.')
      }
    })

    it('앞선 오류 없이 온 토큰 무효, 또는 결과를 모르는 시도(연결 실패·코드 없는 5xx)가 끼었으면 "바뀌었을 수 있다" 안내를 쓴다', async () => {
      for (const failures of [
        [tokenInvalid],
        [network, tokenInvalid],
        [unavailable, network, tokenInvalid],
        [network, unavailable, tokenInvalid],
        [() => http(500, null), tokenInvalid],
        [() => http(503, null), tokenInvalid],
      ]) {
        const state = await run(...failures)
        assert.equal(state.step, 'email')
        assert.equal(state.notice, 'restart', failures.map((f) => f().code ?? f().kind).join('→'))
      }
      assert.match(RESET_MESSAGES.restart, /이미 바뀌었다면 새 비밀번호로 로그인/)
    })

    it('비밀번호 규칙 오류(INVALID_INPUT, 토큰을 쓰지 않음)는 판정에 영향을 주지 않는다', async () => {
      const state = await run(unavailable, () => http(400, 'INVALID_INPUT'), tokenInvalid)
      assert.equal(state.notice, 'restart-unchanged')
    })

    it('결과 불명 안내는 그대로다(바뀌었을 수 있다)', async () => {
      const state = await run(() => http(503, 'PASSWORD_RESET_OUTCOME_UNKNOWN'))
      assert.equal(state.step, 'unknown')
      assert.match(RESET_MESSAGES.outcomeUnknown, /바뀌었을 수 있으니 먼저 새 비밀번호로 로그인/)
    })
  })

  describe('#6 시간이 지난 코드', () => {
    it('우리 시계로 만료됐으면 요청 없이 만료를 알리고 입력을 잠근다', async () => {
      const { flow, api, clock } = makeFlow()
      await flow.requestCode(EMAIL)
      clock.t += 300_000
      assert.equal(await flow.verifyCode('123456'), false)
      assert.equal(api.calls.verify.length, 0)
      assert.equal(flow.getState().error.kind, 'code-expired')
      assert.equal(flow.getState().error.next, 'resend')
      assert.equal(flow.getState().codeUsable, false)
      // 다시 보내면 풀린다
      clock.t += 60_000
      assert.equal(await flow.requestCode(EMAIL), true)
      assert.equal(await flow.verifyCode('123456'), true)
    })

    it('만료 1초 전까지는 보낸다', async () => {
      const { flow, api, clock } = makeFlow()
      await flow.requestCode(EMAIL)
      clock.t += 299_000
      assert.equal(await flow.verifyCode('123456'), true)
      assert.equal(api.calls.verify.length, 1)
    })
  })

  describe('#9 재전송 응답이 유실된 경우', () => {
    it('연결 실패로 끝난 재전송 뒤에는 이전 발급의 실패 횟수로 새 코드를 잠그지 않는다', async () => {
      const ctx = makeFlow({
        verify: wrongCode,
        request: (e, s, n) => {
          if (n === 2) throw network()
          return { expiresIn: 300 }
        },
      })
      await ctx.flow.requestCode(EMAIL)
      for (let i = 0; i < MAX_CODE_FAILURES - 1; i += 1) await ctx.flow.verifyCode('000000')
      assert.equal(ctx.flow.getState().failCount, MAX_CODE_FAILURES - 1)
      ctx.clock.t += 60_000
      assert.equal(await ctx.flow.requestCode(EMAIL), false)
      let state = ctx.flow.getState()
      assert.equal(state.error.kind, 'network')
      assert.equal(state.notice, 'resend-unsure')
      assert.equal(state.codeKnown, false)
      assert.equal(state.codeUsable, true, '입력칸을 잠그지 않는다')
      // 서버가 새 코드를 발급했다면 이 입력은 그 코드의 첫 실패다: 이전 횟수(4)에 얹어 잠그면 안 된다
      assert.equal(await ctx.flow.verifyCode('000000'), false)
      state = ctx.flow.getState()
      assert.equal(state.error.kind, 'code-invalid')
      assert.equal(state.codeUsable, true)
      assert.doesNotMatch(state.error.message, /남은 기회|5번 틀려서/)
    })

    it('이전 발급의 만료 시각으로 새 코드를 만료로 판정하지 않는다(요청을 서버에 보내고 서버 응답을 따른다)', async () => {
      const ctx = makeFlow({
        request: (e, s, n) => {
          if (n === 2) throw network()
          return { expiresIn: 300 }
        },
      })
      await ctx.flow.requestCode(EMAIL)
      ctx.clock.t += 299_000
      await ctx.flow.requestCode(EMAIL) // 연결 실패
      ctx.clock.t += 10 * 60_000 // 이전 발급 기준으로는 한참 만료
      assert.equal(await ctx.flow.verifyCode('123456'), true)
      assert.equal(ctx.api.calls.verify.length, 1)
      // 서버가 만료라고 하면 그대로 따른다
      const expired = makeFlow({ verify: () => { throw http(400, 'RESET_CODE_EXPIRED') } })
      await expired.flow.requestCode(EMAIL)
      await expired.flow.verifyCode('123456')
      assert.equal(expired.flow.getState().error.kind, 'code-expired')
    })

    it('유실이 아닌 재전송 실패(429)는 이전 발급 상태를 그대로 믿는다. 이후 재전송이 성공하면 확정으로 돌아온다', async () => {
      const ctx = makeFlow({
        verify: wrongCode,
        request: (e, s, n) => {
          if (n === 2) throw http(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 30 })
          if (n === 3) throw network()
          return { expiresIn: 300 }
        },
      })
      await ctx.flow.requestCode(EMAIL)
      await ctx.flow.verifyCode('000000')
      ctx.clock.t += 60_000
      await ctx.flow.requestCode(EMAIL) // 429: 서버는 새 코드를 만들지 않았다
      assert.equal(ctx.flow.getState().codeKnown, true)
      assert.equal(ctx.flow.getState().failCount, 1)
      ctx.clock.t += 60_000
      await ctx.flow.requestCode(EMAIL) // 연결 실패
      assert.equal(ctx.flow.getState().codeKnown, false)
      ctx.clock.t += 60_000
      await ctx.flow.requestCode(EMAIL) // 성공
      const state = ctx.flow.getState()
      assert.equal(state.codeKnown, true)
      assert.equal(state.failCount, 0)
      assert.equal(state.codeExpiresAt, ctx.clock.t + 300_000)
      assert.equal(state.notice, 'resent')
    })

    it('응답 해석 실패·예상 밖 오류도 같은 취급이고, 서버가 응답한 오류(503 코드)는 아니다', async () => {
      for (const [failure, unknown] of [
        [() => new ApiError({ kind: 'parse', status: 202 }), true],
        [() => new Error('boom'), true],
        // U2: 저장 단계(Redis)에서도 나는 AUTH_STATE_UNAVAILABLE과 코드 없는 5xx(프록시 502·504)는 새 코드가 저장됐을 수 있다
        [() => http(503, 'AUTH_STATE_UNAVAILABLE'), true],
        [() => http(502, null), true],
        [() => http(504, null), true],
        [() => http(500, null), true],
        // 저장 전에 끝나는 실패: 발송 수단 없음(503 PASSWORD_RESET_UNAVAILABLE)·요청 제한·입력 오류
        [() => http(503, 'PASSWORD_RESET_UNAVAILABLE'), false],
        [() => http(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 30 }), false],
        [() => http(400, 'INVALID_INPUT'), false],
      ]) {
        const ctx = makeFlow({ request: (e, s, n) => { if (n === 2) throw failure(); return { expiresIn: 300 } } })
        await ctx.flow.requestCode(EMAIL)
        ctx.clock.t += 60_000
        await ctx.flow.requestCode(EMAIL)
        assert.equal(ctx.flow.getState().codeKnown, !unknown, String(failure()))
      }
    })
  })

  it('#11 입력 때문에 생긴 오류만 입력 오류로 본다', () => {
    for (const [error, expected] of [
      [describeResetError('request', http(400, 'INVALID_INPUT')), true],
      [describeResetError('verify', http(400, 'RESET_CODE_INVALID'), { failCount: 1 }), true],
      [describeResetError('verify', http(400, 'RESET_CODE_INVALID'), { failCount: 5 }), true],
      [describeResetError('verify', http(400, 'RESET_CODE_INVALID'), { countKnown: false }), true],
      [describeResetError('reset', http(400, 'INVALID_INPUT')), true],
      [describeResetError('request', network()), false],
      [describeResetError('request', http(503, 'AUTH_STATE_UNAVAILABLE')), false],
      [describeResetError('request', http(503, 'PASSWORD_RESET_UNAVAILABLE')), false],
      [describeResetError('request', http(429, 'TOO_MANY_REQUESTS')), false],
      [describeResetError('verify', http(400, 'RESET_CODE_EXPIRED')), false],
      [describeResetError('reset', http(500, null)), false],
      [null, false],
    ]) {
      assert.equal(isInputError(error), expected, error?.kind)
    }
  })
})

describe('SCRUM-28 재검토 반영: 흐름 (대역 API)', () => {
  const wrongCode = () => {
    throw http(400, 'RESET_CODE_INVALID')
  }
  const limit = (seconds = 30) => http(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: seconds })

  describe('N1 남은 시간을 모르는 코드로 이메일 다시 입력 뒤 같은 이메일', () => {
    it('429 뒤 "이미 받은 코드 입력"으로 코드 단계에 있다가 이메일 다시 입력 → 보내기: 요청을 실제로 보내고 202면 새 발급으로 안내한다', async () => {
      const { flow, api, clock } = makeFlow({ request: (e, s, n) => { if (n === 1) throw limit(); return { expiresIn: 300 } } })
      assert.equal(await flow.requestCode(EMAIL), false)
      assert.equal(flow.getState().canEnterReceivedCode, true)
      assert.equal(flow.useReceivedCode(EMAIL), true)
      assert.equal(flow.getState().codeKnown, false)
      flow.changeEmail()
      clock.t += 60_000
      const issue = flow.getState().issue
      assert.equal(await flow.requestCode(EMAIL), true)
      assert.equal(api.calls.request.length, 2, '누른 보내기를 조용히 생략하지 않는다')
      const state = flow.getState()
      assert.equal(state.notice, 'sent')
      assert.equal(state.codeKnown, true)
      assert.equal(state.codeExpiresAt, clock.t + 300_000)
      assert.equal(state.issue, issue + 1)
    })

    it('같은 상황에서 요청이 429이면 이메일 단계에 남아 대기 시간을 안내하고, 받은 코드 입력은 여전히 권한다', async () => {
      const { flow, api } = makeFlow({ request: () => { throw limit(45) } })
      await flow.requestCode(EMAIL)
      flow.useReceivedCode(EMAIL)
      flow.changeEmail()
      assert.equal(await flow.requestCode(EMAIL), false)
      assert.equal(api.calls.request.length, 2)
      const state = flow.getState()
      assert.equal(state.step, 'email')
      assert.equal(state.error.kind, 'rate-limited')
      assert.match(state.error.message, /45초 뒤/)
      assert.equal(state.canEnterReceivedCode, true, '메일함에 유효한 코드가 있을 수 있다')
      assert.equal(flow.useReceivedCode(EMAIL), true)
    })

    it('재전송 응답이 유실돼 코드를 모르는 상태에서도 같다: 이메일 다시 입력 → 보내기는 요청을 보낸다', async () => {
      const { flow, api, clock } = makeFlow({ request: (e, s, n) => { if (n === 2) throw network(); return { expiresIn: 300 } } })
      await flow.requestCode(EMAIL)
      clock.t += 60_000
      await flow.requestCode(EMAIL) // 유실
      assert.equal(flow.getState().codeKnown, false)
      flow.changeEmail()
      clock.t += 60_000
      assert.equal(await flow.requestCode(EMAIL), true)
      assert.equal(api.calls.request.length, 3)
      assert.equal(flow.getState().notice, 'sent')
      assert.equal(flow.getState().codeKnown, true)
    })

    it('남은 시간을 아는 유효한 코드는 지금처럼 요청 없이 돌아온다(회귀 방지)', async () => {
      const { flow, api } = makeFlow()
      await flow.requestCode(EMAIL)
      flow.changeEmail()
      assert.equal(await flow.requestCode(EMAIL), true)
      assert.equal(api.calls.request.length, 1)
      assert.equal(flow.getState().notice, 'returned')
    })
  })

  describe('N2 확인에 쓴 코드가 있는 이메일', () => {
    const verified = async (extra = {}) => {
      const ctx = makeFlow({ request: (e, s, n) => { if (n === 2) throw limit(); return { expiresIn: 300 } }, ...extra })
      await ctx.flow.requestCode(EMAIL)
      assert.equal(await ctx.flow.verifyCode('123456'), true)
      return ctx
    }

    it('3단계에서 "처음부터 다시 하기" 뒤 같은 이메일이 429이면 받은 코드 입력을 권하지 않고 대기 시간만 안내한다', async () => {
      const { flow } = await verified()
      flow.restart({ keepEmail: true })
      assert.equal(await flow.requestCode(EMAIL), false)
      const state = flow.getState()
      assert.equal(state.error.kind, 'rate-limited')
      assert.match(state.error.message, /30초 뒤/)
      assert.equal(state.canEnterReceivedCode, false)
      assert.equal(flow.useReceivedCode(EMAIL), false, '버튼이 없어도 호출로 코드 단계에 들어가지 않는다')
      assert.equal(flow.getState().step, 'email')
    })

    it('토큰 무효로 처음 단계로 돌아온 뒤에도 같다', async () => {
      const { flow } = await verified({ reset: () => { throw http(400, 'RESET_TOKEN_INVALID') } })
      assert.equal(await flow.resetPassword(PW, PW), false)
      assert.equal(flow.getState().step, 'email')
      assert.equal(await flow.requestCode(EMAIL), false)
      assert.equal(flow.getState().canEnterReceivedCode, false)
    })

    it('다른 이메일이거나, 그 이메일에 새 코드가 발급된 뒤에는 권한다', async () => {
      const ctx = makeFlow({ request: (e, s, n) => { if (n === 2 || n === 4) throw limit(); return { expiresIn: 300 } } })
      await ctx.flow.requestCode(EMAIL)
      await ctx.flow.verifyCode('123456')
      ctx.flow.restart({ keepEmail: true })
      // 다른 이메일의 429
      await ctx.flow.requestCode('other@example.test') // n=2 → 429
      assert.equal(ctx.flow.getState().canEnterReceivedCode, true)
      // 같은 이메일에 새 코드(202, n=3)가 발급되면 확인에 쓴 코드가 아니다
      ctx.flow.restart({ keepEmail: false })
      assert.equal(await ctx.flow.requestCode(EMAIL), true)
      ctx.flow.restart({ keepEmail: true })
      assert.equal(await ctx.flow.requestCode(EMAIL), false) // n=4 → 429
      assert.equal(ctx.flow.getState().canEnterReceivedCode, true)
    })
  })

  describe('U2 재전송이 새 코드를 저장했을 수 있는 실패', () => {
    for (const [label, failure] of [
      ['코드 없는 502', () => http(502, null)],
      ['코드 없는 504', () => http(504, null)],
      ['503 AUTH_STATE_UNAVAILABLE', () => http(503, 'AUTH_STATE_UNAVAILABLE')],
    ]) {
      it(`${label}: 이전 발급의 실패 횟수·만료로 입력을 잠그지 않고 서버 응답을 따른다`, async () => {
        const ctx = makeFlow({ verify: wrongCode, request: (e, s, n) => { if (n === 2) throw failure(); return { expiresIn: 300 } } })
        await ctx.flow.requestCode(EMAIL)
        for (let i = 0; i < MAX_CODE_FAILURES - 1; i += 1) await ctx.flow.verifyCode('000000')
        ctx.clock.t += 299_000
        assert.equal(await ctx.flow.requestCode(EMAIL), false)
        let state = ctx.flow.getState()
        assert.equal(state.notice, 'resend-unsure')
        assert.equal(state.codeKnown, false)
        assert.equal(state.codeUsable, true)
        assert.equal(state.failCount, 0)
        ctx.clock.t += 10 * 60_000 // 이전 발급 기준으로는 한참 만료
        assert.equal(await ctx.flow.verifyCode('000000'), false)
        state = ctx.flow.getState()
        assert.equal(ctx.api.calls.verify.length, MAX_CODE_FAILURES, '요청을 서버에 보냈다')
        assert.equal(state.error.kind, 'code-invalid')
        assert.doesNotMatch(state.error.message, /남은 기회|5번 틀려서/)
      })
    }

    it('저장될 수 없는 실패(발송 수단 없음 503·429)는 이전 발급 상태를 그대로 믿는다', async () => {
      for (const failure of [() => http(503, 'PASSWORD_RESET_UNAVAILABLE'), () => limit()]) {
        const ctx = makeFlow({ verify: wrongCode, request: (e, s, n) => { if (n === 2) throw failure(); return { expiresIn: 300 } } })
        await ctx.flow.requestCode(EMAIL)
        await ctx.flow.verifyCode('000000')
        ctx.clock.t += 60_000
        await ctx.flow.requestCode(EMAIL)
        const state = ctx.flow.getState()
        assert.equal(state.codeKnown, true)
        assert.equal(state.failCount, 1)
        assert.notEqual(state.notice, 'resend-unsure')
      }
    })
  })
})

describe('흐름 (실제 인증 mock, HTTP)', () => {
  let server
  let api
  before(async () => {
    server = await startMockServer()
    // 같은 출처 요청 모양 그대로: 공통 HTTP 클라이언트 + 쿠키 없는 fetch
    const requests = []
    server.requests = requests
    const client = createHttpClient({
      baseUrl: `${server.origin}/api/v1`,
      env: mockEnv(async (url, init) => {
        const response = await fetch(url, init)
        requests.push({ url: String(url), credentials: init?.credentials, setCookie: response.headers.get('set-cookie'), status: response.status })
        return response
      }),
    })
    api = createPasswordResetApi(client)
  })
  after(() => server.close())
  beforeEach(() => {
    server.control('reset')
    server.requests.length = 0
  })
  afterEach(settleAuthHarness)

  const login = (email, password) =>
    fetch(`${server.origin}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })

  it('성공: 새 비밀번호로 로그인되고 이전 비밀번호는 거절된다. 쿠키는 보내지도 받지도 않는다', async () => {
    const flow = createPasswordResetFlow({ api })
    assert.equal(await flow.requestCode(MOCK_ACCOUNT.email), true)
    assert.equal(await flow.verifyCode(MOCK_RESET_CODE), true)
    assert.equal(await flow.resetPassword(PW, PW), true)
    assert.equal(flow.getState().step, 'done')
    assert.equal((await login(MOCK_ACCOUNT.email, PW)).status, 200)
    assert.equal((await login(MOCK_ACCOUNT.email, MOCK_ACCOUNT.password)).status, 401)
    const reset = server.requests.filter((r) => r.url.includes('/password-reset'))
    assert.equal(reset.length, 3)
    for (const r of reset) {
      assert.equal(r.credentials, 'omit')
      assert.equal(r.setCookie, null)
    }
    assert.equal(reset[2].status, 204)
  })

  it('가입하지 않은 이메일도 A-10은 같은 202이고 어떤 코드도 맞지 않는다(계정 여부를 알리지 않음)', async () => {
    const known = await api.requestCode(MOCK_ACCOUNT.email)
    const unknown = await api.requestCode('nobody@example.test')
    assert.deepEqual(known, unknown)
    await assert.rejects(api.verifyCode('nobody@example.test', MOCK_RESET_CODE), (e) => e.code === 'RESET_CODE_INVALID')
  })

  it('코드 틀림 5번 → 이후 맞는 코드도 RESET_CODE_INVALID, 다시 보내기(60초 뒤)로 복구', async () => {
    const clock = { t: Date.now() }
    const flow = createPasswordResetFlow({ api, now: () => clock.t })
    await flow.requestCode(MOCK_ACCOUNT.email)
    for (let i = 0; i < MAX_CODE_FAILURES; i += 1) await flow.verifyCode('000000')
    assert.equal(flow.getState().error.kind, 'attempts-exceeded')
    // 서버도 이 코드를 지웠다
    await assert.rejects(api.verifyCode(MOCK_ACCOUNT.email, MOCK_RESET_CODE), (e) => e.code === 'RESET_CODE_INVALID')
    // FE 잠금이 풀리는 60초 전에 보내면 서버가 429(Retry-After)로 막는다
    await assert.rejects(api.requestCode(MOCK_ACCOUNT.email), (e) => e.status === 429 && e.retryAfterSeconds > 0)
  })

  it('조작 항목: 발송 불가 503·요청 제한 429·코드 만료·토큰 무효·재설정 503·결과 불명', async () => {
    const flow = () => createPasswordResetFlow({ api })
    server.control('pwreset-unavailable')
    let f = flow()
    assert.equal(await f.requestCode(MOCK_ACCOUNT.email), false)
    assert.equal(f.getState().error.kind, 'unavailable')

    server.control('pwreset-429')
    f = flow()
    assert.equal(await f.requestCode(MOCK_ACCOUNT.email), false)
    assert.equal(f.getState().error.kind, 'rate-limited')
    assert.match(f.getState().error.message, /30초 뒤/)

    f = flow()
    await f.requestCode('limit-a@example.test')
    server.control('pwreset-expired')
    await f.verifyCode(MOCK_RESET_CODE)
    assert.equal(f.getState().error.kind, 'code-expired')

    for (const [action, kind, step] of [
      ['pwreset-token-invalid', 'token-invalid', 'email'],
      ['pwreset-unknown', 'outcome-unknown', 'unknown'],
      ['pwreset-unknown-committed', 'outcome-unknown', 'unknown'],
    ]) {
      server.control('reset')
      f = flow()
      await f.requestCode(MOCK_ACCOUNT.email)
      await f.verifyCode(MOCK_RESET_CODE)
      server.control(action)
      assert.equal(await f.resetPassword(PW, PW), false, action)
      assert.equal(f.getState().step, step, action)
      assert.ok(describeResetError('reset', http(503, kind === 'token-invalid' ? 'RESET_TOKEN_INVALID' : 'PASSWORD_RESET_OUTCOME_UNKNOWN')).kind === kind)
      const changed = (await login(MOCK_ACCOUNT.email, PW)).status === 200
      assert.equal(changed, action === 'pwreset-unknown-committed', `${action}: 반영 여부`)
    }

    server.control('reset')
    f = flow()
    await f.requestCode(MOCK_ACCOUNT.email)
    await f.verifyCode(MOCK_RESET_CODE)
    server.control('pwreset-503')
    assert.equal(await f.resetPassword(PW, PW), false)
    assert.equal(f.getState().step, 'password')
    assert.equal(f.getState().error.kind, 'busy')
    assert.equal(await f.resetPassword(PW, PW), true, '같은 토큰으로 다시 시도하면 바뀐다')
  })

  it('토큰을 소비한 뒤의 503(AUTH_STATE_UNAVAILABLE): 같은 토큰은 RESET_TOKEN_INVALID이지만 비밀번호는 바뀌지 않았다고 안내한다', async () => {
    const f = createPasswordResetFlow({ api })
    await f.requestCode(MOCK_ACCOUNT.email)
    await f.verifyCode(MOCK_RESET_CODE)
    server.control('pwreset-503-consumed')
    assert.equal(await f.resetPassword(PW, PW), false)
    assert.equal(f.getState().step, 'password')
    assert.match(f.getState().error.message, /계속 안 되면 처음부터 다시 해 주세요/)
    assert.equal(await f.resetPassword(PW, PW), false, '같은 토큰은 이미 소비됐다')
    assert.equal(f.getState().step, 'email')
    assert.equal(f.getState().notice, 'restart-unchanged')
    assert.equal(server.counters().pwresetReset, 2)
    assert.equal((await login(MOCK_ACCOUNT.email, PW)).status, 401, '바뀌지 않았다')
    assert.equal((await login(MOCK_ACCOUNT.email, MOCK_ACCOUNT.password)).status, 200)
  })

  it('토큰을 소비하기 전의 503과 소비한 뒤의 503은 mock에서 구별된다', async () => {
    await api.requestCode(MOCK_ACCOUNT.email)
    const { resetToken } = await api.verifyCode(MOCK_ACCOUNT.email, MOCK_RESET_CODE)
    server.control('pwreset-503')
    await assert.rejects(api.reset(resetToken, PW), (e) => e.code === 'AUTH_STATE_UNAVAILABLE')
    await api.reset(resetToken, PW) // 아직 살아 있다
    server.control('reset')
    await api.requestCode(MOCK_ACCOUNT.email)
    const second = await api.verifyCode(MOCK_ACCOUNT.email, MOCK_RESET_CODE)
    server.control('pwreset-503-consumed')
    await assert.rejects(api.reset(second.resetToken, PW + 'x'), (e) => e.code === 'AUTH_STATE_UNAVAILABLE')
    await assert.rejects(api.reset(second.resetToken, PW + 'x'), (e) => e.code === 'RESET_TOKEN_INVALID')
  })

  it('토큰은 일회용이다: 두 번째 사용은 RESET_TOKEN_INVALID', async () => {
    await api.requestCode(MOCK_ACCOUNT.email)
    const { resetToken } = await api.verifyCode(MOCK_ACCOUNT.email, MOCK_RESET_CODE)
    await api.reset(resetToken, PW)
    await assert.rejects(api.reset(resetToken, PW + 'x'), (e) => e.code === 'RESET_TOKEN_INVALID')
  })
})
