import { isAbortError, isApiError } from '../api/ApiError.js'
import { validateEmail } from './signup.js'
import { validateNewPassword } from './passwordChange.js'

/**
 * 비밀번호 찾기·재설정 (A-10 코드 요청, A-11 코드 확인, A-12 새 비밀번호) — SCRUM-28.
 * Vue·DOM에 의존하지 않는다. 화면은 createPasswordResetFlow의 상태만 그리고, 입력 값(코드·새 비밀번호)은 호출할 때만 넘긴다.
 *
 * 계약(BE PasswordResetController·PasswordResetService·PasswordResetStore·AuthRateLimiter 기준):
 *  - A-10 202 { expiresIn }. 가입 여부와 무관하게 같은 응답이므로 안내도 계정이 있는지 알려 주지 않는다.
 *    503 PASSWORD_RESET_UNAVAILABLE(발송 수단 없음), 429(+Retry-After: 이메일 3회/15분·IP 20회/시간·같은 이메일 60초 간격).
 *  - A-11 200 { resetToken, expiresIn }. RESET_CODE_INVALID·RESET_CODE_EXPIRED(400), 형식 오류 INVALID_INPUT(400).
 *    실패 5회째에 서버가 코드를 지우는데 그때도 응답은 RESET_CODE_INVALID라서 "횟수 초과"는 FE가 이 발급의 실패 횟수를 세어 알린다.
 *    만료 뒤 10분이 지나면 코드 기록이 사라져 RESET_CODE_INVALID로 돌아온다(이때는 우리 시계로 만료를 판단한다).
 *  - A-12 204. RESET_TOKEN_INVALID(400), PASSWORD_RESET_OUTCOME_UNKNOWN(503, commit 실패만 결과 불명), AUTH_STATE_UNAVAILABLE(503).
 *    서버는 토큰을 먼저 소비하고 되살리지 않는다. AUTH_STATE_UNAVAILABLE은 소비 전(Redis)과 소비 뒤(트랜잭션 시작·갱신)에 모두 나며 둘 다 비밀번호는 바뀌지 않는다.
 *    소비 뒤라면 같은 토큰 재시도는 반드시 RESET_TOKEN_INVALID다. 쿠키·세션은 건드리지 않으며 자동 로그인도 없다.
 *
 * resetToken·코드·비밀번호는 메모리에만 둔다(저장소·주소·로그 금지). 토큰은 이 모듈 안에만 있고 상태에 내보내지 않는다.
 */

export const CODE_LENGTH = 6
/** BE PasswordResetStore.MAX_FAILURES */
export const MAX_CODE_FAILURES = 5
/** BE AuthRateLimiter.RESET_RESEND_INTERVAL */
export const RESEND_INTERVAL_SECONDS = 60
/** A-10 응답에 expiresIn이 없거나 이상할 때의 코드 수명(BE CODE_TTL) */
export const DEFAULT_CODE_TTL_SECONDS = 300
export const PASSWORD_RESET_DONE_FLASH = '비밀번호를 바꿨습니다. 새 비밀번호로 로그인해 주세요.'

/** VITE_PASSWORD_RESET: 기본은 켜짐. 명시적으로 'false'일 때만 꺼짐(대소문자·앞뒤 공백은 무시). 없거나 빈 값·'true'·그 밖의 값(1·0·yes·오타)은 모두 켜짐. */
export function parsePasswordResetEnabled(value) {
  return String(value ?? '').trim().toLowerCase() !== 'false'
}

/** 코드 입력 정리: 공백·하이픈은 지우고(메일에서 붙여 넣기), 숫자 6자리일 때만 통과 */
export function normalizeCode(value) {
  return String(value ?? '').replace(/[\s-]/g, '')
}
export function validateResetCode(value) {
  const code = normalizeCode(value)
  if (!code) return '인증 코드를 입력해 주세요.'
  if (!/^[0-9]{6}$/.test(code)) return '인증 코드는 숫자 6자리입니다.'
  return null
}

