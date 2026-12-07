import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import {
  RESEND_INTERVAL_SECONDS,
  SOCIAL_MESSAGES,
  SOCIAL_SIGNUP_ENTRY_TTL_MS,
  TERMINAL_STEPS,
  createSocialSignupApi,
  createSocialSignupFlow,
  describeEmailStepError,
  describeSignupError,
  setSocialSignupEntry,
  takeSocialSignupEntry,
} from '../src/auth/socialSignup.js'

/** SCRUM-28 소셜 가입 흐름(A-13·A-14·A-9)의 로직. 화면은 socialSignupView.test.mjs. */
const problem = (status, code, { retryAfterSeconds = null, errors = [] } = {}) =>
  new ApiError({ kind: 'http', status, code, problem: true, retryAfterSeconds, errors })
const network = () => new ApiError({ kind: 'network' })
const AGREEMENTS = { terms: true, privacy: true, marketing: false }
const PROFILE = { nickname: '농부1호', agreements: AGREEMENTS }

function fakeApi(script = {}) {
  const calls = []
  const answer = (name) => async (...args) => {
    calls.push({ name, args: args.slice(0, -1) })
    const next = script[name]?.shift()
    if (next instanceof Error) throw next
    return typeof next === 'function' ? next() : next
  }
  return { api: { requestCode: answer('requestCode'), verifyCode: answer('verifyCode'), signup: answer('signup') }, calls }
}
const clock = (start = 1_000_000) => {
  const t = { at: start, now: () => t.at }
  return t
}

describe('요청 형태 (credentials include, JSON 본문)', () => {
  it('세 요청 모두 쿠키를 포함하고 JSON 본문에는 정해진 값만 있다', async () => {
    const seen = []
    const client = createHttpClient({
      baseUrl: '/api/v1',
      env: mockEnv(async (url, init) => {
        seen.push({ url, method: init.method, credentials: init.credentials, type: init.headers.get('content-type'), body: JSON.parse(init.body) })
        return new Response(url.endsWith('/codes') ? JSON.stringify({ expiresIn: 300 }) : null, {
          status: url.endsWith('/codes') ? 202 : 204,
          headers: url.endsWith('/codes') ? { 'content-type': 'application/json' } : {},
        })
      }),
    })
    const api = createSocialSignupApi(client)
    // 본문에 더 얹힌 값(이메일·제공자·증명)은 A-9에서 보내지 않는다
    await api.requestCode('a@b.co')
    await api.verifyCode('123456')
    await api.signup({ nickname: '농부1호', agreements: AGREEMENTS, email: 'x@y.z', provider: 'google', proof: 'p' })
    assert.deepEqual(
      seen.map((r) => [r.method, r.url, r.credentials, r.type, r.body]),
      [
        ['POST', '/api/v1/auth/oauth2/signup-email/codes', 'include', 'application/json', { email: 'a@b.co' }],
        ['POST', '/api/v1/auth/oauth2/signup-email/verifications', 'include', 'application/json', { code: '123456' }],
        ['POST', '/api/v1/auth/oauth2/signup', 'include', 'application/json', { nickname: '농부1호', agreements: AGREEMENTS }],
      ],
    )
  })
})

describe('화면 진입 표시(콜백 → 가입 화면)', () => {
  it('한 번 읽으면 지워진다. NEED_PROFILE은 profile, NEED_EMAIL_VERIFICATION은 email', () => {
    setSocialSignupEntry('NEED_PROFILE', 0)
    assert.equal(takeSocialSignupEntry(1), 'profile')
    assert.equal(takeSocialSignupEntry(1), null)
    setSocialSignupEntry('NEED_EMAIL_VERIFICATION', 0)
    assert.equal(takeSocialSignupEntry(1), 'email')
  })
  it('다른 값·10분이 지난 값·시계가 거꾸로 간 값은 쓰지 않는다(직접 접근과 같다)', () => {
    setSocialSignupEntry('SUCCESS', 0)
    assert.equal(takeSocialSignupEntry(1), null)
    setSocialSignupEntry('NEED_PROFILE', 0)
    assert.equal(takeSocialSignupEntry(SOCIAL_SIGNUP_ENTRY_TTL_MS + 1), null)
    setSocialSignupEntry('NEED_PROFILE', 100)
    assert.equal(takeSocialSignupEntry(0), null)
  })
})

