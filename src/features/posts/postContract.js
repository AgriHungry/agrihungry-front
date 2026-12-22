/**
 * 게시글 계약 (API 명세 v2 P-1·P-2·P-4·P-5·P-6, BE PostController·PostRequestParser·PostResponses 기준).
 *
 * - P-1 목록: page 1부터, category FREE/PEST/CROP, itemId(양의 정수)·keyword(제목·본문) 선택, sort 3종.
 * - P-2 상세: prevPost = 더 오래된 글, nextPost = 더 새로운 글, 없으면 null (전체 목록 기준, 필터와 무관).
 * - P-4/P-5 본문: category, itemId?, title, content, imageIds?(SCRUM-35, 최대 5장, 화면 순서 = position).
 *   P-4는 첨부가 있을 때만, P-5는 첨부 목록·순서가 바뀐 경우에만 imageIds를 보낸다(빈 배열 = 모두 해제).
 * - D09: CRLF·CR을 LF로 바꾼 뒤 유니코드 코드포인트로 센다. 제목 1~100, 본문 1~5000, 공백만 있는 값 거부.
 *   앞뒤 공백은 자르지 않는다(BE도 그대로 저장한다).
 *
 * Node 테스트에서 직접 import 하므로 vue·별칭(@/) 없이 상대 경로만 쓴다.
 */
import { ApiError } from '../../api/ApiError.js'
import { MAX_PAGE_SIZE, toPageNumber } from '../../api/pagination.js'

export const POST_CATEGORIES = Object.freeze(['FREE', 'PEST', 'CROP'])
export const CATEGORY_LABELS = Object.freeze({ FREE: '자유', PEST: '병해충', CROP: '작물' })

export const POST_SORTS = Object.freeze(['createdAt,desc', 'viewCount,desc', 'likeCount,desc'])
export const DEFAULT_POST_SORT = 'createdAt,desc'
export const SORT_LABELS = Object.freeze({
  'createdAt,desc': '최신순',
  'viewCount,desc': '조회순',
  'likeCount,desc': '좋아요순',
})

export const POST_TITLE_MAX = 100
export const POST_CONTENT_MAX = 5000
export const POST_LIST_SIZE = 10

/** CRLF·CR → LF (D09, BE PostRequestParser.normalizeNewlines와 같음) */
export function normalizeNewlines(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n')
}

/** 유니코드 코드포인트 수 (서로게이트 쌍은 1자). */
export function codePointLength(value) {
  let n = 0
  for (const _ of String(value ?? '')) n += 1
  return n
}

// Java Character.isWhitespace || Character.isSpaceChar 와 같은 집합:
// \t \n \v \f \r, U+001C~U+001F, 공백 구분자(Zs, NBSP 포함), 줄·문단 구분자(Zl U+2028·Zp U+2029).
// U+2028·U+2029는 JS 줄 종결자라 소스에 문자 그대로 두면 정규식 리터럴이 깨진다 → 반드시 \p{Zl}·\p{Zp} 이스케이프로 쓴다.
const BLANK = /^[\t\n\v\f\r\x1c-\x1f\p{Zs}\p{Zl}\p{Zp}]*$/u
// NUL, 짝 없는 서로게이트 (BE가 거부)
const DISALLOWED = /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/

export function isBlankText(value) {
  return BLANK.test(String(value ?? ''))
}

const FIELD_LABEL = { title: '제목', content: '본문' } // 둘 다 받침이 있어 조사는 "을"·"은"이다

/**
 * 제목·본문 한 칸을 D09 규칙으로 검사한다. 정상이면 null, 아니면 화면 문구.
 * @param {'title'|'content'} field
 */
export function validatePostText(field, raw) {
  const max = field === 'title' ? POST_TITLE_MAX : POST_CONTENT_MAX
  const label = FIELD_LABEL[field]
  const value = normalizeNewlines(raw)
  if (isBlankText(value)) return `${label}을 입력해 주세요.`
  if (DISALLOWED.test(value)) return `${label}에 사용할 수 없는 문자가 있습니다.`
  if (codePointLength(value) > max) return `${label}은 ${max}자 이하로 입력해 주세요.`
  return null
}

const isPositiveId = (v) => Number.isSafeInteger(v) && v > 0