/** 새 비밀번호와 확인 입력 검사 (가입·비밀번호 변경과 같은 규칙) */
export function validateResetPassword({ newPassword, confirmPassword }) {
  const errors = {}
  const next = validateNewPassword(newPassword)
  if (next) errors.newPassword = next
  if (!confirmPassword) errors.confirmPassword = '새 비밀번호를 한 번 더 입력해 주세요.'
  else if (confirmPassword !== newPassword) errors.confirmPassword = '새 비밀번호가 서로 다릅니다.'
  return errors
}

/** 429의 Retry-After(초) → "N초 뒤"·"N분 뒤" */
export function waitText(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '잠시 뒤'
  if (seconds < 60) return `${Math.ceil(seconds)}초 뒤`
  if (seconds < 3600) return `${Math.ceil(seconds / 60)}분 뒤`
  return `${Math.ceil(seconds / 3600)}시간 뒤`
}

/** 서버 detail·title 원문은 쓰지 않는다. 문구는 모두 이 표에서만 나온다. */
export const RESET_MESSAGES = Object.freeze({
  sent: '가입된 이메일이면 인증 코드를 보냈습니다. 메일함을 확인해 주세요.',
  resent: '가입된 이메일이면 새 인증 코드를 보냈습니다. 이전 코드는 이제 쓸 수 없습니다.',
  // 앞선 오류 없이 온 토큰 무효: 같은 토큰으로 이미 바뀌었을 수 있다(응답 유실·다른 탭). 그래서 로그인 확인도 안내한다.
  restart: '인증 시간이 지났거나 이미 쓴 인증입니다. 처음부터 다시 해 주세요. 이미 바뀌었다면 새 비밀번호로 로그인해 보세요.',
  // 바로 앞 시도가 AUTH_STATE_UNAVAILABLE(BE가 바꾸기 전에 실패)였고 모호한 시도가 없던 뒤의 토큰 무효: 바뀌지 않았다.
  restartUnchanged: '비밀번호가 바뀌지 않았습니다. 처음부터 다시 해 주세요.',
  returned: '앞서 보낸 코드를 아직 쓸 수 있습니다. 메일함의 코드를 입력해 주세요.',
  received: '이미 받은 코드가 있으면 입력해 주세요. 코드는 받은 지 5분 동안 쓸 수 있습니다.',
  resendUnsure: '새 코드가 이미 보내졌을 수 있습니다. 메일함에 새 코드가 있으면 그 코드를 입력해 주세요. 없으면 잠시 뒤 다시 보내 주세요.',
  emailRequired: '이메일을 입력해 주세요.',
  unavailable: '비밀번호 찾기를 지금은 사용할 수 없습니다. 나중에 다시 이용해 주세요.',
  busy: '서버가 잠시 바쁩니다. 잠시 뒤에 다시 눌러 주세요.',
  // A-12의 AUTH_STATE_UNAVAILABLE: BE는 토큰을 먼저 소비하므로 같은 토큰 재시도가 RESET_TOKEN_INVALID일 수 있다.
  busyReset: '서버가 잠시 바쁩니다. 잠시 뒤에 다시 눌러 주세요. 계속 안 되면 처음부터 다시 해 주세요.',
  network: '서버에 연결할 수 없습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.',
  generic: '처리하지 못했습니다. 잠시 뒤에 다시 해 주세요.',
  attemptsExceeded: '코드를 5번 틀려서 이 코드는 더 쓸 수 없습니다. 인증 코드를 다시 받아 주세요.',
  expired: '코드 사용 시간이 지났습니다. "인증 코드 다시 보내기"를 눌러 새 코드를 받아 주세요.',
  invalidFormat: '인증 코드는 숫자 6자리입니다.',
  invalidEmail: '이메일 형식을 확인해 주세요.',
  invalidPassword: '비밀번호 조건을 확인해 주세요.',
  outcomeUnknown:
    '비밀번호가 바뀌었는지 확인하지 못했습니다. 바뀌었을 수 있으니 먼저 새 비밀번호로 로그인해 보세요. 로그인이 안 되면 처음부터 다시 해 주세요.',
})

/** 이 발급의 실패 횟수를 알 수 없을 때(받은 코드를 직접 입력·재전송 응답 유실): 남은 기회를 말하지 않는다. */
const CODE_INVALID_UNKNOWN_COUNT =
  '코드가 맞지 않습니다. 메일의 숫자 6자리를 다시 확인해 주세요. 계속 맞지 않으면 인증 코드를 다시 받아 주세요.'

