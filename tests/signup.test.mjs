import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import {
  createAvailabilityCheck,
  loginErrorMessage,
  signupAgreements,
  signupErrorsFrom,
  validateAgreements,
  validateEmail,
  validateNickname,
  validatePassword,
} from '../src/auth/signup.js'
import { resolveSignupDocuments } from '../src/auth/signupDocuments.js'
import { MOCK_ACCOUNT, RACE_EMAIL, RACE_NICKNAME, SLOW_EMAIL } from '../mock-server/authMock.js'
import { createBrowser, delay, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

const OFF = resolveSignupDocuments({})

/** SCRUM-23 가입 입력 검증·A-1/A-2 확인 경합·A-3 오류 분류. 응답은 개발용 인증 mock(HTTP). */
let server
let client
before(async () => {
  server = await startMockServer({ availabilityDelayMs: 10, slowAvailabilityDelayMs: 120 })
  client = createHttpClient({ env: mockEnv(createBrowser(server.origin).fetch) })
})
after(() => server.close())
beforeEach(() => server.control('reset'))
// 이전 테스트의 탭·채널·잠금 작업·HTTP 요청이 다음 테스트의 공유 서버 상태에 섞이지 않게 정리하고 기다린다
afterEach(() => settleAuthHarness())

const checkEmail = (email, signal) => client.get('/members/email-availability', { query: { email }, signal })
const checkNickname = (nickname, signal) => client.get('/members/nickname-availability', { query: { nickname }, signal })

describe('입력 검증 (명세 v2 §0 현재 기준)', () => {
  it('닉네임은 한글 완성형·영문·숫자 2~12자', () => {
    assert.equal(validateNickname('영농새내기'), null)
    assert.equal(validateNickname('ab12'), null)
    assert.ok(validateNickname('a'))
    assert.ok(validateNickname('가나다라마바사아자차카타파'))
    assert.ok(validateNickname('ㄱㄴ'), '자모만은 완성형이 아니다')
    assert.ok(validateNickname('공백 포함'))
  })
  it('비밀번호는 10자 이상만 FE에서 막는다 (조합 규칙은 팀 확인 대상)', () => {
    assert.ok(validatePassword('short'))
    assert.equal(validatePassword('abcdefghij'), null)
  })
  it('이메일 형식과 필수 약관', () => {
    assert.ok(validateEmail('no-at'))
    assert.equal(validateEmail(' farmer@example.com '), null)
    assert.ok(validateAgreements({ terms: true, privacy: false, marketing: true }))
    assert.equal(validateAgreements({ terms: true, privacy: true, marketing: false }), null)
  })
  it('가입 agreements의 marketing은 폼에 어떤 값이 남아 있어도 false (D02 MVP 미발송)', () => {
    for (const marketing of [true, 'on', null, undefined]) {
      assert.deepEqual(signupAgreements({ terms: true, privacy: true, marketing }, OFF), { terms: true, privacy: true, marketing: false })
    }
    assert.deepEqual(signupAgreements({ terms: true, privacy: false }, OFF), { terms: true, privacy: false, marketing: false })
  })
})

describe('A-1/A-2 사용 가능 여부 확인', () => {
  it('중복과 사용 가능을 구분한다', async () => {
    const email = createAvailabilityCheck(checkEmail)
    assert.equal((await email.check(MOCK_ACCOUNT.email)).status, 'unavailable')
    assert.equal(email.getState().reason, 'DUPLICATED')
    assert.equal((await email.check('new@example.test')).status, 'available')
    const nick = createAvailabilityCheck(checkNickname)
    assert.equal((await nick.check('중복닉네임')).status, 'unavailable')
    assert.equal((await nick.check('새농부')).status, 'available')
  })

  it('늦게 도착한 이전 값의 응답은 현재 값의 결과를 덮어쓰지 않는다', async () => {
    const states = []
    const email = createAvailabilityCheck(checkEmail, (s) => states.push(s))
    const slow = email.check(SLOW_EMAIL) // 120ms
    await delay(5)
    const fast = email.check(MOCK_ACCOUNT.email) // 입력 변경 → 이전 확인 취소·무효화
    assert.equal(await slow, null)
    assert.equal((await fast).status, 'unavailable')
    await delay(150)
    assert.equal(email.getState().value, MOCK_ACCOUNT.email)
    assert.ok(!states.some((s) => s.value === SLOW_EMAIL && s.status !== 'checking'))
  })

  it('취소를 무시하는 서버라도 순번이 다른 응답은 버린다', async () => {
    const resolvers = []
    const email = createAvailabilityCheck(() => new Promise((r) => resolvers.push(r)))
    const first = email.check('a@example.test')
    const second = email.check('b@example.test')
    resolvers[1]({ available: true, reason: null })
    resolvers[0]({ available: false, reason: 'DUPLICATED' })
    assert.equal(await first, null)
    assert.equal((await second).status, 'available')
    assert.equal(email.getState().value, 'b@example.test')
    assert.equal(email.isAvailableFor('a@example.test'), false)
  })

  it('입력이 바뀌면 결과를 무효화하고, 같은 값의 진행 중 확인은 공유한다', async () => {
    let calls = 0
    const email = createAvailabilityCheck(async () => {
      calls += 1
      await delay(10)
      return { available: true, reason: null }
    })
    const [a, b] = await Promise.all([email.check('x@example.test'), email.check('x@example.test')])
    assert.equal(a, b)
    assert.equal(calls, 1)
    assert.ok(email.isAvailableFor('x@example.test'))
    email.invalidate()
    assert.equal(email.getState().status, 'idle')
    assert.equal(email.isAvailableFor('x@example.test'), false)
  })

  it('429는 오류 상태로 두고 다시 확인할 수 있다', async () => {
    const email = createAvailabilityCheck(checkEmail)
    const state = await email.check('limit@example.test')
    assert.equal(state.status, 'error')
    assert.equal(state.error.status, 429)
  })
})

describe('A-3 가입 오류', () => {
  const signup = (body) => client.post('/members', body)
  const valid = { email: 'new@example.test', password: 'abcdefghij', nickname: '새농부', agreements: { terms: true, privacy: true, marketing: false } }

  it('201 가입 후 같은 값은 중복', async () => {
    const created = await signup(valid)
    assert.equal(created.email, valid.email)
    await assert.rejects(signup(valid), (e) => signupErrorsFrom(e)[0].field === 'email')
  })

  it('확인 직후 다른 가입으로 생긴 중복(EMAIL·NICKNAME_DUPLICATED)을 필드 오류로 나눈다', async () => {
    assert.equal((await checkEmail(RACE_EMAIL)).available, true)
    await assert.rejects(signup({ ...valid, email: RACE_EMAIL }), (e) => {
      assert.deepEqual(signupErrorsFrom(e), [{ field: 'email', message: '이미 가입된 이메일입니다.', code: 'EMAIL_DUPLICATED' }])
      return true
    })
    await assert.rejects(signup({ ...valid, nickname: RACE_NICKNAME }), (e) => signupErrorsFrom(e)[0].field === 'nickname')
  })

  it('TERMS_REQUIRED와 INVALID_INPUT errors[]를 정해진 문구로 연결한다 (서버 원문 미사용)', async () => {
    await assert.rejects(signup({ ...valid, agreements: { terms: true, privacy: false, marketing: false } }), (e) => {
      assert.equal(signupErrorsFrom(e)[0].field, 'agreements')
      return true
    })
    await assert.rejects(signup({ ...valid, password: 'short', nickname: 'x' }), (e) => {
      const fields = signupErrorsFrom(e).map((x) => x.field).sort()
      assert.deepEqual(fields, ['nickname', 'password'])
      assert.ok(!signupErrorsFrom(e).some((x) => x.message.includes('10자 이상')), '서버 message 원문을 쓰지 않는다')
      return true
    })
  })

  it('로그인 오류 문구', () => {
    assert.match(loginErrorMessage(new ApiError({ kind: 'http', status: 401, code: 'AUTH_INVALID_CREDENTIALS' })), /올바르지 않습니다/)
    assert.match(loginErrorMessage(new ApiError({ kind: 'http', status: 503, code: 'AUTH_STATE_UNAVAILABLE' })), /일시적으로/)
    assert.match(loginErrorMessage(new ApiError({ kind: 'network' })), /연결할 수 없습니다/)
  })
})
