import { ApiError, isAbortError, isApiError } from '../api/ApiError.js'
import { RESEND_INTERVAL_SECONDS, waitText } from './passwordReset.js'
import { signupErrorsFrom, validateEmail } from './signup.js'

/**
 * 소셜 최초 가입 (A-13 가입 이메일 코드 요청, A-14 코드 확인, A-9 가입) — SCRUM-28.
 * Vue·DOM에 의존하지 않는다. 화면은 createSocialSignupFlow의 상태만 그린다. docs/scrum28-social-signup.md
 *
 * 계약 근거: BE `docs/deployment/SCRUM-25-oauth-rollout.md` §2·§2.1, OAuthController.
 *  - 세 API 모두 HttpOnly 가입 증명 쿠키에서만 증명을 읽는다. FE는 쿠키를 읽을 수 없으므로 `credentials: 'include'`와 JSON만 보낸다.
 *    쿠키가 남아 있다고 증명이 유효한 것은 아니다. A-9 본문에는 닉네임과 약관 동의만 있고 이메일·제공자·증명은 없다.
 *  - A-13 202 { expiresIn }. 계정 존재 여부와 무관하게 같은 응답이므로 안내도 그것을 추측하게 하지 않는다.
 *  - A-14 204. 틀린 코드는 400 EMAIL_CODE_INVALID, 5번째부터 그 발급이 잠겨 429. BE는 남은 횟수를 주지 않으므로 FE도 횟수를 말하지 않는다.
 *  - A-9 201(토큰·세션 없음). 503·500·네트워크 오류는 계정이 이미 만들어졌을 수 있어 자동으로 다시 보내지 않는다.
 * 이메일·코드는 메모리에만 둔다(저장소·주소·로그 금지).
 */

/** 같은 가입 시도의 재전송 간격(BE 잠정 값 60초, 재설정 화면과 같은 상수) */
export { RESEND_INTERVAL_SECONDS }
/** 요청 하나를 기다리는 최대 시간. 넘으면 연결 실패와 같게 다룬다(A-9는 결과 불명). */
export const REQUEST_TIMEOUT_MS = 15000
/** 가입 증명의 수명(BE 10분). 화면 진입 표시가 이보다 오래되면 쓰지 않는다. */
export const SOCIAL_SIGNUP_ENTRY_TTL_MS = 10 * 60 * 1000
export const SOCIAL_SIGNUP_DONE_FLASH = '가입이 끝났습니다. 가입에 쓴 소셜 로그인으로 다시 로그인해 주세요.'

export const SOCIAL_SIGNUP_ROUTE = Object.freeze({ name: 'social-signup', path: '/auth/oauth/signup' })

// 콜백 화면 → 가입 화면의 일회용 전달값. 주소·저장소를 쓰지 않으므로 새로고침·직접 접근에는 없다.
let entry = null
/** @param {'NEED_PROFILE'|'NEED_EMAIL_VERIFICATION'} status */
export function setSocialSignupEntry(status, now = Date.now()) {
  entry = status === 'NEED_PROFILE' || status === 'NEED_EMAIL_VERIFICATION' ? { status, at: now } : null
}
/** 콜백이 정한 첫 단계('email'|'profile'). 없거나 오래됐으면 null(= 직접 접근). 한 번 읽으면 지운다. */
export function takeSocialSignupEntry(now = Date.now()) {
  const taken = entry
  entry = null
  if (!taken || now - taken.at < 0 || now - taken.at > SOCIAL_SIGNUP_ENTRY_TTL_MS) return null
  return taken.status === 'NEED_EMAIL_VERIFICATION' ? 'email' : 'profile'
}

