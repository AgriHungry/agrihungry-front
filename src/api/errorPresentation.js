import { isApiError } from './ApiError.js'

/**
 * API 오류를 공통 상태 화면 문구로 바꾼다 (API 명세 v2 §7, 화면 E4 404 / E5 401 / E6 403, 503 일시 장애).
 *
 * 서버의 detail·title·instance 원문은 절대 화면 문구로 쓰지 않는다. 화면 문구는 이 표에서만 나온다.
 *
 * session (세션에 대한 의미, 실제 변경은 W09 인증 작업 범위):
 *   - 'keep'           : 일시 장애. 로그인 상태를 유지한다 (503)
 *   - 'reauth-required': 로그인이 필요하다 (401). 토큰 정리·재발급은 이 단계에서 하지 않는다
 *   - 'unchanged'      : 세션과 무관
 */

const PRESETS = {
  unauthorized: {
    title: '로그인이 필요합니다',
    message: '로그인한 뒤 다시 이용해 주세요.',
    retryable: false,
    session: 'reauth-required',
    action: { to: '/login', label: '로그인으로 이동' },
  },
  forbidden: {
    title: '권한이 없습니다',
    message: '이 정보를 보거나 작업할 수 있는 권한이 없습니다.',
    retryable: false,
    session: 'unchanged',
    action: { to: '/', label: '홈으로 이동' },
  },
  notFound: {
    title: '요청한 정보를 찾을 수 없습니다',
    message: '삭제되었거나 접근할 수 없는 정보입니다.',
    retryable: false,
    session: 'unchanged',
    action: { to: '/', label: '홈으로 이동' },
  },
  unavailable: {
    title: '일시적으로 이용할 수 없습니다',
    message: '잠시 후 다시 시도해 주세요. 로그인 상태는 그대로 유지됩니다.',
    retryable: true,
    session: 'keep',
    action: null,
  },
  network: {
    title: '서버에 연결할 수 없습니다',
    message: '네트워크 연결을 확인한 뒤 다시 시도해 주세요.',
    retryable: true,
    session: 'keep',
    action: null,
  },
  tooManyRequests: {
    title: '요청이 너무 많습니다',
    message: '잠시 후 다시 시도해 주세요.',
    retryable: true,
    session: 'unchanged',
    action: null,
  },
  badRequest: {
    title: '요청을 처리할 수 없습니다',
    message: '입력 값을 확인해 주세요.',
    retryable: false,
    session: 'unchanged',
    action: null,
  },
  conflict: {
    title: '요청을 처리할 수 없습니다',
    message: '이미 처리되었거나 다른 정보와 충돌합니다.',
    retryable: false,
    session: 'unchanged',
    action: null,
  },
  server: {
    title: '문제가 발생했습니다',
    message: '잠시 후 다시 시도해 주세요.',
    retryable: true,
    session: 'unchanged',
    action: null,
  },
  invalidResponse: {
    title: '응답을 처리할 수 없습니다',
    message: '잠시 후 다시 시도해 주세요.',
    retryable: true,
    session: 'unchanged',
    action: null,
  },
  unknown: {
    title: '문제가 발생했습니다',
    message: '잠시 후 다시 시도해 주세요.',
    retryable: true,
    session: 'unchanged',
    action: null,
  },
}

/** 구독 오류 코드(EXP-subscription)의 제목·문구. 분류·재시도 여부는 위의 상태별 규칙을 따른다. */
const CODE_MESSAGES = {
  SUBSCRIPTION_UNAVAILABLE: { title: '지금은 이용할 수 없습니다', message: '구독 기능을 잠시 쓸 수 없습니다.' },
  SUBSCRIPTION_TERMS_VERSION_MISMATCH: { title: '이용 조건이 바뀌었습니다', message: '새 조건을 확인하고 다시 동의해 주세요.' },
  SUBSCRIPTION_PAYMENT_DECLINED: { title: '결제가 거절됐습니다', message: '청구되지 않았습니다. 카드를 확인하고 다시 시도해 주세요.' },
  SUBSCRIPTION_PAYMENT_UNAVAILABLE: { title: '카드 등록을 확인하지 못했습니다', message: '청구되지 않았습니다. 잠시 뒤 카드 등록부터 다시 해 주세요.' },
  SUBSCRIPTION_ALREADY_EXISTS: { title: '이미 구독 중입니다', message: '구독 관리에서 상태를 확인해 주세요.' },
  SUBSCRIPTION_NOT_FOUND: { title: '구독을 찾을 수 없습니다', message: '구독 상태를 다시 확인해 주세요.' },
  SUBSCRIPTION_STATE_CONFLICT: { title: '지금 상태에서는 할 수 없습니다', message: '구독 상태가 바뀌었습니다. 다시 확인해 주세요.' },
  SUBSCRIPTION_REFUND_PERIOD_EXPIRED: { title: '환불 기간이 지났습니다', message: '결제 후 환불할 수 있는 기간이 지났습니다.' },
  SUBSCRIPTION_REFUND_PAID_USAGE: {
    title: '환불할 수 없습니다',
    message: '플러스 횟수를 사용했습니다. AI 요청이 아직 처리 중이었다면 몇 분 뒤 다시 시도해 주세요.',
  },
  SUBSCRIPTION_REFUND_DECLINED: { title: '환불이 거절됐습니다', message: '결제사가 환불을 받아들이지 않았습니다. 구독은 그대로 유지됩니다.' },
}

/** ApiError(또는 기타 오류)를 화면 분류로 바꾼다. */
export function classifyApiError(error) {
  if (!isApiError(error)) return 'unknown'
  if (error.kind === 'network') return 'network'
  if (error.kind === 'parse') return 'invalidResponse'
  const { status } = error
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  if (status === 404) return 'notFound'
  if (status === 503) return 'unavailable'
  if (status === 429) return 'tooManyRequests'
  if (status === 409) return 'conflict'
  if (status >= 400 && status < 500) return 'badRequest'
  if (status >= 500) return 'server'
  return 'unknown'
}

/**
 * @returns {{ kind: string, status: number, code: string|null, title: string, message: string,
 *   retryable: boolean, session: 'keep'|'reauth-required'|'unchanged', action: {to:string,label:string}|null,
 *   fieldErrors: {field:string, message:string|null}[] }}
 */
export function describeApiError(error) {
  const kind = classifyApiError(error)
  const preset = PRESETS[kind]
  return {
    kind,
    status: isApiError(error) ? error.status : 0,
    code: isApiError(error) ? error.code : null,
    ...preset,
    ...(isApiError(error) && Object.hasOwn(CODE_MESSAGES, error.code ?? '') ? CODE_MESSAGES[error.code] : null),
    // 검증 실패 항목은 폼에서 필드별로 연결할 수 있도록 보존만 한다 (공통 상태 화면에는 표시하지 않음).
    fieldErrors: isApiError(error) ? error.errors : [],
  }
}