function codeInvalidMessage(failCount) {
  const left = Math.max(0, MAX_CODE_FAILURES - failCount)
  return `코드가 맞지 않습니다. 메일의 숫자 6자리를 다시 확인해 주세요. 남은 기회는 ${left}번입니다.`
}

/**
 * 단계별 실패 → 화면 문구와 다음 행동.
 * @param {'request'|'verify'|'reset'} step
 * @param {unknown} error
 * @param {{ failCount?: number, codeExpired?: boolean, countKnown?: boolean }} [context] verify: 이 발급의 실패 횟수(이번 실패 포함)·우리 시계로 이미 만료됐는지·그 둘을 믿을 수 있는지
 * @returns {{ kind: string, message: string, next: 'retry'|'resend'|'restart'|'login'|'none' }}
 */
export function describeResetError(step, error, { failCount = 0, codeExpired = false, countKnown = true } = {}) {
  if (!isApiError(error)) return { kind: 'generic', message: RESET_MESSAGES.generic, next: 'retry' }
  if (error.kind === 'network') return { kind: 'network', message: RESET_MESSAGES.network, next: 'retry' }
  const code = error.code
  if (code === 'PASSWORD_RESET_UNAVAILABLE') return { kind: 'unavailable', message: RESET_MESSAGES.unavailable, next: 'none' }
  if (error.status === 429) {
    const when = waitText(error.retryAfterSeconds)
    // 같은 이메일 60초 간격·이메일 3회/15분·IP 20회/시간 중 어느 것인지 알 수 없다. 원인을 단정하지 않는다.
    return { kind: 'rate-limited', message: `방금 코드를 보냈거나 요청이 많습니다. ${when}에 다시 보낼 수 있습니다.`, next: 'retry' }
  }
  if (step === 'verify') {
    if (code === 'RESET_CODE_EXPIRED') return { kind: 'code-expired', message: RESET_MESSAGES.expired, next: 'resend' }
    if (code === 'RESET_CODE_INVALID') {
      if (!countKnown) return { kind: 'code-invalid', message: CODE_INVALID_UNKNOWN_COUNT, next: 'retry' }
      if (codeExpired) return { kind: 'code-expired', message: RESET_MESSAGES.expired, next: 'resend' }
      if (failCount >= MAX_CODE_FAILURES) return { kind: 'attempts-exceeded', message: RESET_MESSAGES.attemptsExceeded, next: 'resend' }
      return { kind: 'code-invalid', message: codeInvalidMessage(failCount), next: 'retry' }
    }
    if (code === 'INVALID_INPUT') return { kind: 'invalid-input', message: RESET_MESSAGES.invalidFormat, next: 'retry' }
  }
  if (step === 'request' && code === 'INVALID_INPUT') {
    return { kind: 'invalid-input', message: RESET_MESSAGES.invalidEmail, next: 'retry' }
  }
  if (step === 'reset') {
    if (code === 'RESET_TOKEN_INVALID') return { kind: 'token-invalid', message: RESET_MESSAGES.restart, next: 'restart' }
    if (code === 'PASSWORD_RESET_OUTCOME_UNKNOWN') return { kind: 'outcome-unknown', message: RESET_MESSAGES.outcomeUnknown, next: 'login' }
    if (code === 'INVALID_INPUT') return { kind: 'invalid-input', message: RESET_MESSAGES.invalidPassword, next: 'retry' }
    if (code === 'AUTH_STATE_UNAVAILABLE') return { kind: 'busy', message: RESET_MESSAGES.busyReset, next: 'retry' }
  }
  if (error.status === 503) return { kind: 'busy', message: RESET_MESSAGES.busy, next: 'retry' }
  return { kind: 'generic', message: RESET_MESSAGES.generic, next: 'retry' }
}

/** 입력칸의 값 때문에 생긴 오류인지(aria-invalid를 붙일 것인지). 연결·서버 장애·요청 제한은 입력과 무관하다. */
const INPUT_ERROR_KINDS = new Set(['invalid-input', 'code-invalid', 'attempts-exceeded'])
export const isInputError = (error) => Boolean(error && INPUT_ERROR_KINDS.has(error.kind))

