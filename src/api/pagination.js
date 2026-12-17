/**
 * 목록 응답 계약 (API 명세 v2 §0, BE PageResponse/CursorResponse).
 *
 * 페이지 번호: { content, page(1부터), size, totalElements, totalPages }
 *   - 범위를 벗어난 유효 페이지는 200 + 빈 content (totalElements/totalPages는 유지)
 * 커서:        { content, nextCursor(string | null) }
 *   - 첫 요청은 cursor 생략, 다음 요청은 nextCursor를 해석하지 않고 그대로 전달, null이면 마지막
 */

import { ApiError } from './ApiError.js'

export const DEFAULT_PAGE_SIZE = 20
export const MAX_PAGE_SIZE = 100

/** BE PageParams.page는 Java Integer이므로 요청 page 상한도 같게 둔다. */
export const MAX_PAGE_NUMBER = 2_147_483_647

const isNonNegativeInt = (v) => Number.isSafeInteger(v) && v >= 0
const inRange = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max

/**
 * 페이지 응답 형식을 확인한다 (BE PageParams/PageResponse 제약).
 * page 1~Integer 최대, size 1~100, totalElements·totalPages 0 이상 정수. 계약과 다르면 ApiError(kind 'parse').
 */
export function normalizePageResponse(raw) {
  if (
    !raw ||
    !Array.isArray(raw.content) ||
    !inRange(raw.page, 1, MAX_PAGE_NUMBER) ||
    !inRange(raw.size, 1, MAX_PAGE_SIZE) ||
    !isNonNegativeInt(raw.totalElements) ||
    !isNonNegativeInt(raw.totalPages)
  ) {
    throw new ApiError({ kind: 'parse', status: 200, cause: new TypeError('PageResponse 형식이 올바르지 않습니다.') })
  }
  const { content, page, size, totalElements, totalPages } = raw
  return { content, page, size, totalElements, totalPages }
}

/** 커서 응답 형식을 확인한다. nextCursor는 string 또는 null만 허용한다. */
export function normalizeCursorResponse(raw) {
  if (!raw || !Array.isArray(raw.content)) {
    throw new ApiError({ kind: 'parse', status: 200, cause: new TypeError('CursorResponse 형식이 올바르지 않습니다.') })
  }
  const { nextCursor } = raw
  if (nextCursor !== null && (typeof nextCursor !== 'string' || nextCursor === '')) {
    throw new ApiError({
      kind: 'parse',
      status: 200,
      cause: new TypeError('CursorResponse.nextCursor는 문자열 또는 null이어야 합니다.'),
    })
  }
  return { content: raw.content, nextCursor }
}

/**
 * 처음/이전/다음/마지막 이동 가능 여부와 대상 페이지를 계산한다.
 * @param {{ page: number, totalPages: number }} state 현재 요청한 page와 응답 totalPages
 */
export function pageNavigation({ page, totalPages }) {
  const lastPage = Math.max(totalPages, 1)
  const outOfRange = page > lastPage
  return {
    page,
    totalPages,
    lastPage,
    outOfRange,
    canFirst: page > 1,
    canPrev: page > 1,
    canNext: page < totalPages,
    canLast: page !== lastPage,
    firstPage: 1,
    // 범위를 벗어났을 때 '이전'은 마지막 유효 페이지로 돌아간다.
    prevPage: outOfRange ? lastPage : Math.max(page - 1, 1),
    nextPage: Math.min(page + 1, lastPage),
  }
}

/**
 * 페이지 번호 입력을 1~MAX_PAGE_NUMBER의 정수로 정리한다. 유효하지 않으면 null.
 * 문자열은 앞뒤 공백을 제외하고 숫자만 허용한다 ('2abc', '2.9', '1e2', '-1', 정밀도를 넘는 큰 수는 거부).
 */
export function toPageNumber(value) {
  let n
  if (typeof value === 'number') {
    n = value
  } else if (typeof value === 'string' && /^\s*\d+\s*$/.test(value)) {
    n = Number(value.trim())
  } else {
    return null
  }
  return inRange(n, 1, MAX_PAGE_NUMBER) ? n : null
}

/**
 * PC 쪽 이동에 보일 번호 목록 (SCRUM-157: ‹ 1 2 3 4 5 ›).
 * 쪽이 7개 이하면 전부 보이고, 더 많으면 처음·끝과 현재 쪽 앞뒤 2개만 보이며 건너뛴 자리는 'gap'이다.
 * 한 쪽만 건너뛰는 자리는 줄임표 대신 그 번호를 그대로 보인다(번호가 줄임표보다 길 일이 없다).
 * @returns {Array<number | 'gap'>}
 */
export function pageNumberItems(page, lastPage) {
  const last = Math.max(Number.isSafeInteger(lastPage) ? lastPage : 1, 1)
  const current = Math.min(Math.max(Number.isSafeInteger(page) ? page : 1, 1), last)
  const wanted = new Set([1, last])
  for (let n = current - 2; n <= current + 2; n += 1) if (n >= 1 && n <= last) wanted.add(n)
  const sorted = [...wanted].sort((a, b) => a - b)
  const items = []
  sorted.forEach((n, i) => {
    const before = sorted[i - 1]
    if (before !== undefined && n - before === 2) items.push(before + 1)
    else if (before !== undefined && n - before > 2) items.push('gap')
    items.push(n)
  })
  return items
}
