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
  // 코드 수명은 최대 5분이고 증명의 남은 수명으로 더 짧아질 수 있다. 남은 시간을 모르면 "최대"만 말한다.
  received: '이미 받은 코드가 있으면 입력해 주세요. 코드는 보낸 때부터 최대 5분 동안 쓸 수 있고, 남은 시간은 알 수 없습니다.',
  resendUnsure: '새 코드가 이미 보내졌을 수 있습니다. 메일함에 새 코드가 있으면 그 코드를 입력해 주세요. 없으면 잠시 뒤 다시 보내 주세요.',
  verifyUnsure:
    '확인 결과를 받지 못했습니다. 이메일 확인이 이미 끝났을 수 있습니다. 닉네임·약관 입력으로 넘어가 보거나, 같은 코드로 다시 확인해 주세요. 다시 확인하면 이미 확인된 코드라 맞지 않다고 나올 수 있습니다.',
  verifyContinue: '이메일 확인 결과를 받지 못해 확인이 끝났다고 보고 이어 갑니다. 가입할 때 이메일 확인이 필요하다고 나오면 이메일 확인으로 돌아옵니다.',
  restart: '가입 시간이 지났거나 이미 처리됐습니다. 소셜 로그인을 다시 시작해 주세요.',
  conflict: '같은 이메일로 가입한 계정이 있어 이 소셜 계정으로는 가입할 수 없습니다. 그 이메일의 기존 계정으로 로그인해 주세요.',
  uncertain: '가입 결과를 확인하지 못했습니다. 계정이 만들어졌을 수 있으니 소셜 로그인을 다시 시작해 확인해 주세요.',
  failed: '가입하지 못했습니다. 소셜 로그인을 처음부터 다시 시작해 주세요.',
  emailUnavailable: '지금은 이메일 확인을 할 수 없습니다. 잠시 뒤 다시 시도해 주세요.',
  // 503 SIGNUP_EMAIL_UNAVAILABLE: BE에서 가입 이메일 확인 기능이 꺼져 있다. 기다려도 풀리지 않는다.
  signupUnavailable: '지금은 이 소셜 계정으로 가입할 수 없습니다. 이메일로 회원가입하거나 나중에 다시 시도해 주세요.',
  network: '서버에 연결할 수 없습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.',
  generic: '처리하지 못했습니다. 잠시 뒤에 다시 해 주세요.',
  invalidEmail: '이메일 형식을 확인해 주세요.',
  invalidCodeFormat: '인증 코드는 숫자 6자리입니다.',
  // 남은 시도 횟수는 BE가 알려 주지 않는다. 횟수를 지어내지 않는다.
  codeInvalid: '코드가 맞지 않습니다. 메일의 숫자 6자리를 다시 확인해 주세요. 계속 맞지 않으면 인증 코드를 다시 받아 주세요.',
  codeExpired: '코드 사용 시간이 지났습니다. "인증 코드 다시 보내기"를 눌러 새 코드를 받아 주세요.',
  // 앞서 A-14의 결과를 받지 못한 적이 있으면 EMAIL_CODE_INVALID는 "이미 확인이 끝났다"는 뜻일 수 있다.
  codeInvalidMaybeVerified:
    '코드가 맞지 않습니다. 앞서 확인 결과를 받지 못했으므로 이메일 확인이 이미 끝났을 수 있습니다. 닉네임·약관 입력으로 넘어가 보거나, 메일의 숫자 6자리를 다시 확인해 주세요.',
  // 같은 경우의 SIGNUP_TOKEN_INVALID: 확인으로 증명이 이미 소비됐을 수도, 만료됐을 수도 있다. 가입 단계의 응답이 가린다.
  tokenMaybeVerified:
    '이메일 확인이 이미 끝났을 수 있습니다. 닉네임·약관 입력으로 넘어가 보세요. 가입 시간이 지났다면 가입할 때 알려 드립니다.',
})

