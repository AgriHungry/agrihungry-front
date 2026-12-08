import { isAbortError, isApiError } from '../../api/ApiError.js'
import { RESEND_INTERVAL_SECONDS, validateResetCode, normalizeCode, waitText } from '../../auth/passwordReset.js'
import { AGREE_REQUIRED_TEXT, describeWithdrawalResult } from './withdrawal.js'

/**
 * 소셜 전용 계정의 탈퇴 (SCRUM-28 FE, BE docs/deployment/SCRUM-27-social-withdrawal.md): M-15 → 제공자 → /auth/oauth/reauth → M-18·M-17 → M-6.
 * Vue·DOM에 의존하지 않는다. VITE_SOCIAL_WITHDRAWAL=true일 때만 화면이 이 모듈의 흐름을 쓴다.
 *
 * - reauthToken은 createReauthReturnFlow의 클로저에만 두고 상태에 내보내지 않는다. 이메일 코드는 호출할 때만 받는다.
 *   URL·저장소·쿠키·로그·안내 문구·Pinia에 넣지 않는다.
 * - M-15·M-17·M-18·M-6은 자동으로 다시 보내지 않는다. M-6은 사용자가 마지막 확인을 눌러야만 보낸다.
 * - 서버 detail·title 원문은 쓰지 않고 오류 code로 가른다(REAUTH_UNAVAILABLE의 상태 코드는 문서마다 다르다).
 */

export const REAUTH_CALLBACK_ROUTE = 'withdrawal-reauth-callback'
export const REAUTH_CALLBACK_PATH = '/auth/oauth/reauth'

const PROVIDERS = Object.freeze([
  Object.freeze({ id: 'google', label: 'Google' }),
  Object.freeze({ id: 'naver', label: '네이버' }),
])

/**
 * 이 화면에서 소셜 재인증으로 탈퇴할 수 있는 제공자. 스위치가 켜져 있고 비밀번호가 없는(hasPassword:false) 계정의
 * M-1 socialProviders 중 google·naver만(BE는 대문자 이름을 준다). 비어 있으면 소셜 단계를 보이지 않는다.
 */
export function socialWithdrawalProviders(profile, enabled) {
  if (enabled !== true || profile?.hasPassword !== false || !Array.isArray(profile.socialProviders)) return []
  const linked = new Set(profile.socialProviders.map((value) => String(value).toLowerCase()))
  return PROVIDERS.filter((provider) => linked.has(provider.id))
}

export const REAUTH_STATUSES = Object.freeze(['SUCCESS', 'NEED_EMAIL_CODE', 'FAILED'])

/** M-16이 붙이는 status. 정확히 하나의 알려진 값이 아니면(없음·모름·중복) FAILED */
export function parseReauthStatus(raw) {
  return typeof raw === 'string' && REAUTH_STATUSES.includes(raw) ? raw : 'FAILED'
}

// URL 해석기가 조용히 지우거나 '/'로 바꾸는 문자(공백·제어 문자·백슬래시)는 해석 전에 거부한다
const UNSAFE_URL_CHARS = /[\s\u0000-\u001f\u007f-\u009f\\]/
const isLoopback = (host) => host === 'localhost' || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host)

/**
 * M-15의 authorizationUrl로 최상위 이동해도 되는지. 계정 정보 없는 절대 https 주소만 허용한다.
 * devOrigin(개발 서버에서만 지금 화면의 origin)이 있으면 같은 origin(개발 mock)과 loopback http(로컬 BE·가짜 제공자)도 허용한다.
 * @returns {string | null} 이동할 주소
 */