export const SOCIAL_MESSAGES = Object.freeze({
  codeRequested: '인증 코드를 요청했습니다. 메일함을 확인해 주세요. 코드는 이전 것과 함께 쓸 수 없습니다.',
  verificationRequired: '가입을 마치려면 먼저 이메일 확인이 필요합니다. 이메일을 입력해 인증 코드를 받아 주세요.',
  verified: '이메일 확인이 끝났습니다. 닉네임과 약관 동의를 입력해 주세요.',
  received: '이미 받은 코드가 있으면 입력해 주세요. 코드는 받은 지 5분 안에서 쓸 수 있고, 남은 시간은 알 수 없습니다.',
  restart: '가입 시간이 지났거나 이미 처리됐습니다. 소셜 로그인을 다시 시작해 주세요.',
  conflict: '같은 이메일로 가입한 계정이 있어 이 소셜 계정으로는 가입할 수 없습니다. 그 이메일의 기존 계정으로 로그인해 주세요.',
  uncertain: '가입 결과를 확인하지 못했습니다. 계정이 만들어졌을 수 있으니 소셜 로그인을 다시 시작해 확인해 주세요.',
  failed: '가입하지 못했습니다. 소셜 로그인을 처음부터 다시 시작해 주세요.',
  emailUnavailable: '지금은 이메일 확인을 할 수 없습니다. 잠시 뒤 다시 시도해 주세요.',
  network: '서버에 연결할 수 없습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.',
  generic: '처리하지 못했습니다. 잠시 뒤에 다시 해 주세요.',
  invalidEmail: '이메일 형식을 확인해 주세요.',
  invalidCodeFormat: '인증 코드는 숫자 6자리입니다.',
  // 남은 시도 횟수는 BE가 알려 주지 않는다. 횟수를 지어내지 않는다.
  codeInvalid: '코드가 맞지 않습니다. 메일의 숫자 6자리를 다시 확인해 주세요. 계속 맞지 않으면 인증 코드를 다시 받아 주세요.',
  codeExpired: '코드 사용 시간이 지났습니다. "인증 코드 다시 보내기"를 눌러 새 코드를 받아 주세요.',
})

/** 가입을 이어 갈 수 없는 끝 단계 */
export const TERMINAL_STEPS = Object.freeze(['restart', 'conflict', 'uncertain', 'failed'])

const retrySeconds = (error) => (error.retryAfterSeconds > 0 ? error.retryAfterSeconds : RESEND_INTERVAL_SECONDS)
const isEmailUnavailable = (error) =>
  error.status === 503 && ['SIGNUP_EMAIL_UNAVAILABLE', 'OAUTH_UNAVAILABLE', 'AUTH_STATE_UNAVAILABLE'].includes(error.code)

/**
 * 이메일 확인 단계(A-13·A-14)의 실패 → 화면 문구와 다음 행동. 서버 detail·title 원문은 쓰지 않는다.
 * @param {'request'|'verify'} step
 * @returns {{ kind: string, message: string, next: 'retry'|'resend'|'restart' }}
 */
export function describeEmailStepError(step, error) {
  if (!isApiError(error)) return { kind: 'generic', message: SOCIAL_MESSAGES.generic, next: 'retry' }
  if (error.kind === 'network' || error.kind === 'parse') return { kind: 'network', message: SOCIAL_MESSAGES.network, next: 'retry' }
  if (error.code === 'SIGNUP_TOKEN_INVALID') return { kind: 'token-invalid', message: SOCIAL_MESSAGES.restart, next: 'restart' }
  if (error.status === 429) {
    const when = waitText(retrySeconds(error))
    return step === 'verify'
      ? { kind: 'locked', message: `확인 시도가 많아 이 코드는 더 쓸 수 없습니다. ${when}에 새 인증 코드를 받을 수 있습니다.`, next: 'resend' }
      : { kind: 'rate-limited', message: `요청이 많습니다. ${when}에 다시 보낼 수 있습니다.`, next: 'retry' }
  }
  if (isEmailUnavailable(error)) return { kind: 'unavailable', message: SOCIAL_MESSAGES.emailUnavailable, next: 'retry' }
  if (step === 'verify') {
    if (error.code === 'EMAIL_CODE_INVALID') return { kind: 'code-invalid', message: SOCIAL_MESSAGES.codeInvalid, next: 'retry' }
    if (error.code === 'EMAIL_CODE_EXPIRED') return { kind: 'code-expired', message: SOCIAL_MESSAGES.codeExpired, next: 'resend' }
    if (error.code === 'INVALID_INPUT') return { kind: 'invalid-input', message: SOCIAL_MESSAGES.invalidCodeFormat, next: 'retry' }
  } else if (error.code === 'INVALID_INPUT') {
    return { kind: 'invalid-input', message: SOCIAL_MESSAGES.invalidEmail, next: 'retry' }
  }
  return { kind: 'generic', message: SOCIAL_MESSAGES.generic, next: 'retry' }
}