describe('A-13 코드 요청', () => {
  it('202: 코드 단계로 가고 expiresIn·60초 재전송 간격이 시각으로 정해진다', async () => {
    const t = clock()
    const { api, calls } = fakeApi({ requestCode: [{ expiresIn: 240 }] })
    const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
    assert.equal(await flow.requestCode(' a@b.co '), true)
    const s = flow.getState()
    assert.deepEqual([s.step, s.email, s.codeKnown, s.codeExpiresAt, s.resendAt, s.codeUsable], ['code', 'a@b.co', true, t.at + 240_000, t.at + RESEND_INTERVAL_SECONDS * 1000, true])
    assert.deepEqual(calls, [{ name: 'requestCode', args: ['a@b.co'] }])
  })

  it('expiresIn이 없으면 남은 시간을 지어내지 않는다(모름)', async () => {
    const { api } = fakeApi({ requestCode: [{}] })
    const flow = createSocialSignupFlow({ api, start: 'email' })
    await flow.requestCode('a@b.co')
    assert.deepEqual([flow.getState().codeKnown, flow.getState().codeExpiresAt], [false, null])
  })

  it('이메일 형식이 틀리면 요청을 보내지 않는다', async () => {
    const { api, calls } = fakeApi()
    const flow = createSocialSignupFlow({ api, start: 'email' })
    assert.equal(await flow.requestCode('nope'), false)
    assert.equal(calls.length, 0)
    assert.equal(flow.getState().error.kind, 'invalid-input')
  })

  it('다시 보내기는 60초가 지난 뒤에만 나간다', async () => {
    const t = clock()
    const { api, calls } = fakeApi({ requestCode: [{ expiresIn: 300 }, { expiresIn: 300 }] })
    const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
    await flow.requestCode('a@b.co')
    t.at += 59_000
    assert.equal(await flow.requestCode(), false)
    assert.equal(calls.length, 1)
    t.at += 1_000
    assert.equal(await flow.requestCode(), true)
    assert.equal(calls.length, 2)
    assert.equal(flow.getState().issue, 2, '새 코드를 받으면 화면이 입력칸을 비운다')
  })

  it('429: Retry-After만큼 그 이메일의 요청을 잠근다. 코드를 보낸 적 없는 이메일이므로 "이미 받은 코드 입력"은 권하지 않는다', async () => {
    const t = clock()
    const { api, calls } = fakeApi({ requestCode: [problem(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 120 })] })
    const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
    assert.equal(await flow.requestCode('a@b.co'), false)
    let s = flow.getState()
    assert.equal(s.step, 'email')
    assert.equal(s.error.kind, 'rate-limited')
    assert.match(s.error.message, /2분 뒤/)
    assert.equal(s.canEnterReceivedCode, false, '발송된 적 없는 이메일')
    // 잠긴 동안 같은 이메일의 요청은 나가지 않는다
    assert.equal(await flow.requestCode('a@b.co'), false)
    assert.equal(calls.length, 1)
    assert.equal(flow.useReceivedCode('a@b.co'), false)
    assert.equal(flow.getState().step, 'email')
  })

  it('코드 단계의 429는 Retry-After와 60초 중 늦은 쪽까지 재전송을 잠근다. Retry-After가 없으면 60초', async () => {
    const t = clock()
    const { api } = fakeApi({
      requestCode: [{ expiresIn: 300 }, problem(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 600 }), problem(429, 'TOO_MANY_REQUESTS')],
    })
    const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
    await flow.requestCode('a@b.co')
    t.at += 60_000
    await flow.requestCode()
    assert.equal(flow.getState().resendAt, t.at + 600_000)
    assert.equal(flow.getState().step, 'code')
    t.at += 600_000
    await flow.requestCode()
    assert.equal(flow.getState().resendAt, t.at + 60_000)
  })

  it('이메일 다시 입력: 60초 안에는 요청 없이 기다릴 시간을 알리고, 지나면 새 이메일로 보낸다', async () => {
    const t = clock()
    const { api, calls } = fakeApi({ requestCode: [{ expiresIn: 300 }, { expiresIn: 300 }] })
    const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
    await flow.requestCode('typo@b.co')
    assert.equal(flow.changeEmail(), true)
    assert.equal(flow.getState().step, 'email')
    t.at += 20_000
    assert.equal(await flow.requestCode('a@b.co'), false)
    assert.equal(calls.length, 1)
    assert.match(flow.getState().error.message, /40초 뒤에 다시 보낼 수 있습니다/)
    assert.equal(flow.getState().canEnterReceivedCode, false, '코드는 typo@b.co로 갔다. a@b.co로는 보낸 적이 없다')
    t.at += 40_000
    assert.equal(await flow.requestCode('a@b.co'), true)
    assert.deepEqual([flow.getState().email, calls.length], ['a@b.co', 2])
  })

  it('SIGNUP_TOKEN_INVALID: 끝 단계(restart). 503 OAUTH_UNAVAILABLE·AUTH_STATE_UNAVAILABLE: 잠시 뒤 다시 시도, 단계는 그대로', async () => {
    const a = createSocialSignupFlow({ api: fakeApi({ requestCode: [problem(400, 'SIGNUP_TOKEN_INVALID')] }).api, start: 'email' })
    await a.requestCode('a@b.co')
    assert.equal(a.getState().step, 'restart')
    assert.equal(a.getState().error.message, SOCIAL_MESSAGES.restart)
    for (const code of ['OAUTH_UNAVAILABLE', 'AUTH_STATE_UNAVAILABLE']) {
      const flow = createSocialSignupFlow({ api: fakeApi({ requestCode: [problem(503, code)] }).api, start: 'email' })
      await flow.requestCode('a@b.co')
      assert.equal(flow.getState().step, 'email', code)
      assert.equal(flow.getState().error.message, SOCIAL_MESSAGES.emailUnavailable, code)
    }
  })

  it('INVALID_INPUT은 이메일 형식 안내. 연결 실패는 다시 눌러 달라는 안내', () => {
    assert.equal(describeEmailStepError('request', problem(400, 'INVALID_INPUT')).message, SOCIAL_MESSAGES.invalidEmail)
    assert.equal(describeEmailStepError('request', network()).kind, 'network')
  })

  it('A-13 단계 문구는 계정이 있는지 추측하게 하지 않는다', () => {
    const texts = [
      SOCIAL_MESSAGES.codeRequested,
      SOCIAL_MESSAGES.emailUnavailable,
      SOCIAL_MESSAGES.invalidEmail,
      ...[problem(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 30 }), problem(400, 'INVALID_INPUT'), problem(503, 'SIGNUP_EMAIL_UNAVAILABLE')].map(
        (e) => describeEmailStepError('request', e).message,
      ),
    ]
    for (const text of texts) assert.doesNotMatch(text, /가입된|이미 가입|계정이 있|존재/, text)
  })
})