/** 가입을 이어 갈 수 없는 끝 단계 */
export const TERMINAL_STEPS = Object.freeze(['restart', 'conflict', 'uncertain', 'failed', 'unavailable'])

const retrySeconds = (error) => (error.retryAfterSeconds > 0 ? error.retryAfterSeconds : RESEND_INTERVAL_SECONDS)
const isSignupEmailOff = (error) => error.status === 503 && error.code === 'SIGNUP_EMAIL_UNAVAILABLE'
const isEmailUnavailable = (error) => error.status === 503 && ['OAUTH_UNAVAILABLE', 'AUTH_STATE_UNAVAILABLE'].includes(error.code)
const emailKey = (email) => String(email).trim().toLowerCase()

/**
 * A-13·A-14가 서버에서 어떻게 끝났는지 알 수 없는 실패: 응답을 받지 못했거나 읽지 못함, 5xx.
 * 서버가 아무것도 바꾸지 않았다고 확실한 503(SIGNUP_EMAIL_UNAVAILABLE·OAUTH_UNAVAILABLE)은 제외한다.
 * AUTH_STATE_UNAVAILABLE은 저장소 오류라 저장·확인 전후를 가를 수 없어 결과 불명이다.
 */
export function isOutcomeUnknown(error) {
  if (!isApiError(error)) return true
  if (error.kind === 'network' || error.kind === 'parse') return true
  return error.status >= 500 && !isSignupEmailOff(error) && error.code !== 'OAUTH_UNAVAILABLE'
}

/**
 * 이메일 확인 단계(A-13·A-14)의 실패 → 화면 문구와 다음 행동. 서버 detail·title 원문은 쓰지 않는다.
 * @param {'request'|'verify'} step
 * @param {{ verifyUnsure?: boolean }} [context] verifyUnsure: 이 가입 시도에서 A-14의 결과를 알 수 없었던 적이 있고 아직 풀리지 않았다.
 * @returns {{ kind: string, message: string, next: 'retry'|'resend'|'restart'|'continue'|'end' }}
 */