/**
 * A-9의 실패 → 다음 단계와 문구. 고쳐 다시 보낼 수 있는 것('profile')은 같은 단계에 남는다.
 * 계정이 만들어졌을 수 있는 실패(5xx·연결 실패·응답 해석 실패·시간 초과)는 'uncertain'이고 자동으로 다시 보내지 않는다.
 * @returns {{ step: string, error: { kind: string, message: string, field: 'nickname'|'agreements'|null, code: string|null } | null, notice?: string }}
 */
export function describeSignupError(error) {
  if (!isApiError(error) || error.kind === 'network' || error.kind === 'parse' || error.status >= 500) {
    return { step: 'uncertain', error: { kind: 'uncertain', message: SOCIAL_MESSAGES.uncertain, field: null, code: null } }
  }
  switch (error.code) {
    case 'SIGNUP_TOKEN_INVALID':
      return { step: 'restart', error: { kind: 'token-invalid', message: SOCIAL_MESSAGES.restart, field: null, code: error.code } }
    case 'SOCIAL_EMAIL_CONFLICT':
      return { step: 'conflict', error: { kind: 'conflict', message: SOCIAL_MESSAGES.conflict, field: null, code: error.code } }
    case 'EMAIL_VERIFICATION_REQUIRED':
      return { step: 'email', error: null, notice: 'verification-required' }
    case 'NICKNAME_DUPLICATED':
    case 'TERMS_REQUIRED':
    case 'TERMS_VERSION_MISMATCH':
    case 'INVALID_INPUT': {
      // 이메일 가입과 같은 문구·규칙(signupErrorsFrom). 이 화면은 이메일·비밀번호를 보내지 않으므로 그 필드 오류는 폼 전체 안내로 둔다.
      const [item] = signupErrorsFrom(error)
      const field = item.field === 'nickname' || item.field === 'agreements' ? item.field : null
      const message = field || item.code !== 'INVALID_INPUT' ? item.message : '입력 값을 확인해 주세요.'
      return { step: 'profile', error: { kind: 'input', message, field, code: error.code } }
    }
    default:
      // 403 AUTH_FORBIDDEN·그 밖의 4xx: 증명을 소비하기 전의 거절이라 계정은 만들어지지 않았다. 되풀이하지 않고 처음부터 다시 시작하게 한다.
      return { step: 'failed', error: { kind: 'failed', message: SOCIAL_MESSAGES.failed, field: null, code: error.code } }
  }
}

/**
 * 요청 함수. client는 createHttpClient 결과(공개 API라 인증 래퍼 없이 쓴다). 가입 증명 쿠키를 보내기 위해 credentials는 include다.
 * 본문은 JSON(client가 Content-Type을 붙인다)이며 이메일(A-13)·코드(A-14)·닉네임과 동의(A-9)만 담긴다.
 */
export function createSocialSignupApi(client) {
  const init = (signal) => ({ signal, credentials: 'include' })
  return {
    /** A-13 */
    requestCode: (email, signal) => client.post('/auth/oauth2/signup-email/codes', { email }, init(signal)),
    /** A-14 */
    verifyCode: (code, signal) => client.post('/auth/oauth2/signup-email/verifications', { code }, init(signal)),
    /** A-9 */
    signup: ({ nickname, agreements }, signal) => client.post('/auth/oauth2/signup', { nickname, agreements }, init(signal)),
  }
}

/**
 * 소셜 가입 흐름. 단계: 'email' → 'code' → 'profile' → 'done'. 끝 단계: 'restart'·'conflict'·'uncertain'·'failed'.
 *  - 시작 단계는 'email'(NEED_EMAIL_VERIFICATION) 또는 'profile'(NEED_PROFILE·직접 접근). 단계 정보가 없을 때의 기본은 'profile'이며,
 *    A-9가 EMAIL_VERIFICATION_REQUIRED를 주면 'email'로 옮긴다(증명은 소비되지 않는다).
 *  - 요청은 한 번에 하나만 보낸다(busy 중 호출은 무시). dispose()는 진행 중 요청을 취소한다.
 *  - A-9가 503·500·연결 실패·시간 초과로 끝나면 'uncertain'이 되어 더는 보내지 않는다.
 *
 * state: { step, busy, email, codeExpiresAt, codeKnown, resendAt, codeUsable, canEnterReceivedCode, issue, error, notice }
 *  - codeExpiresAt·resendAt: 밀리초 시각. issue: 코드를 새로 받을 때마다 1씩 늘어난다(화면이 코드 입력칸을 비운다).
 *  - codeKnown: false면 이 코드의 남은 시간을 모른다(codeExpiresAt은 null).
 *  - notice: 'code-requested' | 'verification-required' | 'verified' | 'received' | null
 */