describe('A-14 코드 확인', () => {
  const ready = async (script, t = clock()) => {
    const fake = fakeApi({ requestCode: [{ expiresIn: 300 }], ...script })
    const flow = createSocialSignupFlow({ api: fake.api, start: 'email', now: t.now })
    await flow.requestCode('a@b.co')
    return { flow, t, calls: fake.calls }
  }

  it('204: 닉네임·약관 단계로 간다', async () => {
    const { flow, calls } = await ready({ verifyCode: [null] })
    assert.equal(await flow.verifyCode('123456'), true)
    assert.equal(flow.getState().step, 'profile')
    assert.equal(flow.getState().notice, 'verified')
    assert.deepEqual(calls.at(-1), { name: 'verifyCode', args: ['123456'] })
  })

  it('EMAIL_CODE_INVALID: 다시 입력. 남은 횟수는 말하지 않는다', async () => {
    const { flow } = await ready({ verifyCode: [problem(400, 'EMAIL_CODE_INVALID')] })
    await flow.verifyCode('000000')
    const s = flow.getState()
    assert.deepEqual([s.step, s.codeUsable, s.error.kind], ['code', true, 'code-invalid'])
    assert.doesNotMatch(s.error.message, /\d+\s*번|남은/)
  })

  it('EMAIL_CODE_EXPIRED: 코드를 잠그고 새 코드를 받게 한다', async () => {
    const { flow } = await ready({ verifyCode: [problem(400, 'EMAIL_CODE_EXPIRED')] })
    await flow.verifyCode('123456')
    const s = flow.getState()
    assert.deepEqual([s.step, s.codeUsable, s.error.kind, s.error.next], ['code', false, 'code-expired', 'resend'])
  })

  it('429: 그 코드는 잠기고, 새 코드는 Retry-After 뒤에 받을 수 있다', async () => {
    const { flow, t } = await ready({ verifyCode: [problem(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 90 })] })
    t.at += 10_000 // 재전송 간격(60초)은 아직 남아 있고 Retry-After가 더 늦다
    await flow.verifyCode('123456')
    const s = flow.getState()
    assert.equal(s.codeUsable, false)
    assert.equal(s.error.kind, 'locked')
    assert.match(s.error.message, /2분 뒤/)
    assert.equal(s.resendAt, t.at + 90_000)
    assert.equal(await flow.verifyCode('123456'), false, '잠긴 코드로는 요청하지 않는다')
  })

  it('INVALID_INPUT은 형식 안내, SIGNUP_TOKEN_INVALID는 restart', async () => {
    const a = await ready({ verifyCode: [problem(400, 'INVALID_INPUT')] })
    await a.flow.verifyCode('12')
    assert.equal(a.flow.getState().error.message, SOCIAL_MESSAGES.invalidCodeFormat)
    const b = await ready({ verifyCode: [problem(400, 'SIGNUP_TOKEN_INVALID')] })
    await b.flow.verifyCode('123456')
    assert.equal(b.flow.getState().step, 'restart')
  })

  it('우리 시계로 만료된 코드는 요청 없이 알린다. 모르는 코드(받은 코드 입력)는 막지 않는다', async () => {
    const { flow, t, calls } = await ready({})
    t.at += 300_000
    assert.equal(await flow.verifyCode('123456'), false)
    assert.equal(calls.filter((c) => c.name === 'verifyCode').length, 0)
    assert.equal(flow.getState().error.kind, 'code-expired')

    const { api, calls: c2 } = fakeApi({ requestCode: [{}], verifyCode: [null] })
    const other = createSocialSignupFlow({ api, start: 'email', now: t.now })
    await other.requestCode('a@b.co') // expiresIn이 없어 남은 시간을 모른다
    other.changeEmail()
    assert.equal(await other.requestCode('a@b.co'), false, '60초 간격 안')
    assert.equal(other.useReceivedCode('a@b.co'), true)
    t.at += 10 * 60_000
    assert.equal(await other.verifyCode('123456'), true)
    assert.equal(c2.filter((c) => c.name === 'verifyCode').length, 1)
  })
})

