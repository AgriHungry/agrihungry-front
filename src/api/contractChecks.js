/** 계약 파일(*Contract.js)이 함께 쓰는 응답 형식 검사 (SCRUM-175). */
import { ApiError } from './ApiError.js'

/** 응답이 계약과 다를 때 던지는 오류. message는 개발자용으로 cause에만 남는다. */
export function invalid(message) {
  return new ApiError({ kind: 'parse', status: 200, cause: new TypeError(message) })
}

export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/** 0 이상의 안전한 정수. ai·subscription 계약은 범위가 다른(Number.isInteger) 자체 검사를 쓴다. */
export const isCount = (v) => Number.isSafeInteger(v) && v >= 0

/** AuthorSummary: 탈퇴 회원은 memberId·profileImageUrl null */
export const isAuthorSummary = (v) =>
  isObject(v) &&
  (v.memberId === null || (Number.isSafeInteger(v.memberId) && v.memberId > 0)) &&
  typeof v.nickname === 'string' &&
  (v.profileImageUrl === null || typeof v.profileImageUrl === 'string') &&
  typeof v.withdrawn === 'boolean'