/**
 * 작성·수정 폼 값을 검사한다.
 * @param {{ category: string, itemId: number|null, title: string, content: string }} form
 * @returns {Record<string, string>} 필드별 화면 문구 (비어 있으면 통과)
 */
export function validatePostForm(form) {
  const errors = {}
  if (!POST_CATEGORIES.includes(form.category)) errors.category = '분류를 선택해 주세요.'
  if (form.itemId !== null && form.itemId !== undefined && !isPositiveId(form.itemId)) {
    errors.itemId = '품목을 다시 선택해 주세요.'
  }
  const title = validatePostText('title', form.title)
  if (title) errors.title = title
  const content = validatePostText('content', form.content)
  if (content) errors.content = content
  return errors
}

/** P-4 요청 본문. 품목이 없으면 itemId를, 첨부가 없으면 imageIds를 생략한다. */
export function buildCreateBody(form, imageIds = []) {
  const body = {
    category: form.category,
    title: normalizeNewlines(form.title),
    content: normalizeNewlines(form.content),
  }
  if (isPositiveId(form.itemId)) body.itemId = form.itemId
  if (imageIds.length) body.imageIds = [...imageIds]
  return body
}

/**
 * P-5 요청 본문: 바뀐 필드만 보낸다 (생략 = 유지).
 * itemId는 바뀐 경우에만 넣고, 품목 해제는 null로 보낸다. 바꾸지 않은 품목은 다시 검증받지 않도록 생략한다.
 * imageIds를 주면(null 아님) 원래 images[]의 id·순서와 다를 때만 넣는다.
 * @param {{ category: string, item: { itemId: number } | null, title: string, content: string, images?: { imageId: number }[] }} original P-2 응답
 * @param {number[] | null} [imageIds]
 */
export function buildPatchBody(original, form, imageIds = null) {
  const body = {}
  if (form.category !== original.category) body.category = form.category
  const title = normalizeNewlines(form.title)
  if (title !== original.title) body.title = title
  const content = normalizeNewlines(form.content)
  if (content !== original.content) body.content = content
  const before = original.item?.itemId ?? null
  const after = isPositiveId(form.itemId) ? form.itemId : null
  if (after !== before) body.itemId = after
  if (imageIds !== null) {
    const was = (original.images ?? []).map((i) => i.imageId)
    if (was.length !== imageIds.length || was.some((id, i) => id !== imageIds[i])) body.imageIds = [...imageIds]
  }
  return body
}

/**
 * 주소 query → 목록 필터. 계약 밖 값은 조용히 버린다(잘못된 값을 서버로 보내지 않음).
 * @returns {{ category: string|null, itemId: number|null, keyword: string|null, sort: string, page: number }}
 */
export function parseListQuery(query = {}) {
  const one = (v) => (Array.isArray(v) ? v[0] : v)
  const category = one(query.category)
  const rawItem = one(query.itemId)
  const itemId = typeof rawItem === 'string' && /^\d+$/.test(rawItem) ? Number(rawItem) : null
  const rawKeyword = one(query.keyword)
  // BE와 같게 줄바꿈 정규화 후 앞뒤 공백 제거, 비면 필터 없음
  const keyword = typeof rawKeyword === 'string' ? normalizeNewlines(rawKeyword).trim() || null : null
  const sort = one(query.sort)
  return {
    category: POST_CATEGORIES.includes(category) ? category : null,
    itemId: isPositiveId(itemId) ? itemId : null,
    keyword,
    sort: POST_SORTS.includes(sort) ? sort : DEFAULT_POST_SORT,
    page: toPageNumber(one(query.page) ?? 1) ?? 1,
  }
}

/** 목록 필터 → 주소 query (기본값은 생략). */
export function toListQuery(filters) {
  const query = {}
  if (filters.category) query.category = filters.category
  if (filters.itemId) query.itemId = String(filters.itemId)
  if (filters.keyword) query.keyword = filters.keyword
  if (filters.sort && filters.sort !== DEFAULT_POST_SORT) query.sort = filters.sort
  if (filters.page && filters.page !== 1) query.page = String(filters.page)
  return query
}