describe('A-9 가입', () => {
  const flowFor = (error, start = 'profile') => createSocialSignupFlow({ api: fakeApi({ signup: [error] }).api, start })

  it('201: done. 자동 로그인 같은 후속 요청은 흐름에 없다', async () => {
    const { api, calls } = fakeApi({ signup: [{ memberId: 1 }] })
    const flow = createSocialSignupFlow({ api })
    assert.equal(await flow.submitProfile(PROFILE), true)
    assert.equal(flow.getState().step, 'done')
    assert.deepEqual(calls.map((c) => c.name), ['signup'])
  })

  it('고쳐 다시 보낼 수 있는 오류는 profile에 남고 같은 흐름으로 다시 보낼 수 있다', async () => {
    const cases = [
      [problem(409, 'NICKNAME_DUPLICATED'), 'nickname', '이미 사용 중인 닉네임입니다.'],
      [problem(400, 'TERMS_REQUIRED'), 'agreements', '필수 약관에 동의해 주세요.'],
      [problem(400, 'TERMS_VERSION_MISMATCH'), null, null],
      [problem(400, 'INVALID_INPUT', { errors: [{ field: 'nickname', message: 'x' }] }), 'nickname', '닉네임을 확인해 주세요.'],
      [problem(400, 'INVALID_INPUT', { errors: [{ field: 'email', message: 'x' }] }), null, '입력 값을 확인해 주세요.'],
    ]
    for (const [error, field, message] of cases) {
      const { api, calls } = fakeApi({ signup: [error, { memberId: 1 }] })
      const flow = createSocialSignupFlow({ api })
      await flow.submitProfile(PROFILE)
      const s = flow.getState()
      assert.equal(s.step, 'profile', error.code)
      assert.equal(s.error.field, field, error.code)
      assert.equal(s.error.code, error.code)
      if (message) assert.equal(s.error.message, message, error.code)
      assert.equal(await flow.submitProfile(PROFILE), true, `${error.code}: 고친 뒤 다시 보낼 수 있다`)
      assert.equal(calls.length, 2)
    }
  })

  it('SOCIAL_EMAIL_CONFLICT: 끝 단계(conflict). 기존 계정 로그인 안내', async () => {
    const flow = flowFor(problem(409, 'SOCIAL_EMAIL_CONFLICT'))
    await flow.submitProfile(PROFILE)
    assert.equal(flow.getState().step, 'conflict')
    assert.equal(flow.getState().error.message, SOCIAL_MESSAGES.conflict)
  })

  it('EMAIL_VERIFICATION_REQUIRED: 이메일 단계로 옮긴다(증명은 소비되지 않았다)', async () => {
    const flow = flowFor(problem(400, 'EMAIL_VERIFICATION_REQUIRED'))
    await flow.submitProfile(PROFILE)
    const s = flow.getState()
    assert.deepEqual([s.step, s.notice, s.error], ['email', 'verification-required', null])
  })

  it('SIGNUP_TOKEN_INVALID: 소셜 로그인부터 다시(restart)', async () => {
    const flow = flowFor(problem(400, 'SIGNUP_TOKEN_INVALID'))
    await flow.submitProfile(PROFILE)
    assert.equal(flow.getState().step, 'restart')
    assert.equal(flow.getState().error.message, '가입 시간이 지났거나 이미 처리됐습니다. 소셜 로그인을 다시 시작해 주세요.')
  })

  it('503·500·연결 실패·해석 실패: 결과 불명(uncertain). 자동으로도, 다시 눌러도 다시 보내지 않는다', async () => {
    const errors = [
      problem(503, 'AUTH_STATE_UNAVAILABLE'),
      problem(503, 'OAUTH_UNAVAILABLE'),
      problem(500, null),
      problem(502, null),
      network(),
      new ApiError({ kind: 'parse', status: 201 }),
      new Error('boom'),
    ]
    for (const error of errors) {
      const { api, calls } = fakeApi({ signup: [error, { memberId: 1 }] })
      const flow = createSocialSignupFlow({ api })
      assert.equal(await flow.submitProfile(PROFILE), false)
      assert.equal(flow.getState().step, 'uncertain', String(error.code ?? error.kind))
      assert.equal(flow.getState().error.message, SOCIAL_MESSAGES.uncertain)
      assert.equal(await flow.submitProfile(PROFILE), false)
      assert.equal(calls.length, 1, '재전송 없음')
    }
  })

  it('시간 초과도 결과 불명이다', async () => {
    let aborted = false
    const api = {
      signup: (_body, signal) =>
        new Promise((_resolve, reject) => signal.addEventListener('abort', () => {
          aborted = true
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        })),
    }
    const flow = createSocialSignupFlow({ api, timeoutMs: 5 })
    assert.equal(await flow.submitProfile(PROFILE), false)
    assert.equal(aborted, true)
    assert.equal(flow.getState().step, 'uncertain')
  })

  it('403 AUTH_FORBIDDEN 등 그 밖의 4xx: 처음부터 다시(failed). 계정이 만들어졌다고 말하지 않는다', async () => {
    const flow = flowFor(problem(403, 'AUTH_FORBIDDEN'))
    await flow.submitProfile(PROFILE)
    assert.equal(flow.getState().step, 'failed')
    assert.doesNotMatch(flow.getState().error.message, /만들어졌/)
  })

  it('같은 요청의 중복 제출은 한 번만 나간다', async () => {
    let release
    const calls = []
    const api = {
      signup: () => {
        calls.push(1)
        return new Promise((resolve) => (release = resolve))
      },
    }
    const flow = createSocialSignupFlow({ api })
    const first = flow.submitProfile(PROFILE)
    assert.equal(await flow.submitProfile(PROFILE), false)
    assert.equal(calls.length, 1)
    release({ memberId: 1 })
    assert.equal(await first, true)
  })

  it('describeSignupError는 단계를 정한다', () => {
    assert.equal(describeSignupError(problem(409, 'SOCIAL_EMAIL_CONFLICT')).step, 'conflict')
    assert.equal(describeSignupError(problem(400, 'EMAIL_VERIFICATION_REQUIRED')).step, 'email')
  })
})

