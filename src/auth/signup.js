import { isAbortError, isApiError } from '../api/ApiError.js'

/**
 * 가입 입력 검증과 A-1/A-2 사용 가능 여부 확인 (API 명세 v2 §0 입력 검증, §1 가입).
 *
 * 현재 명세 기준:
 *   - 이메일: 형식 검사 + 활성 계정 기준 중복 검사
 *   - 닉네임: 한글 완성형·영문·숫자 2~12자
 *   - 비밀번호: 10자 이상. "영문·한글·기호 조합"의 필수 문자 조합과 최대 길이는 팀 확인 대상이라
 *     FE는 길이만 막고 조합 규칙은 서버 검증(INVALID_INPUT) 결과를 따른다.
 *   - 약관: { terms, privacy, marketing }. 문서 v1(src/legal/)은 시행 전 초안이며 승인·시행일은 정해지지 않았다.
 *     현재 안(terms·privacy 필수)을 표시한다. 문서 버전(documentVersion)은 가입 문서 설정이 모두 갖춰졌을 때만
 *     보낸다(signupDocuments.js). 기본은 설정이 없어 보내지 않는다.
 *     MVP는 마케팅을 발송하지 않아(D02) 수신 동의를 받지 않고 marketing은 항상 false로 보낸다.
 */
export const NICKNAME_PATTERN = /^[가-힣A-Za-z0-9]{2,12}$/
export const PASSWORD_MIN_LENGTH = 10
export const SIGNUP_DOCUMENTS_OUTDATED_MESSAGE =
  '가입 문서 버전을 확인할 수 없어 가입하지 못했습니다. 새로고침한 뒤 문서를 다시 확인하고 동의해 주세요. 입력한 내용은 지워집니다.'
export const SIGNUP_DOCUMENTS_UNAVAILABLE_MESSAGE = '가입 문서 설정에 문제가 있어 지금은 가입할 수 없습니다.'
// 브라우저 type=email과 같은 수준의 형식 검사. 최종 판정은 서버.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function validateEmail(value) {
  const v = String(value ?? '').trim()
  if (!v) return '이메일을 입력해 주세요.'
  if (!EMAIL_PATTERN.test(v)) return '이메일 형식을 확인해 주세요.'
  return null
}

export function validateNickname(value) {
  const v = String(value ?? '')
  if (!v) return '닉네임을 입력해 주세요.'
  if (!NICKNAME_PATTERN.test(v)) return '닉네임은 한글·영문·숫자 2~12자입니다.'
  return null
}

export function validatePassword(value) {
  const v = String(value ?? '')
  if (!v) return '비밀번호를 입력해 주세요.'
  if ([...v].length < PASSWORD_MIN_LENGTH) return `비밀번호는 ${PASSWORD_MIN_LENGTH}자 이상입니다.`
  return null
}

export function validateAgreements(agreements) {
  if (!agreements?.terms || !agreements?.privacy) return '필수 약관에 동의해 주세요.'
  return null
}

/**
 * A-3 agreements 본문. marketing은 폼 값과 관계없이 false다.
 * documents는 resolveSignupDocuments() 결과다. 'ready'면 화면에 보여 준 것과 같은 설정의 버전을 넣고, 'off'면 필드를 넣지 않는다.
 * 그 외(불완전 설정·누락)는 버전 없는 가입으로 바꾸지 않고 예외를 던진다.
 */
export function signupAgreements({ terms, privacy }, documents) {
  const agreements = { terms, privacy, marketing: false }
  if (documents?.status === 'off') return agreements
  if (documents?.status === 'ready') return { ...agreements, documentVersion: documents.version }
  throw new Error('signup documents are not configured')
}

/**
 * 사용 가능 여부 확인기. 입력이 바뀌면 이전 결과를 무효화하고, 늦게 도착한 이전 응답은 버린다.
 *
 * state.status: 'idle' | 'checking' | 'available' | 'unavailable' | 'error'
 * state.value: 결과가 해당하는 입력 값. 현재 입력과 다르면 결과를 쓰지 않는다.
 *
 * @param {(value: string, signal: AbortSignal) => Promise<{available: boolean, reason: string|null}>} request
 * @param {(state: object) => void} [onChange]
 */