export function describeEmailStepError(step, error, { verifyUnsure = false } = {}) {
  // A-14의 결과 불명: 서버에서 이미 확인됐을 수 있다. 같은 코드를 다시 보내면 EMAIL_CODE_INVALID가 되므로 닉네임·약관 단계로 넘어갈 길을 준다.
  if (step === 'verify' && isOutcomeUnknown(error)) return { kind: 'verify-unsure', message: SOCIAL_MESSAGES.verifyUnsure, next: 'continue' }
  if (!isApiError(error)) return { kind: 'generic', message: SOCIAL_MESSAGES.generic, next: 'retry' }
  if (error.kind === 'network' || error.kind === 'parse') return { kind: 'network', message: SOCIAL_MESSAGES.network, next: 'retry' }
  // 확인 결과를 모르는 동안의 SIGNUP_TOKEN_INVALID는 "이미 확인되어 소비됐다"일 수 있어 끝내지 않고 넘어가 볼 길을 준다(정말 끝났으면 A-9가 알려 준다).
  if (error.code === 'SIGNUP_TOKEN_INVALID' && verifyUnsure) return { kind: 'token-maybe-verified', message: SOCIAL_MESSAGES.tokenMaybeVerified, next: 'continue' }
  if (error.code === 'SIGNUP_TOKEN_INVALID') return { kind: 'token-invalid', message: SOCIAL_MESSAGES.restart, next: 'restart' }
  if (error.status === 429) {
    const when = waitText(retrySeconds(error))
    return step === 'verify'
      ? { kind: 'locked', message: `확인 시도가 많아 이 코드는 더 쓸 수 없습니다. ${when}에 새 인증 코드를 받을 수 있습니다.`, next: 'resend' }
      : { kind: 'rate-limited', message: `요청이 많습니다. ${when}에 다시 보낼 수 있습니다.`, next: 'retry' }
  }
  if (isSignupEmailOff(error)) return { kind: 'signup-unavailable', message: SOCIAL_MESSAGES.signupUnavailable, next: 'end' }
  if (isEmailUnavailable(error)) return { kind: 'unavailable', message: SOCIAL_MESSAGES.emailUnavailable, next: 'retry' }
  if (step === 'verify') {
    if (error.code === 'EMAIL_CODE_INVALID') {
      return verifyUnsure
        ? { kind: 'code-invalid', message: SOCIAL_MESSAGES.codeInvalidMaybeVerified, next: 'continue' }
        : { kind: 'code-invalid', message: SOCIAL_MESSAGES.codeInvalid, next: 'retry' }
    }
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
 * 요청 함수. client는 createHttpClient 결과(공개 API라 인증 interceptor 없이 쓴다). 가입 증명 쿠키를 보내기 위해 credentials는 include다.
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
 * 소셜 가입 흐름. 단계: 'email' → 'code' → 'profile' → 'done'. 끝 단계: 'restart'·'conflict'·'uncertain'·'failed'·'unavailable'.
 *  - 시작 단계는 'email'(NEED_EMAIL_VERIFICATION) 또는 'profile'(NEED_PROFILE·직접 접근). 단계 정보가 없을 때의 기본은 'profile'이며,
 *    A-9가 EMAIL_VERIFICATION_REQUIRED를 주면 'email'로 옮긴다(증명은 소비되지 않는다).
 *  - 요청은 한 번에 하나만 보낸다(busy 중 호출은 무시). dispose()는 진행 중 요청을 취소한다.
 *  - A-9가 503·500·연결 실패·시간 초과로 끝나면 'uncertain'이 되어 더는 보내지 않는다.
 *  - A-13의 429는 BE에서 두 가지다: 같은 가입 시도의 재전송 간격(주소와 무관, 60초)과 수신 주소별·IP별 한도(Retry-After 최대 3600초).
 *    FE는 이를 가르지 못하므로 429의 대기는 그 요청에 쓴 이메일에 묶어 보관하고(limits), 요청 없이 모든 이메일을 막는 것은 FE가 스스로 아는
 *    60초 간격(직전에 성공한 A-13 기준, globalUntil)뿐이다. 다른 이메일로 바꾸면 요청을 보내고 서버의 답을 따른다.
 *  - 발송 기록은 둘로 나눈다. confirmed: A-13이 202로 발송을 확인한 마지막 이메일. maybes: 결과 불명(연결 실패·5xx)이라 발송됐을 수 있는 이메일들.
 *    결과 불명은 confirmed를 지우지 않는다. 가입 증명에는 코드가 하나뿐이라 새로 받으면 이전 것은 쓸 수 없고(202가 confirmed를 바꾸고 maybes를 비운다),
 *    어느 이메일로 간 코드인지 확실하지 않을 수 있으므로 화면은 sentEmail(확인된 발송)과 maybeEmails(보냈을 수 있음)를 구분해 보인다.
 *    "이미 받은 코드 입력"은 receivedEmail(확인된 발송이 아직 유효하면 그것, 아니면 마지막 결과 불명)을 가리키며, 입력칸 값과 무관하다.
 *  - A-14 결과 불명(verifyUnsure): "이 가입 시도에서 A-14 결과를 알 수 없었던 적이 있다"는 사실. 요청마다 지우지 않고 A-14가 204로 끝났을 때,
 *    그 뒤 A-13이 202로 새 코드를 발급했을 때(증명이 아직 확인되지 않았다는 뜻), A-9가 EMAIL_VERIFICATION_REQUIRED를 줄 때만 지운다.
 *    살아 있는 동안 코드·이메일 단계 어디서든 canContinue이고 continueToProfile()로 사용자가 넘어간다(자동 아님, A-9 자동 전송 없음).
 *    이때의 A-14 EMAIL_CODE_INVALID와 A-13·A-14 SIGNUP_TOKEN_INVALID는 "이미 확인됐을 수 있다"는 뜻이라 끝 단계로 보내지 않고 넘어가기를 남긴다.
 *    넘어간 뒤 A-9가 SIGNUP_TOKEN_INVALID이면 기존대로 restart, EMAIL_VERIFICATION_REQUIRED이면 이메일 단계로 돌아온다.
 *  - A-13(다시 보내기) 결과 불명: 서버가 새 코드를 발급했을 수 있다. 이전 발급의 남은 시간으로 입력을 잠그지 않는다(codeKnown=false, 입력 가능).
 *
 * state: { step, busy, email, sentEmail, maybeEmails, receivedEmail, codeExpiresAt, codeKnown, resendAt, codeUsable, canEnterReceivedCode, canContinue, issue, error, notice }
 *  - codeExpiresAt·resendAt: 밀리초 시각. issue: 코드를 새로 받을 때마다 1씩 늘어난다(화면이 코드 입력칸을 비운다).
 *  - codeKnown: false면 이 코드의 남은 시간을 모른다(codeExpiresAt은 null).
 *  - notice: 'code-requested' | 'verification-required' | 'verified' | 'received' | 'resend-unsure' | 'verify-continue' | null
 */
export function createSocialSignupFlow({ api, start = 'profile', now = () => Date.now(), timeoutMs = REQUEST_TIMEOUT_MS, onChange = () => {} }) {
  let controller = null
  let seq = 0
  let disposed = false
  // 직전에 성공한 A-13부터 60초: 어느 이메일이든 이 안의 요청은 서버도 429로 막는다(FE가 아는 유일한 전역 대기)
  let globalUntil = 0
  // 이메일별 429 대기: 소문자 이메일 → 다시 보낼 수 있는 시각
  const limits = new Map()
  // 발송이 확인된 마지막 이메일(A-13 202). expiresAt이 null이면 남은 시간을 모른다.
  let confirmed = null
  // 결과 불명이라 발송됐을 수 있는 이메일들(소문자 키로 중복 없음, 최근 것이 뒤)
  let maybes = []
  // 이 가입 시도에서 A-14의 결과를 알 수 없었던 적이 있고 아직 풀리지 않았다
  let verifyUnsure = false
  let state = {
    step: start === 'email' ? 'email' : 'profile',
    busy: false,
    email: '',
    sentEmail: null,
    maybeEmails: [],
    receivedEmail: null,
    codeExpiresAt: 0,
    codeKnown: true,
    resendAt: 0,
    codeUsable: false,
    canEnterReceivedCode: false,
    canContinue: false,
    issue: 0,
    error: null,
    notice: null,
  }

  const set = (patch) => {
    const next = { ...state, ...patch }
    // 넘어가기 길은 사실이 살아 있는 동안 코드·이메일 단계에서 보인다. 요청 중에도 사라지지 않는다(화면이 단추만 잠근다).
    next.canContinue = verifyUnsure && (next.step === 'code' || next.step === 'email')
    state = next
    onChange(state)
  }
  const stale = (current) => disposed || current !== seq
  // 확인된 발송은 남은 시간을 알면 아직 지나지 않았을 때만 받은 코드 입력 대상이다.
  const confirmedLive = () => (confirmed && (confirmed.expiresAt == null || now() < confirmed.expiresAt) ? confirmed : null)
  // "이미 받은 코드 입력"이 가리키는 이메일: 확인된 발송이 우선, 없으면 마지막으로 보냈을 수 있는 이메일
  const receivedTarget = () => confirmedLive() ?? maybes.at(-1) ?? null
  // 이 이메일(입력칸 값)이 코드를 보낸 적이 있는(보냈을 수 있는) 이메일인가: 그렇다면 받은 코드 입력을 권한다
  const receivedOffer = (email) => {
    const key = emailKey(email)
    return Boolean((confirmedLive() && confirmedLive().key === key) || maybes.some((m) => m.key === key))
  }
  const offerPatch = (show) => {
    const target = show ? receivedTarget() : null
    return { canEnterReceivedCode: Boolean(target), receivedEmail: target?.email ?? null }
  }
  const noteMaybe = (email, key) => {
    maybes = [...maybes.filter((m) => m.key !== key), { email, key }]
  }
  // 화면이 확인된 발송과 보냈을 수 있음을 구분해 보이도록 하는 값
  const sentPatch = () => ({ sentEmail: confirmed?.email ?? null, maybeEmails: maybes.filter((m) => m.key !== confirmed?.key).map((m) => m.email) })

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
    set({ busy: true, error: null, ...offerPatch(false) })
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
    const key = emailKey(email)
    if (resend && now() < state.resendAt) return false
    if (!resend) {
      // 요청 없이 막는 것은 이 이메일의 429 대기와 FE가 아는 60초 간격뿐이다. 다른 이메일의 429는 이 요청과 무관하다.
      const until = Math.max(globalUntil, limits.get(key) ?? 0)
      if (now() < until) {
        const wait = Math.ceil((until - now()) / 1000)
        set({ error: { kind: 'rate-limited', message: `${waitText(wait)}에 다시 보낼 수 있습니다.`, next: 'retry' }, ...offerPatch(receivedOffer(email)) })
        return false
      }
    }
    const result = await run((signal) => api.requestCode(email, signal))
    if (!result || stale(result.current)) return false
    if (!('failure' in result)) {
      const at = now()
      const expiresIn = result.value?.expiresIn
      const known = Number.isFinite(expiresIn) && expiresIn > 0
      globalUntil = at + RESEND_INTERVAL_SECONDS * 1000
      limits.delete(key)
      confirmed = { email, key, expiresAt: known ? at + expiresIn * 1000 : null }
      maybes = [] // 새로 발급되어 이전 코드는 쓸 수 없다
      verifyUnsure = false // 새 코드의 증명은 아직 확인되지 않았다
      set({
        step: 'code',
        email,
        ...sentPatch(),
        codeExpiresAt: known ? at + expiresIn * 1000 : null,
        codeKnown: known,
        resendAt: globalUntil,
        codeUsable: true,
        issue: state.issue + 1,
        error: null,
        notice: 'code-requested',
      })
      return true
    }
    const error = asApiError(result.failure)
    const described = describeEmailStepError('request', error, { verifyUnsure })
    if (described.next === 'restart') return end('restart', described)
    if (described.kind === 'signup-unavailable') return end('unavailable', described)
    const patch = { error: described }
    if (isApiError(error) && error.status === 429) {
      // 이 이메일에 묶는다. 같은 가입 시도의 간격인지 주소·IP 한도인지는 알 수 없다.
      const until = now() + retrySeconds(error) * 1000
      limits.set(key, until)
      if (resend) patch.resendAt = Math.max(state.resendAt, until)
      // 이 이메일로 코드를 보낸 적이 있으면 메일함의 코드를 입력하러 갈 수 있게 한다.
      else Object.assign(patch, offerPatch(receivedOffer(email)))
    } else if (isOutcomeUnknown(error)) {
      // 응답을 받지 못했거나 서버 오류: 서버가 새 코드를 발급해 이 이메일로 보냈을 수 있다. 남은 시간은 알 수 없다.
      // 확인된 발송 기록(confirmed)은 지우지 않는다. 어느 쪽 코드가 살아 있는지 모르므로 둘 다 사실대로 남긴다.
      noteMaybe(email, key)
      Object.assign(patch, sentPatch())
      if (resend) Object.assign(patch, { codeKnown: false, codeExpiresAt: null, codeUsable: true, notice: 'resend-unsure' })
      else Object.assign(patch, offerPatch(true))
    }
    set(patch)
    return false
  }

  /** 코드 단계에서 이메일 단계로 돌아간다(잘못 입력한 이메일을 고칠 때). 429 대기와 60초 간격은 그대로 남는다. */
  function changeEmail() {
    if (disposed || state.busy || state.step !== 'code') return false
    set({ step: 'email', codeUsable: false, error: null, notice: null, ...offerPatch(false) })
    return true
  }

  /**
   * 이메일 단계에서 "이미 받은 코드가 있으면 입력하기". 요청은 보내지 않고 남은 시간은 알 수 없다.
   * 입력칸 값과 무관하게 단추가 가리킨 이메일(receivedEmail, 확인된 발송 우선)의 코드 입력으로 간다. 그 이메일이 지금도 대상일 때만 된다.
   */
  function useReceivedCode() {
    if (disposed || state.busy || state.step !== 'email' || !state.canEnterReceivedCode) return false
    const target = receivedTarget()
    if (!target) return false
    set({
      step: 'code',
      email: target.email,
      ...sentPatch(),
      codeExpiresAt: null,
      codeKnown: false,
      resendAt: Math.max(globalUntil, limits.get(target.key) ?? 0, now()),
      codeUsable: true,
      ...offerPatch(false),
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
      confirmed = null // 확인에 쓴 코드는 서버에서 소비됐다
      maybes = []
      verifyUnsure = false
      set({ step: 'profile', codeUsable: false, error: null, notice: 'verified' })
      return true
    }
    const error = asApiError(result.failure)
    const described = describeEmailStepError('verify', error, { verifyUnsure })
    if (described.next === 'restart') return end('restart', described)
    if (described.kind === 'signup-unavailable') return end('unavailable', described)
    const patch = { error: described }
    // 결과 불명: 이 코드는 계속 쓸 수 있게 두고(같은 코드로 다시 확인) 닉네임·약관 단계로 넘어갈 길을 연다. 이 사실은 이후 요청이 지우지 않는다.
    if (described.kind === 'verify-unsure') verifyUnsure = true
    if (described.kind === 'code-expired') patch.codeUsable = false
    if (described.kind === 'locked') {
      // 이 발급은 잠겼다. Retry-After는 다음 A-13이 가능한 시각(같은 가입 시도의 간격)이라 어느 이메일에도 해당한다.
      const until = now() + retrySeconds(error) * 1000
      globalUntil = Math.max(globalUntil, until)
      patch.codeUsable = false
      patch.resendAt = Math.max(state.resendAt, until)
    }
    if (patch.codeUsable === false) {
      confirmed = null
      maybes = []
    }
    set(patch)
    return false
  }

  /** A-14 결과 불명 뒤 사용자가 고른다(코드·이메일 단계 어디서든): 이메일 확인이 끝났다고 보고 닉네임·약관 단계로 넘어간다. A-9가 아니라고 하면 이메일 단계로 돌아온다. */
  function continueToProfile() {
    if (disposed || state.busy || !state.canContinue) return false
    set({ step: 'profile', codeUsable: false, ...offerPatch(false), error: null, notice: 'verify-continue' })
    return true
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
      verifyUnsure = false // A-9가 확인이 안 됐다고 알려 주었다: 결과 불명은 풀렸다
      set({ step: 'email', error: null, notice: next.notice, codeUsable: false })
    } else if (next.step === 'profile') {
      set({ error: next.error })
    } else {
      end(next.step, next.error)
    }
    return false
  }

  function end(step, error) {
    set({ step, error: error ? { ...error, next: 'restart' } : null, notice: null, codeUsable: false, ...offerPatch(false) })
    return false
  }

  /** 진행 중 요청을 취소한다. 화면을 떠날 때 부른다. */
  function dispose() {
    disposed = true
    controller?.abort()
    controller = null
  }

  return { requestCode, changeEmail, useReceivedCode, verifyCode, continueToProfile, submitProfile, dispose, getState: () => state }
}