describe('429 대기는 그 요청의 이메일에 묶는다 (재검토 지적 1)', () => {
  const limited = (seconds) => problem(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: seconds })

  it('주소 A가 한도(1시간)에 걸려도 주소 B의 요청은 실제로 나가고 서버의 답을 따른다', async () => {
    const t = clock()
    const { api, calls } = fakeApi({ requestCode: [limited(3600), { expiresIn: 300 }] })
    const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
    assert.equal(await flow.requestCode('a@b.co'), false)
    assert.match(flow.getState().error.message, /1시간 뒤/)
    assert.equal(await flow.requestCode('a@b.co'), false, '같은 이메일은 서버가 알려 준 시간까지 요청 없이 기다린다')
    assert.equal(calls.length, 1)
    assert.equal(await flow.requestCode('b@b.co'), true, '다른 이메일은 요청을 보낸다')
    assert.deepEqual(calls.map((c) => c.args[0]), ['a@b.co', 'b@b.co'])
    assert.equal(flow.getState().email, 'b@b.co')
  })

  it('B가 성공한 뒤에는 FE가 아는 60초 간격만 모든 이메일의 요청을 막는다(그 안에서는 요청 없이 기다릴 시간을 알린다)', async () => {
    const t = clock()
    const { api, calls } = fakeApi({ requestCode: [{ expiresIn: 300 }, { expiresIn: 300 }] })
    const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
    await flow.requestCode('b@b.co')
    flow.changeEmail()
    t.at += 20_000
    assert.equal(await flow.requestCode('c@b.co'), false)
    assert.match(flow.getState().error.message, /40초 뒤/)
    assert.equal(calls.length, 1)
    t.at += 40_000
    assert.equal(await flow.requestCode('c@b.co'), true)
  })

  it('코드 단계에서 A의 재전송이 1시간 429여도 이메일을 바꾸면 B는 60초 뒤에 나가고, A로 돌아오면 1시간이 남아 있다', async () => {
    const t = clock()
    const { api, calls } = fakeApi({ requestCode: [{ expiresIn: 300 }, limited(3600), { expiresIn: 300 }] })
    const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
    await flow.requestCode('a@b.co')
    t.at += 60_000
    await flow.requestCode()
    assert.equal(flow.getState().resendAt, t.at + 3_600_000, '코드 단계의 재전송은 A의 대기를 따른다')
    flow.changeEmail()
    assert.equal(await flow.requestCode('b@b.co'), true, 'B는 A의 한도와 무관하다')
    flow.changeEmail()
    t.at += 60_000
    assert.equal(await flow.requestCode('a@b.co'), false)
    assert.match(flow.getState().error.message, /58분 뒤|59분 뒤/)
    assert.equal(calls.length, 3)
  })

  it('대소문자·공백이 달라도 같은 이메일로 본다', async () => {
    const { api, calls } = fakeApi({ requestCode: [limited(600)] })
    const flow = createSocialSignupFlow({ api, start: 'email' })
    await flow.requestCode('A@B.co')
    assert.equal(await flow.requestCode(' a@b.CO '), false)
    assert.equal(calls.length, 1)
  })
})

describe('이미 받은 코드 입력은 코드를 실제로 보낸 이메일에만 (재검토 지적 4)', () => {
  const limited = (seconds) => problem(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: seconds })

  it('A로 보낸 뒤 이메일을 바꿔 B가 429면 B로는 제공하지 않는다. 간격 안에서 A를 다시 요청하면 제공하고 표시 이메일은 보낸 A다', async () => {
    const t = clock()
    const { api } = fakeApi({ requestCode: [{ expiresIn: 300 }, limited(600)] })
    const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
    await flow.requestCode('Seoul@Example.com')
    flow.changeEmail()
    t.at += 60_000
    await flow.requestCode('b@b.co')
    assert.equal(flow.getState().canEnterReceivedCode, false)
    assert.equal(flow.useReceivedCode(), false, '단추가 없는 상태')
    assert.equal(flow.getState().step, 'email')
    // 간격 안에서 A를 다시 요청하면(요청 없이 막힌다) 받은 코드 입력을 제공한다
    t.at -= 30_000
    await flow.requestCode('seoul@example.com')
    assert.equal(flow.getState().receivedEmail, 'Seoul@Example.com')
    assert.equal(flow.useReceivedCode('ignored@input.co'), true, '입력칸 값과 무관하다')
    assert.equal(flow.getState().email, 'Seoul@Example.com', '화면의 이메일은 코드가 실제로 간 이메일')
    assert.equal(flow.getState().codeKnown, false)
  })

  it('남은 시간을 알던 코드가 이미 만료됐으면 제공하지 않는다', async () => {
    const t = clock()
    const { api } = fakeApi({ requestCode: [{ expiresIn: 100 }] })
    const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
    await flow.requestCode('a@b.co')
    flow.changeEmail()
    t.at += 101_000
    assert.equal(flow.useReceivedCode('a@b.co'), false)
  })

  it('확인에 성공한 코드는 소비됐으므로 그 이메일로도 제공하지 않는다', async () => {
    const { api } = fakeApi({ requestCode: [{ expiresIn: 300 }], verifyCode: [null] })
    const flow = createSocialSignupFlow({ api, start: 'email' })
    await flow.requestCode('a@b.co')
    await flow.verifyCode('123456')
    assert.equal(flow.useReceivedCode('a@b.co'), false)
  })
})

