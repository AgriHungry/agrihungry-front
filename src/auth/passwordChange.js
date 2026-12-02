import { isApiError } from '../api/ApiError.js'
import { PASSWORD_MIN_LENGTH, validatePassword } from './signup.js'

/**
 * M-5 비밀번호 변경 화면의 입력 검사와 결과 안내 (요청과 세션 반영은 session.js의 changePassword).
 * 새 비밀번호 규칙(15 D03): 유니코드 코드포인트 10개 이상, UTF-8 72바이트 이하. 공백을 지우거나 문자 조합을 강제하지 않는다.
 * 현재 비밀번호는 입력 여부만 본다. 서버 detail·message 원문은 표시하지 않는다.
 */
export const PASSWORD_MAX_BYTES = 72

export function validateNewPassword(value) {
  const base = validatePassword(value)
  if (base) return value ? base : '새 비밀번호를 입력해 주세요.'
  if (new TextEncoder().encode(value).length > PASSWORD_MAX_BYTES) {
    return `비밀번호가 너무 깁니다. 영문 ${PASSWORD_MAX_BYTES}자, 한글 ${PASSWORD_MAX_BYTES / 3}자 이하로 입력해 주세요.`
  }
  return null
}

/** @returns {{ currentPassword?: string, newPassword?: string, confirmPassword?: string }} 오류가 있는 칸만 */
export function validatePasswordChange({ currentPassword, newPassword, confirmPassword }) {
  const errors = {}
  if (!currentPassword) errors.currentPassword = '현재 비밀번호를 입력해 주세요.'
  const next = validateNewPassword(newPassword)
  if (next) errors.newPassword = next
  if (!confirmPassword) errors.confirmPassword = '새 비밀번호를 한 번 더 입력해 주세요.'
  else if (confirmPassword !== newPassword) errors.confirmPassword = '새 비밀번호가 서로 다릅니다.'
  return errors
}

export const PASSWORD_CHANGED_TEXT = '비밀번호를 변경했습니다. 이 기기는 로그인이 유지되고 다른 기기에서는 다시 로그인해야 합니다.'

const NOT_SENT_TEXT = {
  'locks-unavailable': '이 브라우저에서는 비밀번호를 안전하게 변경할 수 없습니다. 최신 브라우저의 보안 연결(HTTPS)에서 시도해 주세요.',
  'storage-unavailable': '브라우저 저장소를 사용할 수 없어 요청을 보내지 않았습니다. 사이트 데이터 설정을 확인해 주세요.',
  unverifiable: '로그인 상태를 확인할 수 없어 요청을 보내지 않았습니다. 다시 로그인한 뒤 시도해 주세요.',
  superseded: '로그인 상태가 바뀌었습니다. 로그인 상태를 확인한 뒤 다시 시도해 주세요.',
}

/**
 * changePassword 결과를 화면 처리로 바꾼다.
 * - done: 변경 완료, 이 화면에 안내
 * - login: 로그인 화면으로 이동 (안내는 세션 알림이 담당)
 * - error: 폼 오류. fields는 칸별 문구, message는 폼 전체 문구
 * - session: 세션 알림만으로 안내
 * clear: 지워야 하는 입력 칸. 결과가 정해졌거나 알 수 없으면 모두 지운다.
 */
export function describePasswordResult(result) {
  const all = ['currentPassword', 'newPassword', 'confirmPassword']
  switch (result.outcome) {
    case 'changed':
      return { kind: 'done', message: PASSWORD_CHANGED_TEXT, clear: all }
    case 'reauth-required':
    case 'uncertain':
      return { kind: 'login', clear: all }
    case 'outcome-unknown':
    case 'unauthorized':
    case 'session-lost':
    case 'discarded':
    case 'blocked':
      return { kind: 'session', clear: all }
    case 'unavailable':
      return {
        kind: 'error',
        message: '일시적으로 변경할 수 없습니다. 비밀번호는 바뀌지 않았습니다. 잠시 후 다시 시도해 주세요.',
        clear: [],
      }
    case 'rejected':
      return describeRejection(result.error)
    default:
      return { kind: 'error', message: NOT_SENT_TEXT[result.outcome] ?? '비밀번호를 변경하지 못했습니다.', clear: all }
  }
}

function describeRejection(error) {
  const view = { kind: 'error', clear: [] }
  const code = isApiError(error) ? error.code : null
  if (code === 'INVALID_CURRENT_PASSWORD') {
    return { ...view, fields: { currentPassword: '현재 비밀번호가 올바르지 않습니다.' }, clear: ['currentPassword'] }
  }
  if (code === 'PASSWORD_NOT_SET') {
    const clear = ['currentPassword', 'newPassword', 'confirmPassword']
    return { ...view, message: '비밀번호가 설정되지 않은 계정(소셜 로그인)은 비밀번호를 변경할 수 없습니다.', clear }
  }
  if (code === 'TOO_MANY_REQUESTS') return { ...view, message: '시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.' }
  if (code === 'INVALID_INPUT') {
    const known = {
      currentPassword: '현재 비밀번호를 확인해 주세요.',
      newPassword: `새 비밀번호 조건(${PASSWORD_MIN_LENGTH}자 이상, ${PASSWORD_MAX_BYTES}바이트 이하)을 확인해 주세요.`,
    }
    const fields = Object.fromEntries(error.errors.filter((e) => e.field in known).map((e) => [e.field, known[e.field]]))
    if (Object.keys(fields).length) return { ...view, fields }
    return { ...view, message: '입력 값을 확인해 주세요.' }
  }
  return { ...view, message: '비밀번호를 변경하지 못했습니다. 비밀번호는 바뀌지 않았습니다.' }
}