export function createAvailabilityCheck(request, onChange = () => {}) {
  let seq = 0
  let controller = null
  let pending = null
  let state ={ status: 'idle', value: null, reason: null, error: null }

  function set(next) {
    state = next
    onChange(state)
  }

  /** 입력 변경: 진행 중 확인을 취소하고 결과를 무효화한다. */
  function invalidate() {
    seq += 1
    controller?.abort()
    controller = null
    pending = null
    if (state.status !== 'idle') set({ status: 'idle', value: null, reason: null, error: null })
  }

  /** value를 확인한다. 같은 값의 확인이 이미 끝났거나 진행 중이면 다시 요청하지 않는다. */
  function check(value) {
    if (state.value === value && state.status === 'checking' && pending) return pending
    if (state.value === value && (state.status === 'available' || state.status === 'unavailable')) {
      return Promise.resolve(state)
    }
    invalidate()
    const promise = run(value).finally(() => {
      if (pending === promise) pending = null
    })
    pending = promise
    return promise
  }

  async function run(value) {
    const current = seq
    controller = new AbortController()
    const { signal } = controller
    set({ status: 'checking', value, reason: null, error: null })
    try {
      const result = await request(value, signal)
      if (current !== seq) return null
      controller = null
      set({
        status: result?.available === true ? 'available' : 'unavailable',
        value,
        reason: result?.available === true ? null : (result?.reason ?? null),
        error: null,
      })
    } catch (error) {
      if (current !== seq) return null
      controller = null
      if (isAbortError(error)) return null
      set({ status: 'error', value, reason: null, error })
    }
    return state
  }

  /** 서버가 가입 시점에 중복을 알린 경우 (A-3 EMAIL_DUPLICATED 등) */
  function markUnavailable(value, reason = 'DUPLICATED') {
    seq += 1
    controller?.abort()
    controller = null
    set({ status: 'unavailable', value, reason, error: null })
  }

  /** 현재 입력 value에 대해 사용 가능이 확인됐는지 */
  const isAvailableFor = (value) => state.status === 'available' && state.value === value

  return { check, invalidate, markUnavailable, isAvailableFor, getState: () => state }
}

/**
 * A-3 실패를 폼 오류로 나눈다. 서버 detail·message 원문은 쓰지 않고 정해진 문구만 쓴다.
 * @returns {{ field: 'email'|'nickname'|'password'|'agreements'|null, message: string, code: string|null }[]}
 */
export function signupErrorsFrom(error) {
  if (!isApiError(error)) return [{ field: null, message: '가입하지 못했습니다. 잠시 후 다시 시도해 주세요.', code: null }]
  switch (error.code) {
    case 'EMAIL_DUPLICATED':
      return [{ field: 'email', message: '이미 가입된 이메일입니다.', code: error.code }]
    case 'NICKNAME_DUPLICATED':
      return [{ field: 'nickname', message: '이미 사용 중인 닉네임입니다.', code: error.code }]
    case 'TERMS_REQUIRED':
      return [{ field: 'agreements', message: '필수 약관에 동의해 주세요.', code: error.code }]
    case 'TERMS_VERSION_MISMATCH':
      // 이 화면의 버전으로는 가입할 수 없다. 필드 오류가 아니라 폼 전체 안내이며, 버전을 바꿔 다시 보내지 않는다.
      return [{ field: null, message: SIGNUP_DOCUMENTS_OUTDATED_MESSAGE, code: error.code }]
    case 'INVALID_INPUT': {
      const known = { email: '이메일을 확인해 주세요.', nickname: '닉네임을 확인해 주세요.', password: '비밀번호 조건을 확인해 주세요.' }
      const fields = [...new Set(error.errors.map((e) => e.field))].filter((f) => f in known)
      if (fields.length === 0) return [{ field: null, message: '입력 값을 확인해 주세요.', code: error.code }]
      return fields.map((field) => ({ field, message: known[field], code: error.code }))
    }
    default:
      if (error.kind === 'network') {
        return [{ field: null, message: '서버에 연결할 수 없습니다. 네트워크를 확인해 주세요.', code: null }]
      }
      if (error.status === 429) return [{ field: null, message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.', code: error.code }]
      return [{ field: null, message: '가입하지 못했습니다. 잠시 후 다시 시도해 주세요.', code: error.code }]
  }
}

/** A-4 실패 문구 */
export function loginErrorMessage(error) {
  if (isApiError(error)) {
    if (error.code === 'AUTH_INVALID_CREDENTIALS') return '이메일 또는 비밀번호가 올바르지 않습니다.'
    if (error.status === 503) return '일시적으로 로그인할 수 없습니다. 잠시 후 다시 시도해 주세요.'
    if (error.status === 429) return '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.'
    if (error.kind === 'network') return '서버에 연결할 수 없습니다. 네트워크를 확인해 주세요.'
    if (error.status === 400) return '이메일과 비밀번호를 확인해 주세요.'
  }
  return '로그인하지 못했습니다. 잠시 후 다시 시도해 주세요.'
}