describe('A-14 결과를 알 수 없을 때 (재검토 지적 2)', () => {
  const ready = async (error) => {
    const fake = fakeApi({ requestCode: [{ expiresIn: 300 }], verifyCode: [error, null], signup: [{ memberId: 1 }] })
    const flow = createSocialSignupFlow({ api: fake.api, start: 'email' })
    await flow.requestCode('a@b.co')
    return { flow, calls: fake.calls }
  }

  for (const [name, error] of [
    ['연결 실패', network()],
    ['응답 해석 실패', new ApiError({ kind: 'parse' })],
    ['500', problem(500, 'INTERNAL_ERROR')],
    ['502(코드 없음)', problem(502, null)],
    ['503 AUTH_STATE_UNAVAILABLE', problem(503, 'AUTH_STATE_UNAVAILABLE')],
  ]) {
    it(`${name}: 안내와 함께 닉네임·약관으로 넘어갈 길이 열리고 자동으로 넘기지 않으며 같은 코드로 다시 확인할 수도 있다`, async () => {
      const { flow, calls } = await ready(error)
      assert.equal(await flow.verifyCode('123456'), false)
      let s = flow.getState()
      assert.deepEqual([s.step, s.error.kind, s.canContinue, s.codeUsable], ['code', 'verify-unsure', true, true])
      assert.match(s.error.message, /확인 결과를 받지 못했습니다/)
      assert.equal(calls.filter((c) => c.name === 'verifyCode').length, 1, '자동으로 다시 보내지 않는다')
      // 선택 1: 같은 코드로 다시 확인
      assert.equal(await flow.verifyCode('123456'), true)
      assert.equal(flow.getState().step, 'profile')
    })

    it(`${name}: 사용자가 넘어가기를 고르면 닉네임·약관 단계이고 A-9가 성공한다`, async () => {
      const { flow, calls } = await ready(error)
      await flow.verifyCode('123456')
      assert.equal(flow.continueToProfile(), true)
      const s = flow.getState()
      assert.deepEqual([s.step, s.notice, s.canContinue], ['profile', 'verify-continue', false])
      assert.equal(await flow.submitProfile(PROFILE), true)
      assert.equal(flow.getState().step, 'done')
      assert.equal(calls.filter((c) => c.name === 'verifyCode').length, 1)
    })
  }

  it('넘어간 뒤 A-9가 EMAIL_VERIFICATION_REQUIRED이면 이메일 단계로 돌아온다', async () => {
    const fake = fakeApi({ requestCode: [{ expiresIn: 300 }], verifyCode: [network()], signup: [problem(400, 'EMAIL_VERIFICATION_REQUIRED')] })
    const flow = createSocialSignupFlow({ api: fake.api, start: 'email' })
    await flow.requestCode('a@b.co')
    await flow.verifyCode('123456')
    flow.continueToProfile()
    await flow.submitProfile(PROFILE)
    assert.deepEqual([flow.getState().step, flow.getState().notice], ['email', 'verification-required'])
  })

  it('결과가 분명한 실패(EMAIL_CODE_INVALID·503 OAUTH_UNAVAILABLE)에는 넘어가기가 열리지 않고 넘어갈 수도 없다', async () => {
    for (const error of [problem(400, 'EMAIL_CODE_INVALID'), problem(503, 'OAUTH_UNAVAILABLE')]) {
      const { flow } = await ready(error)
      await flow.verifyCode('123456')
      assert.equal(flow.getState().canContinue, false)
      assert.equal(flow.continueToProfile(), false)
      assert.equal(flow.getState().step, 'code')
    }
  })

  it('결과 불명이 아니던 순간에는 continueToProfile이 아무것도 하지 않는다(직접 호출)', async () => {
    const { flow } = await ready(network())
    assert.equal(flow.continueToProfile(), false)
  })
})

describe('A-14 결과 불명이 요청마다 지워지지 않는다 (2차 재검토 지적 1)', () => {
  const unsureFlow = async (script = {}, t = clock()) => {
    const fake = fakeApi({ requestCode: [{ expiresIn: 300 }], verifyCode: [network()], signup: [{ memberId: 1 }], ...script })
    const flow = createSocialSignupFlow({ api: fake.api, start: 'email', now: t.now })
    await flow.requestCode('a@b.co')
    await flow.verifyCode('123456')
    return { flow, t, calls: fake.calls }
  }

  it('같은 코드로 다시 확인해 EMAIL_CODE_INVALID여도 넘어가기가 남고 뜻을 알리며, 넘어가면 A-9가 성공한다', async () => {
    const { flow, calls } = await unsureFlow({ verifyCode: [network(), problem(400, 'EMAIL_CODE_INVALID')] })
    assert.equal(await flow.verifyCode('123456'), false)
    const s = flow.getState()
    assert.deepEqual([s.step, s.canContinue, s.error.kind, s.error.next], ['code', true, 'code-invalid', 'continue'])
    assert.equal(s.error.message, SOCIAL_MESSAGES.codeInvalidMaybeVerified)
    assert.match(s.error.message, /이미 끝났을 수 있습니다/)
    assert.equal(flow.continueToProfile(), true)
    assert.equal(await flow.submitProfile(PROFILE), true)
    assert.deepEqual(calls.map((c) => c.name), ['requestCode', 'verifyCode', 'verifyCode', 'signup'], '자동으로 A-9를 보내지 않았다')
  })

  it('재전송 A-13이 SIGNUP_TOKEN_INVALID여도 restart가 아니라 넘어가기가 남고, A-9가 성공한다', async () => {
    const { flow, t } = await unsureFlow({ requestCode: [{ expiresIn: 300 }, problem(400, 'SIGNUP_TOKEN_INVALID')] })
    t.at += 60_000
    assert.equal(await flow.requestCode(), false)
    const s = flow.getState()
    assert.deepEqual([s.step, s.canContinue, s.error.kind], ['code', true, 'token-maybe-verified'])
    assert.equal(s.error.message, SOCIAL_MESSAGES.tokenMaybeVerified)
    assert.equal(flow.continueToProfile(), true)
    assert.equal(await flow.submitProfile(PROFILE), true)
  })

  it('같은 경로에서 A-9가 SIGNUP_TOKEN_INVALID이면 기존대로 restart', async () => {
    const { flow, t } = await unsureFlow({ requestCode: [{ expiresIn: 300 }, problem(400, 'SIGNUP_TOKEN_INVALID')], signup: [problem(400, 'SIGNUP_TOKEN_INVALID')] })
    t.at += 60_000
    await flow.requestCode()
    flow.continueToProfile()
    await flow.submitProfile(PROFILE)
    assert.equal(flow.getState().step, 'restart')
    assert.equal(flow.getState().canContinue, false)
  })

  it('A-14의 SIGNUP_TOKEN_INVALID도 이 동안은 restart가 아니다', async () => {
    const { flow } = await unsureFlow({ verifyCode: [network(), problem(400, 'SIGNUP_TOKEN_INVALID')] })
    await flow.verifyCode('123456')
    assert.deepEqual([flow.getState().step, flow.getState().canContinue], ['code', true])
  })

  it('이메일 다시 입력 뒤에도(이메일 단계에서) 넘어가기가 남고 넘어갈 수 있다', async () => {
    const { flow } = await unsureFlow()
    assert.equal(flow.changeEmail(), true)
    const s = flow.getState()
    assert.deepEqual([s.step, s.canContinue], ['email', true])
    assert.equal(flow.continueToProfile(), true)
    assert.equal(flow.getState().step, 'profile')
  })

  it('다른 요청(결과 불명 A-13·429·형식 오류)이 지나가도 사실은 남는다', async () => {
    const { flow, t } = await unsureFlow({ requestCode: [{ expiresIn: 300 }, network(), problem(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 30 })] })
    t.at += 60_000
    await flow.requestCode()
    assert.equal(flow.getState().canContinue, true)
    t.at += 60_000
    await flow.requestCode()
    assert.equal(flow.getState().canContinue, true)
  })

  it('요청이 진행 중이어도 사라지지 않고, 그동안에는 넘어가지 못한다', async () => {
    let release
    const { flow, t } = await unsureFlow({ requestCode: [{ expiresIn: 300 }, () => new Promise((resolve) => (release = () => resolve({ expiresIn: 300 })))] })
    t.at += 60_000
    const pending = flow.requestCode()
    assert.deepEqual([flow.getState().busy, flow.getState().canContinue], [true, true])
    assert.equal(flow.continueToProfile(), false)
    release()
    await pending
  })

  it('재전송 A-13이 202면 증명이 아직 확인되지 않았다는 뜻이라 길이 사라진다', async () => {
    const { flow, t } = await unsureFlow({ requestCode: [{ expiresIn: 300 }, { expiresIn: 300 }] })
    t.at += 60_000
    assert.equal(await flow.requestCode(), true)
    assert.equal(flow.getState().canContinue, false)
    assert.equal(flow.continueToProfile(), false)
  })

  it('A-14가 204로 끝나면 사라진다. 넘어간 뒤 A-9가 EMAIL_VERIFICATION_REQUIRED면 이메일 단계에서 길이 다시 열리지 않는다', async () => {
    const a = await unsureFlow({ verifyCode: [network(), null] })
    assert.equal(await a.flow.verifyCode('123456'), true)
    assert.equal(a.flow.getState().canContinue, false)
    const b = await unsureFlow({ signup: [problem(400, 'EMAIL_VERIFICATION_REQUIRED')] })
    b.flow.continueToProfile()
    await b.flow.submitProfile(PROFILE)
    assert.deepEqual([b.flow.getState().step, b.flow.getState().canContinue], ['email', false])
  })

  it('결과 불명 이력이 없을 때의 A-13 SIGNUP_TOKEN_INVALID(재전송)는 지금처럼 restart', async () => {
    const t = clock()
    const { api } = fakeApi({ requestCode: [{ expiresIn: 300 }, problem(400, 'SIGNUP_TOKEN_INVALID')] })
    const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
    await flow.requestCode('a@b.co')
    t.at += 60_000
    await flow.requestCode()
    assert.equal(flow.getState().step, 'restart')
    assert.equal(flow.getState().error.message, SOCIAL_MESSAGES.restart)
  })
})