/** 요청 함수. client는 createHttpClient 결과(공개 API라 인증 interceptor 없이 쓴다). 쿠키는 보내지도 받지도 않는다. */
export function createPasswordResetApi(client) {
  const init = (signal) => ({ signal, credentials: 'omit' })
  return {
    /** A-10 */
    requestCode: (email, signal) => client.post('/auth/password-reset/codes', { email }, init(signal)),
    /** A-11 */
    verifyCode: (email, code, signal) => client.post('/auth/password-reset/verifications', { email, code }, init(signal)),
    /** A-12 */
    reset: (resetToken, newPassword, signal) => client.patch('/auth/password-reset', { resetToken, newPassword }, init(signal)),
  }
}

function ttlSeconds(response) {
  const value = response?.expiresIn
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_CODE_TTL_SECONDS
}

const sameEmail = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase()

/**
 * A-10 재전송이 끝났는데 서버가 새 코드를 저장했는지 모르는 실패.
 *  - 응답을 받지 못했거나 읽지 못함(연결 실패·응답 해석 실패·예상 밖 오류)
 *  - 서버 오류(5xx): 프록시의 코드 없는 502·504, 그리고 AUTH_STATE_UNAVAILABLE. BE는 대상 조회(저장 전)와 Redis 저장(저장 중)에서 같은
 *    코드로 실패하므로 둘을 가를 수 없다. 저장 뒤 응답이 오기 전의 실패도 있을 수 있다.
 * 저장될 수 없는 실패는 여기에 넣지 않는다: 503 PASSWORD_RESET_UNAVAILABLE(발송 수단 없음, 상태를 만들지 않음)·429(저장 전)·400(검증 실패).
 */
function outcomeUnknown(error) {
  if (!isApiError(error)) return true
  if (error.kind === 'network' || error.kind === 'parse') return true
  return error.status >= 500 && error.code !== 'PASSWORD_RESET_UNAVAILABLE'
}

/**
 * 재설정 흐름. 단계: 'email' → 'code' → 'password' → 'done'. 상태 스냅샷에는 토큰·코드·비밀번호가 없다.
 *  - 요청은 한 번에 하나만 보낸다(busy 중 호출은 무시). 늦게 온 응답과 취소된 요청의 결과는 버린다.
 *  - dispose()는 진행 중 요청을 취소하고 토큰을 지운다. 화면을 떠날 때 부른다.
 *  - changeEmail()은 코드 단계에서 이메일 단계로 돌아가되 보낸 코드의 상태를 기억한다. 같은 이메일로 다시 요청하고 그 코드의
 *    남은 시간을 알며 아직 유효하면 요청 없이 코드 단계로 돌아온다(서버는 같은 이메일을 60초 안에 429로 막고, 코드는 그대로 유효하다).
 *    남은 시간을 모르는 코드(codeKnown=false)는 사실을 말할 수 없으므로 요청을 보내고 202·429에 따라 안내한다.
 *  - 이 화면에서 확인에 성공한 코드는 서버에서 지워진다. 그 이메일이 429이면 "이미 받은 코드 입력"을 권하지 않는다(새 코드를 받으면 풀린다).
 *  - useReceivedCode()는 429를 받은 이메일 단계에서 "이미 받은 코드"를 입력하러 가게 한다. 이 경우 남은 시간·실패 횟수를 알 수 없다.
 *
 * state: { step, busy, email, codeExpiresAt, codeKnown, resendAt, failCount, codeUsable, canEnterReceivedCode, issue, error, notice }
 *  - codeExpiresAt·resendAt: 밀리초 시각. issue: 코드를 새로 발급받을 때마다 1씩 늘어난다(화면이 코드 입력칸을 비운다).
 *  - codeKnown: false면 이 코드의 남은 시간·실패 횟수를 모른다(codeExpiresAt은 null). 화면은 남은 시간을 보이지 않고, 흐름은 FE 추정으로
 *    입력을 잠그지 않으며 서버 응답만 따른다. 받은 코드를 직접 입력할 때와, 재전송 응답이 유실돼 새 발급 여부를 모를 때가 그렇다.
 *  - error: { kind, message, next } | null,
 *    notice: 'sent' | 'resent' | 'returned' | 'received' | 'resend-unsure' | 'restart' | 'restart-unchanged' | 'outcome-unknown' | null
 */