export function createSocialSignupFlow({ api, start = 'profile', now = () => Date.now(), timeoutMs = REQUEST_TIMEOUT_MS, onChange = () => {} }) {
  let controller = null
  let seq = 0
  let disposed = false
  // 이메일 단계에서 429를 받은 시각까지 다시 요청하지 않는다
  let limitedUntil = 0
  let state = {
    step: start === 'email' ? 'email' : 'profile',
    busy: false,
    email: '',
    codeExpiresAt: 0,
    codeKnown: true,
    resendAt: 0,
    codeUsable: false,
    canEnterReceivedCode: false,
    issue: 0,
    error: null,
    notice: null,
  }

  const set = (patch) => {
    state = { ...state, ...patch }
    onChange(state)
  }
  const stale = (current) => disposed || current !== seq

  /** 요청 하나를 보낸다. 시간 초과는 연결 실패(ApiError network)로 바꾼다. 취소(화면 이탈·늦은 응답)면 null. */
  async function run(call) {
    controller = new AbortController()
    seq += 1
    const current = seq
    const own = controller
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      own.abort()
    }, timeoutMs)
    set({ busy: true, error: null, canEnterReceivedCode: false })
    try {
      return { current, value: await call(own.signal) }
    } catch (error) {
      if (stale(current)) return null
      if (isAbortError(error) && !timedOut) return null
      return { current, failure: timedOut ? { kind: 'network', isTimeout: true } : error }
    } finally {
      clearTimeout(timer)
      if (!stale(current)) {
        controller = null
        set({ busy: false })
      }
    }
  }
  const asApiError = (failure) =>
    failure?.isTimeout ? new ApiError({ kind: 'network' }) : failure

  /** A-13: 첫 요청과 "다시 보내기"가 같다. 다시 보내기는 resendAt이 지난 뒤에만 보낸다. */
  async function requestCode(emailInput) {
    if (disposed || state.busy || (state.step !== 'email' && state.step !== 'code')) return false
    const resend = state.step === 'code'
    const email = String(emailInput ?? state.email).trim()
    const invalid = validateEmail(email)
    if (invalid) {
      set({ error: { kind: 'invalid-input', message: invalid, next: 'retry' } })
      return false
    }
    if (resend && now() < state.resendAt) return false
    if (!resend && now() < limitedUntil) {
      // 같은 가입 시도의 재전송 간격(또는 429) 안이다. 요청 없이 기다릴 시간을 알리고, 이미 받은 코드를 입력하러 돌아갈 수 있게 한다.
      const wait = Math.ceil((limitedUntil - now()) / 1000)
      set({ error: { kind: 'rate-limited', message: `${waitText(wait)}에 다시 보낼 수 있습니다.`, next: 'retry' }, canEnterReceivedCode: true })
      return false
    }
    const result = await run((signal) => api.requestCode(email, signal))
    if (!result || stale(result.current)) return false
    if (!('failure' in result)) {
      const at = now()
      const expiresIn = result.value?.expiresIn
      const known = Number.isFinite(expiresIn) && expiresIn > 0
      limitedUntil = 0
      set({
        step: 'code',
        email,
        codeExpiresAt: known ? at + expiresIn * 1000 : null,
        codeKnown: known,
        resendAt: at + RESEND_INTERVAL_SECONDS * 1000,
        codeUsable: true,
        issue: state.issue + 1,
        error: null,
        notice: 'code-requested',
      })
      return true
    }
    const error = asApiError(result.failure)
    const described = describeEmailStepError('request', error)
    if (described.next === 'restart') return end('restart', described)
    const patch = { error: described }
    if (isApiError(error) && error.status === 429) {
      limitedUntil = now() + retrySeconds(error) * 1000
      if (resend) patch.resendAt = Math.max(state.resendAt, limitedUntil)
      // 이미 받은 코드가 있을 수 있다(예: 새로고침 뒤 같은 가입 시도의 60초 간격). 메일함의 코드를 입력하러 갈 수 있게 한다.
      else patch.canEnterReceivedCode = true
    }
    set(patch)
    return false
  }

  /** 코드 단계에서 이메일 단계로 돌아간다(잘못 입력한 이메일을 고칠 때). 재전송 간격은 그대로 지킨다. */
  function changeEmail() {
    if (disposed || state.busy || state.step !== 'code') return false
    limitedUntil = Math.max(limitedUntil, state.resendAt)
    set({ step: 'email', codeUsable: false, error: null, notice: null, canEnterReceivedCode: false })
    return true
  }

  /** 429로 막힌 이메일 단계에서 "이미 받은 코드가 있으면 입력하기". 요청은 보내지 않고 남은 시간은 알 수 없다. */
  function useReceivedCode(emailInput) {
    if (disposed || state.busy || state.step !== 'email') return false
    const email = String(emailInput ?? state.email).trim()
    const invalid = validateEmail(email)
    if (invalid) {
      set({ error: { kind: 'invalid-input', message: invalid, next: 'retry' } })
      return false
    }
    set({
      step: 'code',
      email,
      codeExpiresAt: null,
      codeKnown: false,
      resendAt: Math.max(limitedUntil, now()),
      codeUsable: true,
      canEnterReceivedCode: false,
      error: null,
      notice: 'received',
    })
    return true
  }

  /** A-14. 성공하면 'profile' 단계로 간다. */
  async function verifyCode(codeInput) {
    if (disposed || state.busy || state.step !== 'code' || !state.codeUsable) return false
    // 우리 시계로 이미 만료됐으면 요청 없이 알린다(서버보다 늦게 만료로 보므로 서버가 아직 유효한 코드를 막지 않는다).
    if (state.codeKnown && now() >= state.codeExpiresAt) {
      set({ error: { kind: 'code-expired', message: SOCIAL_MESSAGES.codeExpired, next: 'resend' }, codeUsable: false })
      return false
    }
    const result = await run((signal) => api.verifyCode(String(codeInput), signal))
    if (!result || stale(result.current)) return false
    if (!('failure' in result)) {
      set({ step: 'profile', codeUsable: false, error: null, notice: 'verified' })
      return true
    }
    const error = asApiError(result.failure)
    const described = describeEmailStepError('verify', error)
    if (described.next === 'restart') return end('restart', described)
    const patch = { error: described }
    if (described.kind === 'code-expired') patch.codeUsable = false
    if (described.kind === 'locked') {
      // 이 발급은 잠겼다. 새 코드는 Retry-After 뒤에 받을 수 있다.
      patch.codeUsable = false
      patch.resendAt = Math.max(state.resendAt, now() + retrySeconds(error) * 1000)
    }
    set(patch)
    return false
  }

  /** A-9. 성공하면 'done'. 화면이 로그인 화면으로 옮긴다(자동 로그인·A-5 호출 없음). */
  async function submitProfile({ nickname, agreements }) {
    if (disposed || state.busy || state.step !== 'profile') return false
    const result = await run((signal) => api.signup({ nickname, agreements }, signal))
    if (!result || stale(result.current)) return false
    if (!('failure' in result)) {
      set({ step: 'done', error: null, notice: null })
      return true
    }
    const next = describeSignupError(asApiError(result.failure))
    if (next.step === 'email') {
      set({ step: 'email', error: null, notice: next.notice, codeUsable: false })
    } else if (next.step === 'profile') {
      set({ error: next.error })
    } else {
      end(next.step, next.error)
    }
    return false
  }

  function end(step, error) {
    set({ step, error: error ? { ...error, next: 'restart' } : null, notice: null, codeUsable: false, canEnterReceivedCode: false })
    return false
  }

  /** 진행 중 요청을 취소한다. 화면을 떠날 때 부른다. */
  function dispose() {
    disposed = true
    controller?.abort()
    controller = null
  }

  return { requestCode, changeEmail, useReceivedCode, verifyCode, submitProfile, dispose, getState: () => state }
}