describe('발송이 확인된 이메일과 보냈을 수 있는 이메일을 구분한다 (2차 재검토 지적 2·4)', () => {
  it('A 성공 뒤 B 연결 실패: A의 확인된 발송이 남고 A로 받은 코드 입력이 가능하며 B를 단정하지 않는다', async () => {
    const t = clock()
    const { api } = fakeApi({ requestCode: [{ expiresIn: 300 }, network()], verifyCode: [null] })
    const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
    await flow.requestCode('a@b.co')
    flow.changeEmail()
    t.at += 60_000
    assert.equal(await flow.requestCode('b@b.co'), false)
    let s = flow.getState()
    assert.deepEqual([s.step, s.canEnterReceivedCode, s.receivedEmail], ['email', true, 'a@b.co'], '확인된 A가 대상')
    assert.equal(flow.useReceivedCode(), true)
    s = flow.getState()
    assert.deepEqual([s.step, s.email, s.sentEmail, s.maybeEmails], ['code', 'a@b.co', 'a@b.co', ['b@b.co']])
    assert.equal(await flow.verifyCode('123456'), true)
  })

  it('확인된 발송이 없으면(첫 A-13이 결과 불명) 보냈을 수 있는 이메일이 대상이고 확인된 발송으로 표시하지 않는다', async () => {
    const { api } = fakeApi({ requestCode: [network()] })
    const flow = createSocialSignupFlow({ api, start: 'email' })
    await flow.requestCode('b@b.co')
    assert.deepEqual([flow.getState().canEnterReceivedCode, flow.getState().receivedEmail], [true, 'b@b.co'])
    flow.useReceivedCode()
    const s = flow.getState()
    assert.deepEqual([s.sentEmail, s.maybeEmails], [null, ['b@b.co']])
  })

  it('새 202는 이전 보냈을 수 있음 기록을 비운다', async () => {
    const t = clock()
    const { api } = fakeApi({ requestCode: [{ expiresIn: 300 }, network(), { expiresIn: 300 }] })
    const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
    await flow.requestCode('a@b.co')
    flow.changeEmail()
    t.at += 60_000
    await flow.requestCode('b@b.co')
    t.at += 60_000
    await flow.requestCode('c@b.co')
    const s = flow.getState()
    assert.deepEqual([s.sentEmail, s.maybeEmails, s.email], ['c@b.co', [], 'c@b.co'])
  })
})