export function createPasswordResetFlow({ api, now = () => Date.now(), onChange = () => {} }) {
  let token = null
  let controller = null
  let seq = 0
  let disposed = false
  let state = null
  // 코드 단계에서 이메일 단계로 돌아갈 때의 코드 상태. 같은 이메일로 다시 요청하면 이것으로 돌아간다.
  let pending = null
  // 마지막 429: 어느 이메일이 언제까지 막혔는지(받은 코드를 입력하러 갈 때 재전송 잠금에 쓴다)
  let limited = null
  // 지금 토큰으로 보낸 A-12 시도의 결과. 토큰 무효 문구를 고른다: "바뀌지 않았다"는 BE가 바꾸기 전에 실패했다고 알린 경우만 말한다.
  let attempts = { unavailable: false, ambiguous: false }
  state = initial()

  function initial() {
    return {
      step: 'email',
      busy: false,
      email: '',
      codeExpiresAt: 0,
      codeKnown: true,
      resendAt: 0,
      failCount: 0,
      codeUsable: false,
      canEnterReceivedCode: false,
      issue: state?.issue ?? 0,
      error: null,
      notice: null,
    }
  }
  function set(patch) {
    state = { ...state, ...patch }
    onChange(state)
  }
  function begin() {
    controller = new AbortController()
    seq += 1
    set({ busy: true, error: null, canEnterReceivedCode: false })
    return { current: seq, signal: controller.signal }
  }
  const stale = (current) => disposed || current !== seq
  function finish(current) {
    if (stale(current)) return
    controller = null
    set({ busy: false })
  }
  // 기억한 코드를 아직 쓸 수 있을지도 모른다(남은 시간을 모르면 쓸 수 있다고 본다): 받은 코드 입력을 권할 때의 기준
  const pendingUsable = () =>
    Boolean(pending?.codeUsable) && (!pending.codeKnown || pending.codeExpiresAt == null || now() < pending.codeExpiresAt)
  // 남은 시간을 알고 아직 유효하다: 요청을 생략하고 돌아가도 되는 기준. 모르면 사실을 말할 수 없으므로 요청을 보낸다.
  const pendingKnownUsable = () =>
    Boolean(pending?.codeUsable) && pending.codeKnown && pending.codeExpiresAt != null && now() < pending.codeExpiresAt
  // 이 화면에서 확인에 쓴 코드가 있는 이메일(서버는 확인에 성공한 코드를 지운다). 새 코드를 발급받으면 빠진다. 새로고침 뒤에는 모른다.
  const spent = new Set()
  const emailKey = (email) => String(email).trim().toLowerCase()

  /** A-10: 첫 요청과 "다시 보내기"가 같다. 다시 보내기는 resendAt이 지난 뒤에만 보낸다. */
  async function requestCode(emailInput) {
    if (disposed || state.busy) return false
    const resend = state.step === 'code'
    const email = String(emailInput ?? state.email).trim()
    const invalid = validateEmail(email)
    if (invalid) {
      set({ error: { kind: 'invalid-input', message: invalid, next: 'retry' } })
      return false
    }
    if (resend && now() < state.resendAt) return false
    // 같은 이메일로 보낸 코드가 아직 유효하면 요청하지 않고 코드 단계로 돌아간다(남은 시간·재전송 잠금·실패 횟수 유지).
    if (!resend && pending && sameEmail(pending.email, email) && pendingKnownUsable()) {
      const back = pending
      pending = null
      set({
        step: 'code',
        email,
        codeExpiresAt: back.codeExpiresAt,
        codeKnown: back.codeKnown,
        resendAt: back.resendAt,
        failCount: back.failCount,
        codeUsable: true,
        canEnterReceivedCode: false,
        error: null,
        notice: 'returned',
      })
      return true
    }
    const { current, signal } = begin()
    try {
      const response = await api.requestCode(email, signal)
      if (stale(current)) return false
      const at = now()
      token = null
      pending = null
      spent.delete(emailKey(email))
      set({
        step: 'code',
        email,
        codeExpiresAt: at + ttlSeconds(response) * 1000,
        codeKnown: true,
        resendAt: at + RESEND_INTERVAL_SECONDS * 1000,
        failCount: 0,
        codeUsable: true,
        issue: state.issue + 1,
        error: null,
        notice: resend ? 'resent' : 'sent',
      })
      return true
    } catch (error) {
      if (stale(current) || isAbortError(error)) return false
      const described = describeResetError('request', error)
      const patch = { error: described }
      if (isApiError(error) && error.status === 429) {
        // 요청 제한은 서버가 알려 준 시간까지 다시 보내기를 잠근다(Retry-After가 없으면 기본 간격). 서버는 새 코드를 만들지 않았다.
        const seconds = error.retryAfterSeconds > 0 ? error.retryAfterSeconds : RESEND_INTERVAL_SECONDS
        limited = { email, until: now() + seconds * 1000 }
        if (resend) patch.resendAt = Math.max(state.resendAt, limited.until)
        // 이 이메일의 코드가 이미 못 쓰는 것으로 알려졌으면 "받은 코드 입력"을 권하지 않는다.
        // 확인에 이미 쓴 코드가 있는 이메일도 마찬가지다(그 코드는 서버에서 지워졌다): 대기 시간만 안내한다.
        else patch.canEnterReceivedCode = !spent.has(emailKey(email)) && !(pending && sameEmail(pending.email, email) && !pendingUsable())
      } else if (resend && outcomeUnknown(error)) {
        // 응답이 유실됐거나 서버 오류로 끝났다: 서버는 새 코드를 발급했을 수도 있다. 이전 발급의 실패 횟수·만료로 입력을 잠그지 않고 서버 응답을 따른다.
        Object.assign(patch, { codeKnown: false, codeExpiresAt: null, failCount: 0, codeUsable: true, notice: 'resend-unsure' })
      }
      set(patch)
      return false
    } finally {
      finish(current)
    }
  }

  /** 429로 막힌 이메일 단계에서 "이미 받은 코드가 있으면 입력하기". 요청은 보내지 않고, 남은 시간·실패 횟수는 알 수 없다. */
  function useReceivedCode(emailInput) {
    if (disposed || state.busy || state.step !== 'email') return false
    const email = String(emailInput ?? state.email).trim()
    const invalid = validateEmail(email)
    if (invalid) {
      set({ error: { kind: 'invalid-input', message: invalid, next: 'retry' } })
      return false
    }
    if (pending && sameEmail(pending.email, email) && !pendingUsable()) return false
    if (spent.has(emailKey(email))) return false
    const lockedUntil = limited && sameEmail(limited.email, email) ? limited.until : now()
    pending = null
    token = null
    set({
      step: 'code',
      email,
      codeExpiresAt: null,
      codeKnown: false,
      resendAt: lockedUntil,
      failCount: 0,
      codeUsable: true,
      canEnterReceivedCode: false,
      error: null,
      notice: 'received',
    })
    return true
  }

  /** A-11 */
  async function verifyCode(codeInput) {
    if (disposed || state.busy || state.step !== 'code' || !state.codeUsable) return false
    // 우리 시계로 이미 만료됐으면 요청 없이 알린다(서버보다 늦게 만료로 보므로 서버가 아직 유효한 코드를 막지 않는다).
    if (state.codeKnown && now() >= state.codeExpiresAt) {
      set({ error: { kind: 'code-expired', message: RESET_MESSAGES.expired, next: 'resend' }, codeUsable: false })
      return false
    }
    const invalid = validateResetCode(codeInput)
    if (invalid) {
      set({ error: { kind: 'invalid-input', message: invalid, next: 'retry' } })
      return false
    }
    const { current, signal } = begin()
    try {
      const response = await api.verifyCode(state.email, normalizeCode(codeInput), signal)
      if (stale(current)) return false
      const received = typeof response?.resetToken === 'string' ? response.resetToken : ''
      if (!received) {
        set({ error: { kind: 'generic', message: RESET_MESSAGES.generic, next: 'retry' } })
        return false
      }
      token = received
      pending = null
      spent.add(emailKey(state.email))
      attempts = { unavailable: false, ambiguous: false }
      set({ step: 'password', codeUsable: false, error: null, notice: null })
      return true
    } catch (error) {
      if (stale(current) || isAbortError(error)) return false
      const countsAsFailure = isApiError(error) && error.code === 'RESET_CODE_INVALID'
      const failCount = state.failCount + (countsAsFailure ? 1 : 0)
      const described = describeResetError('verify', error, {
        failCount,
        codeExpired: state.codeKnown && now() >= state.codeExpiresAt,
        countKnown: state.codeKnown,
      })
      // 만료·횟수 초과는 이 코드를 더 입력해도 소용없다: 다시 보내기로 안내한다.
      set({ failCount, error: described, codeUsable: described.next !== 'resend' })
      return false
    } finally {
      finish(current)
    }
  }

  /** A-12. 성공하면 step이 'done'이 된다(자동 로그인 없음). */
  async function resetPassword(newPassword, confirmPassword) {
    if (disposed || state.busy || state.step !== 'password' || !token) return false
    const invalid = validateResetPassword({ newPassword, confirmPassword })
    if (Object.keys(invalid).length) return { fields: invalid }
    const { current, signal } = begin()
    try {
      await api.reset(token, newPassword, signal)
      if (stale(current)) return false
      token = null
      set({ step: 'done', error: null, notice: null })
      return true
    } catch (error) {
      if (stale(current) || isAbortError(error)) return false
      const described = describeResetError('reset', error)
      if (described.kind === 'token-invalid') {
        // 토큰은 이미 쓸 수 없다: 처음 단계로 돌아가 안내한다(입력한 이메일은 남는다).
        // 바로 앞 시도가 BE가 바꾸기 전에 실패한 AUTH_STATE_UNAVAILABLE뿐이었다면 바뀌지 않았다. 그 밖에는 이미 바뀌었을 수 있다.
        const unchanged = attempts.unavailable && !attempts.ambiguous
        token = null
        pending = null
        const email = state.email
        state = initial()
        set({ email, error: null, notice: unchanged ? 'restart-unchanged' : 'restart' })
      } else if (described.kind === 'outcome-unknown') {
        // 토큰은 소비됐고 결과를 모른다: 다시 보내지 않는다. 화면은 로그인 확인 또는 처음부터 다시를 안내한다.
        token = null
        set({ step: 'unknown', error: null, notice: 'outcome-unknown' })
      } else {
        if (isApiError(error) && error.code === 'AUTH_STATE_UNAVAILABLE') attempts.unavailable = true
        else if (described.kind !== 'invalid-input') attempts.ambiguous = true // 연결 실패·코드 없는 5xx: 서버가 바꿨는지 모른다
        set({ error: described })
      }
      return false
    } finally {
      finish(current)
    }
  }

  /** 코드 단계에서 이메일 단계로(이메일 다시 입력). 보낸 코드의 상태는 기억해, 같은 이메일이면 요청 없이 코드 단계로 돌아온다. */
  function changeEmail() {
    if (disposed || state.busy || state.step !== 'code') return
    pending = {
      email: state.email,
      codeExpiresAt: state.codeExpiresAt,
      codeKnown: state.codeKnown,
      resendAt: state.resendAt,
      failCount: state.failCount,
      codeUsable: state.codeUsable,
    }
    token = null
    const email = state.email
    state = initial()
    set({ email })
  }

  /** 처음부터 다시(이메일 입력으로). 토큰·진행 중 요청·기억한 코드를 버린다. */
  function restart({ keepEmail = true } = {}) {
    if (disposed) return
    controller?.abort()
    controller = null
    seq += 1
    token = null
    pending = null
    const email = keepEmail ? state.email : ''
    state = initial()
    set({ email })
  }

  function dispose() {
    disposed = true
    controller?.abort()
    controller = null
    seq += 1
    token = null
    pending = null
  }

  return { requestCode, useReceivedCode, verifyCode, resetPassword, changeEmail, restart, dispose, getState: () => state }
}