/** 목록 필터 → P-1 query. null은 httpClient가 생략한다. */
export function toApiQuery(filters, size = POST_LIST_SIZE) {
  return {
    page: filters.page ?? 1,
    size: Math.min(Math.max(size, 1), MAX_PAGE_SIZE),
    category: filters.category ?? null,
    itemId: filters.itemId ?? null,
    keyword: filters.keyword ?? null,
    sort: filters.sort && filters.sort !== DEFAULT_POST_SORT ? filters.sort : null,
  }
}

/** 상세·수정 화면 주소에서 목록 필터 query만 골라낸다 (목록 복귀·이전/다음 이동에 그대로 넘긴다). */
export function pickListQuery(query = {}) {
  return toListQuery(parseListQuery(query))
}

const dateTimeFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
/** ISO-8601 시각 → 한국 시간 표시 (해석할 수 없으면 빈 문자열) */
export function formatPostDateTime(value) {
  const ms = Date.parse(value ?? '')
  return Number.isNaN(ms) ? '' : dateTimeFormat.format(ms)
}

function invalid(message) {
  return new ApiError({ kind: 'parse', status: 200, cause: new TypeError(message) })
}

// ---------------------------------------------------------------- 응답 형식 (BE PostResponses 레코드와 1:1)
// 실제 BE 응답도 같은 검사를 거친다. 계약과 다르면 화면을 깨뜨리지 않고 '응답을 처리할 수 없습니다'(kind 'parse')로 표시한다.

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isCount = (v) => Number.isSafeInteger(v) && v >= 0
const isStringOrNull = (v) => v === null || typeof v === 'string'
const isDateTime = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v))
/** PostRef(postId, title) 또는 null */
const isPostRef = (v) => v === null || (isObject(v) && isPositiveId(v.postId) && typeof v.title === 'string')
/** ItemRef(itemId, name) 또는 null (카탈로그에 없는 품목은 BE가 null로 내린다) */
const isItemRef = (v) => v === null || (isObject(v) && isPositiveId(v.itemId) && typeof v.name === 'string')
/** AuthorSummary: 탈퇴 회원은 memberId·profileImageUrl null */
const isAuthorSummary = (v) =>
  isObject(v) &&
  (v.memberId === null || isPositiveId(v.memberId)) &&
  typeof v.nickname === 'string' &&
  isStringOrNull(v.profileImageUrl) &&
  typeof v.withdrawn === 'boolean'
/** ImageRef: BE PostImageUrls는 API origin 설정이 비어 있으면 url null을 내린다(이미지 자리만 표시). */
const isImageRef = (v) => isObject(v) && isPositiveId(v.imageId) && isStringOrNull(v.url)

function hasSummaryCore(raw) {
  return (
    isObject(raw) &&
    isPositiveId(raw.postId) &&
    POST_CATEGORIES.includes(raw.category) &&
    isItemRef(raw.item) &&
    typeof raw.title === 'string' &&
    isCount(raw.viewCount) &&
    isCount(raw.likeCount) &&
    isCount(raw.commentCount) &&
    typeof raw.edited === 'boolean' &&
    isDateTime(raw.createdAt)
  )
}

/** P-1 항목(PostSummary) 형식 검사 */
export function assertPostSummary(raw) {
  if (
    !hasSummaryCore(raw) ||
    typeof raw.excerpt !== 'string' ||
    !isStringOrNull(raw.thumbnailUrl) ||
    !isAuthorSummary(raw.author)
  ) {
    throw invalid('PostSummary 형식이 올바르지 않습니다.')
  }
  return raw
}

/** P-2·P-4·P-5 응답(PostDetail) 형식 검사 */
export function assertPostDetail(raw) {
  if (
    !hasSummaryCore(raw) ||
    typeof raw.content !== 'string' ||
    !Array.isArray(raw.images) ||
    !raw.images.every(isImageRef) ||
    !isAuthorSummary(raw.author) ||
    typeof raw.author.isFollowing !== 'boolean' ||
    typeof raw.isLiked !== 'boolean' ||
    typeof raw.isMine !== 'boolean' ||
    typeof raw.canDelete !== 'boolean' ||
    !(raw.updatedAt === null || isDateTime(raw.updatedAt)) ||
    !isPostRef(raw.prevPost) ||
    !isPostRef(raw.nextPost)
  ) {
    throw invalid('PostDetail 형식이 올바르지 않습니다.')
  }
  return raw
}