describe('A-13 다시 보내기의 결과를 알 수 없을 때 (재검토 지적 3)', () => {
  for (const [name, error] of [
    ['연결 실패', network()],
    ['500', problem(500, 'INTERNAL_ERROR')],
    ['503 AUTH_STATE_UNAVAILABLE', problem(503, 'AUTH_STATE_UNAVAILABLE')],
  ]) {
    it(`${name}: 이전 발급의 남은 시간으로 입력을 잠그지 않고 "알 수 없음"으로 둔다`, async () => {
      const t = clock()
      const { api, calls } = fakeApi({ requestCode: [{ expiresIn: 120 }, error], verifyCode: [null] })
      const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
      await flow.requestCode('a@b.co')
      t.at += 60_000
      await flow.requestCode()
      const s = flow.getState()
      assert.deepEqual([s.step, s.codeKnown, s.codeExpiresAt, s.codeUsable, s.notice], ['code', false, null, true, 'resend-unsure'])
      t.at += 300_000 // 이전 발급의 expiresIn(120초)은 한참 지났지만 새 코드일 수 있다
      assert.equal(await flow.verifyCode('123456'), true)
      assert.equal(calls.filter((c) => c.name === 'verifyCode').length, 1)
    })
  }

  it('이전 코드가 만료로 잠겨 있었어도(codeUsable=false) 새 코드가 갔을 수 있으면 입력을 연다', async () => {
    const t = clock()
    const { api } = fakeApi({
      requestCode: [{ expiresIn: 300 }, network()],
      verifyCode: [problem(400, 'EMAIL_CODE_EXPIRED')],
    })
    const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
    await flow.requestCode('a@b.co')
    await flow.verifyCode('123456')
    assert.equal(flow.getState().codeUsable, false)
    t.at += 60_000
    await flow.requestCode()
    assert.equal(flow.getState().codeUsable, true)
  })

  it('저장될 수 없는 실패(429·503 SIGNUP_EMAIL_UNAVAILABLE·400)는 결과 불명이 아니다', async () => {
    const t = clock()
    const { api } = fakeApi({ requestCode: [{ expiresIn: 300 }, problem(429, 'TOO_MANY_REQUESTS', { retryAfterSeconds: 90 })] })
    const flow = createSocialSignupFlow({ api, start: 'email', now: t.now })
    await flow.requestCode('a@b.co')
    t.at += 60_000
    await flow.requestCode()
    assert.deepEqual([flow.getState().codeKnown, flow.getState().notice], [true, 'code-requested'])
  })
})

describe('503 SIGNUP_EMAIL_UNAVAILABLE는 끝 단계 (재검토 지적 7)', () => {
  it('A-13: 다시 누르게 하지 않고 끝 단계로 간다. OAUTH_UNAVAILABLE·AUTH_STATE_UNAVAILABLE는 잠시 뒤 다시', async () => {
    const flow = createSocialSignupFlow({ api: fakeApi({ requestCode: [problem(503, 'SIGNUP_EMAIL_UNAVAILABLE')] }).api, start: 'email' })
    assert.equal(await flow.requestCode('a@b.co'), false)
    const s = flow.getState()
    assert.deepEqual([s.step, s.error.kind, s.error.message], ['unavailable', 'signup-unavailable', SOCIAL_MESSAGES.signupUnavailable])
    assert.match(SOCIAL_MESSAGES.signupUnavailable, /이 소셜 계정으로 가입할 수 없습니다.*이메일로 회원가입.*나중에 다시/)
    assert.equal(await flow.requestCode('a@b.co'), false, '끝 단계에서는 보내지 않는다')
  })
  it('A-14: 같은 끝 단계', async () => {
    const fake = fakeApi({ requestCode: [{ expiresIn: 300 }], verifyCode: [problem(503, 'SIGNUP_EMAIL_UNAVAILABLE')] })
    const flow = createSocialSignupFlow({ api: fake.api, start: 'email' })
    await flow.requestCode('a@b.co')
    await flow.verifyCode('123456')
    assert.equal(flow.getState().step, 'unavailable')
    assert.equal(flow.getState().canContinue, false)
  })
  it('끝 단계 목록에 있다', () => {
    assert.ok(TERMINAL_STEPS.includes('unavailable'))
  })
})

describe('코드 수명 문구 (재검토 지적 5)', () => {
  it('"받은 지 5분 안"이라고 단정하는 문구가 없고, 모를 때는 "최대"만 말한다', () => {
    for (const file of ['../src/auth/socialSignup.js', '../src/views/auth/SocialSignupView.vue']) {
      assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), 'utf8'), /받은 지 5분|5분 안/)
    }
    assert.match(SOCIAL_MESSAGES.received, /최대 5분/)
  })
})

describe('화면을 떠나면', () => {
  it('dispose는 진행 중 요청을 취소하고 늦은 응답은 상태를 바꾸지 않는다', async () => {
    let abortSignal
    let release
    const api = {
      signup: (_body, signal) => {
        abortSignal = signal
        return new Promise((resolve) => (release = resolve))
      },
    }
    const flow = createSocialSignupFlow({ api })
    const pending = flow.submitProfile(PROFILE)
    flow.dispose()
    assert.equal(abortSignal.aborted, true)
    release({ memberId: 1 })
    assert.equal(await pending, false)
    assert.notEqual(flow.getState().step, 'done')
  })
})

describe('저장소·주소·로그에 남기지 않는다 (소스)', () => {
  for (const file of ['../src/auth/socialSignup.js', '../src/views/auth/SocialSignupView.vue']) {
    it(file, () => {
      const text = readFileSync(new URL(file, import.meta.url), 'utf8')
      assert.doesNotMatch(text, /localStorage|sessionStorage|document\.cookie|console\./)
      assert.doesNotMatch(text, /router\.(push|replace)\([^)]*(email|code|token|nickname)/i)
      assert.doesNotMatch(text, /location\.(search|hash)|history\.(push|replace)State/)
    })
  }
})