export function safeAuthorizationUrl(value, { devOrigin = null } = {}) {
  if (typeof value !== 'string' || UNSAFE_URL_CHARS.test(value) || !/^https?:\/\/[^/?#]/i.test(value)) return null
  let url
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.username || url.password) return null
  if (url.protocol === 'https:') return url.href
  if (devOrigin && (url.origin === devOrigin || isLoopback(url.hostname))) return url.href
  return null
}

/** 요청 함수. client는 앱 기본 API 클라이언트(Bearer·만료 시 재발급 1회). 시작·확인 쿠키 때문에 모두 credentials 'include'다. */
export function createSocialWithdrawalApi(client) {
  const init = (signal) => ({ credentials: 'include', signal })
  return {
    /** M-15 (본문 없음) */
    start: (provider, signal) => client.post(`/auth/oauth2/${encodeURIComponent(provider)}/reauth`, undefined, init(signal)),
    /** M-18: 본문은 {}뿐이다. 수신 주소는 서버가 고른다. */
    requestEmailCode: (signal) => client.post('/members/me/withdrawal-verifications/email-codes', {}, init(signal)),
    /** M-17: code가 없으면 {}, 있으면 { code } */
    verify: (code, signal) => client.post('/members/me/withdrawal-verifications', code === null ? {} : { code }, init(signal)),
  }
}

const NOT_WITHDRAWN = '탈퇴는 처리되지 않았습니다.'

export const SOCIAL_TEXT = Object.freeze({
  stepTitle: '연결된 소셜 계정으로 본인 확인',
  stepHint: '버튼을 누르면 소셜 계정의 확인 화면으로 이동합니다. 돌아온 뒤 한 번 더 확인해야 탈퇴됩니다.',
  verifyButton: (label) => `${label}로 본인 확인`,
  moving: '이동 중…',
  pageTitle: '탈퇴 본인 확인',
  waiting: '로그인 상태를 확인하는 중입니다…',
  verifying: '본인 확인 결과를 확인하는 중입니다…',
  emailTitle: '이메일로 한 번 더 확인해 주세요',
  emailLead: '가입 때 확인한 이메일로 코드를 보냅니다. 받을 주소는 입력하지 않습니다.',
  requestCode: '코드 받기',
  resendCode: '코드 다시 받기',
  sending: '보내는 중…',
  codeTitle: '인증 코드를 입력해 주세요',
  codeSent: '인증 코드를 보냈습니다. 메일함을 확인해 주세요.',
  codeResent: '새 인증 코드를 보냈습니다. 이전 코드는 이제 쓸 수 없습니다.',
  codeUnsure: '코드가 이미 보내졌을 수 있습니다. 메일함에 코드가 있으면 입력해 주세요. 없으면 잠시 뒤 다시 받아 주세요.',
  codeLabel: '인증 코드 (숫자 6자리)',
  codeHint: `다시 받으면 이전 코드는 쓸 수 없습니다. ${RESEND_INTERVAL_SECONDS}초가 지나야 다시 받을 수 있습니다.`,
  submitCode: '코드 확인',
  checking: '확인 중…',
  confirmLead: '본인 확인이 끝났습니다. 아직 탈퇴하지 않았습니다.',
  restart: '처음부터 다시',
  failedTitle: '본인 확인을 완료하지 못했습니다',
  failed:
    '탈퇴하지 않았습니다. 확인을 취소했거나, 이 계정에 연결되지 않은 다른 소셜 계정을 골랐거나, 확인 시간이 지났거나, 그 사이 로그인 상태가 바뀌었을 수 있습니다.',
  signedOutTitle: '다시 로그인해 주세요',
  signedOut: '로그인 상태가 아닙니다. 다시 로그인한 뒤 회원 탈퇴를 처음부터 해 주세요.',
  loginLink: '로그인으로 이동',
  stoppedTitle: '탈퇴를 진행하지 못했습니다',
  uncertainTitle: '탈퇴 결과를 확인하지 못했습니다',
})

export const SOCIAL_MESSAGES = Object.freeze({
  startUnavailable: `지금은 소셜 계정 본인 확인을 사용할 수 없습니다. ${NOT_WITHDRAWN}`,
  emailUnavailable: `확인할 수 있는 이메일이 없거나 지금은 메일을 보낼 수 없어, 이 화면에서 탈퇴를 끝낼 수 없습니다. ${NOT_WITHDRAWN}`,
  unsupportedProvider: `이 소셜 계정으로는 본인 확인을 할 수 없습니다. ${NOT_WITHDRAWN}`,
  unsafeUrl: `본인 확인 화면의 주소가 안전하지 않아 이동하지 않았습니다. ${NOT_WITHDRAWN}`,
  reauthStale: `본인 확인이 만료됐거나 다른 로그인에서 시작된 것입니다. ${NOT_WITHDRAWN} 처음부터 다시 해 주세요.`,
  proofExpired: '본인 확인 뒤 시간이 지나 탈퇴 요청을 보내지 않았습니다. 처음부터 다시 해 주세요.',
  codeInvalid: '코드가 맞지 않습니다. 메일의 숫자 6자리를 다시 확인해 주세요.',
  codeExpired: '코드 사용 시간이 지났습니다. 코드를 다시 받아 주세요.',
  codeFormat: '인증 코드는 숫자 6자리입니다.',
  busy: `서버가 잠시 바쁩니다. ${NOT_WITHDRAWN} 잠시 뒤에 다시 해 주세요.`,
  network: `서버에 연결할 수 없습니다. 인터넷 연결을 확인해 주세요. ${NOT_WITHDRAWN}`,
  generic: `처리하지 못했습니다. ${NOT_WITHDRAWN} 잠시 뒤에 다시 해 주세요.`,
  withdrawUnavailable:
    '서버가 일시적으로 탈퇴를 처리하지 못했습니다. 잠시 후 처음부터 다시 해 주세요. 이미 탈퇴가 처리됐다면 로그인이 풀립니다.',
  startLimited: (wait) => `본인 확인을 너무 자주 시도했습니다. ${wait}에 다시 시도해 주세요. ${NOT_WITHDRAWN}`,
  sendLimited: (wait) => `방금 코드를 보냈거나 요청이 많습니다. ${wait}에 다시 받을 수 있습니다.`,
  codeLimited: (wait) => `코드를 여러 번 틀렸거나 확인 요청이 많아 이 코드는 쓸 수 없습니다. ${wait}에 코드를 다시 받아 주세요.`,
  verifyLimited: (wait) => `확인 요청이 너무 많습니다. ${wait}에 처음부터 다시 해 주세요. ${NOT_WITHDRAWN}`,
  withdrawLimited: (wait) => `시도가 너무 많습니다. ${wait}에 처음부터 다시 해 주세요. ${NOT_WITHDRAWN}`,
})

const isUnauthorized = (error) => isApiError(error) && error.status === 401

/** M-15·M-17·M-18에 공통인 실패 문구. 단계별 code를 먼저 본 뒤에 쓴다. */
function commonMessage(error) {
  if (!isApiError(error)) return SOCIAL_MESSAGES.generic
  if (error.kind === 'network') return SOCIAL_MESSAGES.network
  if (error.code === 'AUTH_STATE_UNAVAILABLE') return SOCIAL_MESSAGES.busy
  return SOCIAL_MESSAGES.generic
}

/** M-15 실패 → 안내 문구. 401은 null(세션 안내가 알린다) */
export function describeStartError(error) {
  if (isUnauthorized(error)) return null
  const code = isApiError(error) ? error.code : null
  if (code === 'REAUTH_UNAVAILABLE') return SOCIAL_MESSAGES.startUnavailable
  if (code === 'UNSUPPORTED_PROVIDER') return SOCIAL_MESSAGES.unsupportedProvider
  if (isApiError(error) && error.status === 429) return SOCIAL_MESSAGES.startLimited(waitText(error.retryAfterSeconds))
  return commonMessage(error)
}

/**
 * 탈퇴 화면의 시작 단계: 동의 → 제공자 버튼 → M-15 → 주소 검사 → 최상위 이동.
 * state: { agreed, busy(진행 중인 제공자 id 또는 null), agreeError, message }. 이동한 뒤에는 busy를 풀지 않는다(reset으로만 푼다).
 */
export function createSocialWithdrawalStart({ api, navigate, devOrigin = null, state = {} }) {
  let epoch = 0
  let controller = null
  function reset() {
    epoch += 1
    controller?.abort()
    controller = null
    Object.assign(state, { agreed: false, busy: null, agreeError: '', message: '' })
  }
  reset()
  return {
    state,
    reset,
    setAgreed(value) {
      state.agreed = value === true
      state.agreeError = ''
    },
    /** bfcache에서 돌아온 경우: 동의는 두고 다시 누를 수 있게 한다 */
    restore() {
      epoch += 1
      state.busy = null
      state.message = ''
    },
    /** @returns {Promise<'ignored' | 'invalid' | 'moved' | 'error' | 'session'>} */
    async start(provider) {
      if (state.busy) return 'ignored'
      state.message = ''
      if (state.agreed !== true) {
        state.agreeError = AGREE_REQUIRED_TEXT
        return 'invalid'
      }
      const mine = ++epoch
      state.busy = provider
      controller = new AbortController()
      let url
      try {
        const response = await api.start(provider, controller.signal)
        if (mine !== epoch) return 'ignored'
        url = safeAuthorizationUrl(response?.authorizationUrl, { devOrigin })
      } catch (error) {
        if (mine !== epoch || isAbortError(error)) return 'ignored'
        state.busy = null
        const message = describeStartError(error)
        if (message === null) return 'session'
        state.message = message
        return 'error'
      }
      if (url) {
        try {
          navigate(url)
          return 'moved'
        } catch {
          // 이동하지 못하면 아래의 실패 안내
        }
      }
      state.busy = null
      state.message = url ? SOCIAL_MESSAGES.generic : SOCIAL_MESSAGES.unsafeUrl
      return 'error'
    },
  }
}

const positive = (value) => Number.isFinite(value) && value > 0

/**
 * 복귀 화면의 흐름. status는 parseReauthStatus를 거친 값이다.
 * step: 'waiting'(세션 복구 대기) → SUCCESS: 'verifying' → 'confirm'
 *                                 → NEED_EMAIL_CODE: 'email' → 'code' → 'confirm'
 *       FAILED는 처음부터 'failed'. 그 밖의 끝: 'stopped'(처음부터 다시) | 'signed-out' | 'done'
 * state: { step, busy, error: { message, input } | null, notice, codeExpiresAt(null=모름), codeUsable, resendAt, issue,
 *          proofExpiresAt, message, uncertain }
 * @param {{ status: string, api: object, withdraw: (input: { reauthToken: string }) => Promise<object>,
 *   isSignedIn: () => boolean, now?: () => number, onChange?: (state: object) => void }} options
 */
export function createReauthReturnFlow({ status, api, withdraw, isSignedIn, now = () => Date.now(), onChange = () => {} }) {
  let token = null
  let controller = null
  let seq = 0
  let disposed = false
  let state = {
    step: status === 'SUCCESS' || status === 'NEED_EMAIL_CODE' ? 'waiting' : 'failed',
    busy: false,
    error: null,
    notice: null,
    codeExpiresAt: null,
    codeUsable: false,
    resendAt: 0,
    issue: 0,
    proofExpiresAt: 0,
    message: '',
    uncertain: false,
  }
  function set(patch) {
    state = { ...state, ...patch }
    onChange(state)
  }
  function begin() {
    controller = new AbortController()
    seq += 1
    set({ busy: true, error: null })
    return { current: seq, signal: controller.signal }
  }
  const stale = (current) => disposed || current !== seq
  function drop() {
    controller?.abort()
    controller = null
    seq += 1
    token = null
  }
  /** 더 진행할 수 없다: 증명을 버리고 "처음부터 다시"만 남긴다 */
  function stop(message, { uncertain = false } = {}) {
    token = null
    set({ step: 'stopped', busy: false, error: null, notice: null, message, uncertain, codeUsable: false })
  }
  function signedOut() {
    // M-6을 보낸 뒤의 세션 종료는 그 결과로 처리한다(성공도 세션을 끝낸다).
    if (disposed || state.step === 'done' || state.step === 'failed' || state.step === 'signed-out') return
    if (state.step === 'confirm' && state.busy) return
    drop()
    set({ step: 'signed-out', busy: false, error: null, notice: null, codeUsable: false })
  }
  /** 요청을 보내기 직전의 확인: 로그인 상태가 아니면 어떤 M-* 요청도 보내지 않는다 */
  function canSend() {
    if (disposed || state.busy) return false
    if (isSignedIn()) return true
    signedOut()
    return false
  }

  /** M-17. code === null이면 OAuth 확인({}) */
  async function verify(code) {
    const { current, signal } = begin()
    const sentAt = now() // 증명 수명은 보낸 시각부터 센다(서버보다 늦게 만료로 보지 않게)
    try {
      const response = await api.verify(code, signal)
      if (stale(current)) return false
      if (typeof response?.reauthToken !== 'string' || !response.reauthToken || !positive(response.expiresIn)) {
        stop(SOCIAL_MESSAGES.generic)
        return false
      }
      token = response.reauthToken
      set({ step: 'confirm', busy: false, error: null, notice: null, codeUsable: false, proofExpiresAt: sentAt + response.expiresIn * 1000 })
      return true
    } catch (error) {
      if (stale(current) || isAbortError(error)) return false
      verifyFailed(error, code)
      return false
    }
  }

  function verifyFailed(error, code) {
    if (isUnauthorized(error)) return signedOut()
    const kind = isApiError(error) ? error.code : null
    if (kind === 'REAUTH_REQUIRED' || kind === 'REAUTH_TOKEN_INVALID') return stop(SOCIAL_MESSAGES.reauthStale)
    const limited = isApiError(error) && error.status === 429
    // OAuth 확인({})의 실패는 다시 보내지 않고 처음부터 하게 한다.
    if (code === null) {
      return stop(limited ? SOCIAL_MESSAGES.verifyLimited(waitText(error.retryAfterSeconds)) : commonMessage(error))
    }
    if (limited) {
      const seconds = positive(error.retryAfterSeconds) ? error.retryAfterSeconds : RESEND_INTERVAL_SECONDS
      return set({
        busy: false,
        codeUsable: false,
        resendAt: Math.max(state.resendAt, now() + seconds * 1000),
        error: { message: SOCIAL_MESSAGES.codeLimited(waitText(seconds)), input: true },
      })
    }
    if (kind === 'EMAIL_CODE_EXPIRED') {
      return set({ busy: false, codeUsable: false, error: { message: SOCIAL_MESSAGES.codeExpired, input: true } })
    }
    if (kind === 'EMAIL_CODE_INVALID') return set({ busy: false, error: { message: SOCIAL_MESSAGES.codeInvalid, input: true } })
    if (kind === 'INVALID_INPUT') return set({ busy: false, error: { message: SOCIAL_MESSAGES.codeFormat, input: true } })
    return set({ busy: false, error: { message: commonMessage(error), input: false } })
  }

  return {
    getState: () => state,
    /** 세션이 복구된 뒤 한 번. SUCCESS는 여기서 M-17 {}를 보낸다. */
    start() {
      if (disposed || state.step !== 'waiting' || !canSend()) return Promise.resolve(false)
      if (status === 'NEED_EMAIL_CODE') {
        set({ step: 'email' })
        return Promise.resolve(true)
      }
      set({ step: 'verifying' })
      return verify(null)
    },
    /** M-18: "코드 받기"·"코드 다시 받기" */
    async requestCode() {
      if ((state.step !== 'email' && state.step !== 'code') || now() < state.resendAt || !canSend()) return false
      const resend = state.step === 'code'
      const { current, signal } = begin()
      try {
        const response = await api.requestEmailCode(signal)
        if (stale(current)) return false
        const at = now()
        set({
          step: 'code',
          busy: false,
          codeUsable: true,
          codeExpiresAt: positive(response?.expiresIn) ? at + response.expiresIn * 1000 : null,
          resendAt: at + RESEND_INTERVAL_SECONDS * 1000,
          issue: state.issue + 1,
          notice: resend ? 'resent' : 'sent',
        })
        return true
      } catch (error) {
        if (stale(current) || isAbortError(error)) return false
        if (isUnauthorized(error)) {
          signedOut()
          return false
        }
        const kind = isApiError(error) ? error.code : null
        if (kind === 'REAUTH_UNAVAILABLE') stop(SOCIAL_MESSAGES.emailUnavailable)
        else if (kind === 'REAUTH_REQUIRED' || kind === 'REAUTH_TOKEN_INVALID') stop(SOCIAL_MESSAGES.reauthStale)
        else if (isApiError(error) && error.status === 429) {
          const seconds = positive(error.retryAfterSeconds) ? error.retryAfterSeconds : RESEND_INTERVAL_SECONDS
          set({
            busy: false,
            resendAt: now() + seconds * 1000,
            error: { message: SOCIAL_MESSAGES.sendLimited(waitText(seconds)), input: false },
          })
        } else if (!isApiError(error) || error.kind === 'network' || error.kind === 'parse' || error.status >= 500) {
          // 서버가 코드를 만들었는지 모른다: 받은 코드를 입력할 수 있게 하고, 다시 받기는 사용자가 누른다.
          set({
            step: 'code',
            busy: false,
            codeUsable: true,
            codeExpiresAt: null,
            notice: 'unsure',
            error: { message: commonMessage(error), input: false },
          })
        } else set({ busy: false, error: { message: SOCIAL_MESSAGES.generic, input: false } })
        return false
      }
    },
    /** M-17 { code } */
    submitCode(value) {
      if (state.step !== 'code' || !state.codeUsable || !canSend()) return Promise.resolve(false)
      if (state.codeExpiresAt !== null && now() >= state.codeExpiresAt) {
        set({ codeUsable: false, error: { message: SOCIAL_MESSAGES.codeExpired, input: true } })
        return Promise.resolve(false)
      }
      const invalid = validateResetCode(value)
      if (invalid) {
        set({ error: { message: invalid, input: true } })
        return Promise.resolve(false)
      }
      return verify(normalizeCode(value))
    },
    /** 마지막 확인의 "네, 탈퇴합니다": M-6을 한 번 보낸다. 증명 시간이 지났으면 보내지 않는다. */
    async confirm() {
      if (state.step !== 'confirm' || !token || !canSend()) return false
      if (now() >= state.proofExpiresAt) {
        stop(SOCIAL_MESSAGES.proofExpired)
        return false
      }
      const reauthToken = token
      token = null // 한 번만 쓴다
      const { current } = begin()
      let result
      try {
        result = await withdraw({ reauthToken })
      } catch {
        result = { ok: false, outcome: 'uncertain' }
      }
      if (stale(current)) return false
      return applyWithdrawal(result)
    },
    /** 화면의 시계가 부른다: 확인 단계에서 증명 시간이 지나면 처음부터 */
    checkExpiry() {
      if (!disposed && state.step === 'confirm' && !state.busy && now() >= state.proofExpiresAt) stop(SOCIAL_MESSAGES.proofExpired)
    },
    signedOut,
    dispose() {
      drop()
      disposed = true
    },
  }

  function applyWithdrawal(result) {
    const view = describeWithdrawalResult(result)
    if (view.kind === 'done') {
      set({ step: 'done', busy: false })
      return true
    }
    if (view.kind === 'session') {
      set({ step: 'signed-out', busy: false })
      return false
    }
    if (result.outcome === 'uncertain') stop(view.message, { uncertain: true })
    else if (result.outcome === 'unavailable') stop(SOCIAL_MESSAGES.withdrawUnavailable)
    else if (result.outcome === 'rejected') {
      const error = result.error
      const kind = isApiError(error) ? error.code : null
      if (kind === 'REAUTH_TOKEN_INVALID' || kind === 'REAUTH_REQUIRED') stop(SOCIAL_MESSAGES.reauthStale)
      else if (isApiError(error) && error.status === 429) stop(SOCIAL_MESSAGES.withdrawLimited(waitText(error.retryAfterSeconds)))
      else stop(SOCIAL_MESSAGES.generic)
    } else stop(view.message) // 보내지 않은 이유(잠금·저장소·로그인 바뀜)
    return false
  }
}
