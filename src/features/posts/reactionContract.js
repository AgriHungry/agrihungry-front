/**
 * 게시글 반응 계약 (SCRUM-35 FE): 좋아요 P-7·P-8, 댓글 R-1~R-3, 언급 자동완성 M-14.
 *
 * BE 근거 (agrihungry-back-spring scrum-32):
 * - PostLikeController: POST /posts/{id}/likes → 201 { postId, isLiked: true, likeCount }, 409 ALREADY_LIKED.
 *   DELETE → 204, 404 LIKE_NOT_FOUND. 둘 다 인증 필수, 삭제된 글 404 POST_NOT_FOUND.
 * - CommentController·CommentRequestParser·CommentResponse·CommentService:
 *   GET /posts/{id}/comments?page&size (선택 인증, page 1부터, size 기본 20·최대 100, createdAt·commentId 오름차순)
 *     → Page<{ commentId, author: AuthorSummary|null, content|null, mentions: [{memberId|null, nickname}], deleted, isMine, canDelete, createdAt }>
 *     삭제 댓글은 자리 유지(author·content null, mentions []).
 *   POST { content, mentionMemberIds? } → 201 CommentResponse. content: CRLF·CR→LF 후 1~500 코드포인트, 공백만·NUL·짝 없는 서로게이트 400.
 *     언급 중 미존재·탈퇴 회원이 있으면 404 MEMBER_NOT_FOUND(아무것도 저장 안 함).
 *   DELETE /comments/{commentId} → 204, 작성자 또는 ADMIN(403 AUTH_FORBIDDEN), 404 COMMENT_NOT_FOUND.
 *   PATCH /comments/{commentId} (R-4, SCRUM-87) { content, mentionMemberIds? } → 200 CommentResponse. 본문 규칙은 R-2와 같다.
 *     작성자 본인만(ADMIN도 403 AUTH_FORBIDDEN). 언급은 요청 값으로 통째로 바뀐다(생략·[]는 모두 삭제), 미존재·탈퇴 회원이 있으면
 *     404 MEMBER_NOT_FOUND(아무것도 바뀌지 않음). 본문·언급(순서 포함)이 그대로면 edited를 바꾸지 않는다.
 *   응답에 canEdit(내 댓글이고 삭제 안 됨)·edited·updatedAt(+09:00, 수정 전에는 createdAt과 같음)이 추가됐다. 운영 BE가 아직 옛 응답이면
 *   세 필드가 없을 수 있어 선택 항목으로 받는다(없으면 canEdit false·edited false·updatedAt = createdAt).
 *   이후 탈퇴한 회원의 언급은 { memberId: null, nickname: '탈퇴한 회원' }이다(다시 보낼 수 없다).
 * - MemberSearchController (M-14): GET /members?nickname=&size= (회원 전용) → { content: [{ memberId, nickname, profileImageUrl }] }
 *   nickname 앞뒤 공백 제거 후 1~12자(밖이면 400), size 1~10. 닉네임 규칙 밖 문자는 400이 아니라 빈 목록.
 *
 * 공유: BE에 공유 API가 없다. 상세 화면 주소(/board/posts/{id})를 복사하는 FE 동작만 둔다.
 *
 * Node 테스트에서 직접 import 하므로 vue·별칭(@/) 없이 상대 경로만 쓴다.
 */
import { ApiError } from '../../api/ApiError.js'
import { codePointLength, isBlankText, normalizeNewlines } from './postContract.js'

export const COMMENT_CONTENT_MAX = 500
export const COMMENT_PAGE_SIZE = 20
export const MENTION_NICKNAME_MAX = 12
export const MENTION_SEARCH_SIZE = 10
export const COMMENT_MENTION_MAX = 10 // 서버는 서로 다른 회원 10명까지 받는다 (SCRUM-175)
export const COMMENT_MENTION_LIMIT_MESSAGE = `한 댓글에 ${COMMENT_MENTION_MAX}명까지 언급할 수 있습니다.`

const DISALLOWED = /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/

/** 댓글 본문 검사 (D09). 정상이면 null, 아니면 화면 문구 */
export function validateCommentContent(raw) {
  const value = normalizeNewlines(raw)
  if (isBlankText(value)) return '댓글을 입력해 주세요.'
  if (DISALLOWED.test(value)) return '댓글에 사용할 수 없는 문자가 있습니다.'
  if (codePointLength(value) > COMMENT_CONTENT_MAX) return `댓글은 ${COMMENT_CONTENT_MAX}자 이하로 입력해 주세요.`
  return null
}

// `@닉네임` 바로 뒤에 올 수 있는 것: 닉네임 문자(한글 완성형·영문·숫자)가 아닌 것(공백·문장부호·끝),
// 또는 호칭(님·씨·들)과 조사만 붙고 거기서 끝나는 경우. 그 밖의 글자가 이어지면 다른 닉네임으로 본다(`@김` ≠ `@김치`).
const JOSA =
  '에게서|한테서|에게|한테|께서|께|에서|에|으로|로|이랑|랑|하고|부터|까지|처럼|보다|마저|조차|이에요|예요|입니다|이야|은|는|이|가|을|를|의|도|만|와|과|야|아'
const MENTION_TAIL = new RegExp(`^(?:님|씨)?들?(?:${JOSA}){0,3}(?![가-힣A-Za-z0-9])`)

/** `text[at]`의 `@` 자리에 맞는 닉네임(가장 긴 것 하나). 없으면 null. 입력(buildCommentBody)과 표시(splitCommentContent)가 함께 쓴다. */
function nicknameAt(text, at, longestFirst) {
  return (
    longestFirst.find((name) => name && text.startsWith(name, at + 1) && MENTION_TAIL.test(text.slice(at + 1 + name.length))) ??
    null
  )
}

/** 본문에 토큰으로 남아 있는 닉네임. 한 `@` 자리에 여러 후보가 맞으면 가장 긴 닉네임 하나만 인정한다. */
function mentionedNicknames(text, nicknames) {
  const found = new Set()
  const longestFirst = [...nicknames].sort((a, b) => b.length - a.length)
  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    const match = nicknameAt(text, at, longestFirst)
    if (match) found.add(match)
  }
  return found
}

/**
 * 표시용: 댓글 본문을 글자 조각과 언급 조각으로 나눈다(SCRUM-148). 서버 응답에는 언급의 본문 위치가 없어 본문에서 `@닉네임`을 찾아 맞춘다.
 * 찾는 규칙은 buildCommentBody와 같다 — `mentions`에 있는 닉네임만, 한 `@` 자리에서는 가장 긴 닉네임, 뒤에 호칭·조사만 허용(MENTION_TAIL).
 * 조각의 text를 이으면 content와 같다(언급 조각 text = `@닉네임`, 호칭·조사는 다음 글자 조각).
 * @param {string} content
 * @param {{ memberId: number | null, nickname: string }[]} mentions
 * @returns {{ parts: ({ type: 'text', text: string } | { type: 'mention', text: string, memberId: number | null })[],
 *   unmatched: { memberId: number | null, nickname: string }[] }} unmatched: 본문에서 찾지 못한 언급(응답 순서)
 */
export function splitCommentContent(content, mentions = []) {
  const text = typeof content === 'string' ? content : ''
  const byNickname = new Map()
  for (const m of mentions) if (!byNickname.has(m.nickname)) byNickname.set(m.nickname, m)
  const longestFirst = [...byNickname.keys()].sort((a, b) => b.length - a.length)
  const parts = []
  const found = new Set()
  let from = 0
  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    if (at < from) continue
    const name = nicknameAt(text, at, longestFirst)
    if (name === null) continue
    if (at > from) parts.push({ type: 'text', text: text.slice(from, at) })
    parts.push({ type: 'mention', text: `@${name}`, memberId: byNickname.get(name).memberId })
    found.add(name)
    from = at + 1 + name.length
  }
  if (from < text.length) parts.push({ type: 'text', text: text.slice(from) })
  return { parts, unmatched: mentions.filter((m) => !found.has(m.nickname)) }
}

/**
 * R-2·R-4 본문. 선택한 언급 중 본문에 `@닉네임` 토큰이 아직 남아 있는 회원만 보낸다(중복 제거, 처음 순서 유지).
 * 뒤에 조사·호칭이 붙은 것은 남은 것으로 본다. 닉네임 뒤 글자가 조사와 같으면(`@김` → `@김이`) 구분할 수 없어 조사로 본다.
 * `pinned`(수정 화면 전용): 처음부터 본문에 토큰이 없던 기존 언급(다른 클라이언트가 보냈거나 그 뒤 닉네임이 바뀐 경우)의 memberId.
 * 이들은 토큰이 없어도 보낸다(수정하다가 조용히 사라지지 않게). 빼려면 선택에서 직접 뺀다. 기본값은 비어 있어 R-2 규칙은 그대로다.
 * 보내는 언급은 COMMENT_MENTION_MAX명까지다. 넘는 입력은 화면이 mentionIdsIn으로 먼저 막는다.
 * @param {string} content
 * @param {{ memberId: number, nickname: string }[]} selected
 * @param {number[]} [pinned]
 */
export function buildCommentBody(content, selected = [], pinned = []) {
  const body = { content: normalizeNewlines(content) }
  const ids = mentionIdsIn(content, selected, pinned).slice(0, COMMENT_MENTION_MAX)
  if (ids.length) body.mentionMemberIds = ids
  return body
}

/** buildCommentBody의 규칙으로 언급되는 회원 전부(상한을 적용하기 전). */
export function mentionIdsIn(content, selected = [], pinned = []) {
  const text = normalizeNewlines(content)
  const present = mentionedNicknames(text, selected.map((m) => m.nickname))
  const ids = []
  for (const m of selected) {
    if (!ids.includes(m.memberId) && (present.has(m.nickname) || pinned.includes(m.memberId))) ids.push(m.memberId)
  }
  return ids
}

/** 언급이 상한을 넘으면 화면 문구, 아니면 null */
export function validateMentionCount(content, selected, pinned) {
  return mentionIdsIn(content, selected, pinned).length > COMMENT_MENTION_MAX ? COMMENT_MENTION_LIMIT_MESSAGE : null
}

/**
 * 입력 중인 언급 접두어: 커서 바로 앞이 `@접두어`(공백 없음)일 때 { start, prefix }. 아니면 null.
 * 접두어는 1~12자일 때만 검색한다(M-14 범위).
 */
export function mentionQueryAt(text, caret) {
  const before = String(text ?? '').slice(0, caret)
  const match = /(^|\s)@([^\s@]{1,12})$/u.exec(before)
  if (!match) return null
  const prefix = match[2]
  if (codePointLength(prefix) > MENTION_NICKNAME_MAX) return null
  return { start: before.length - prefix.length - 1, prefix }
}

/** `@접두어`를 `@닉네임 `으로 바꾼다 → { text, caret } */
export function applyMention(text, query, caret, nickname) {
  const head = text.slice(0, query.start)
  const tail = text.slice(caret)
  const inserted = `@${nickname} `
  return { text: head + inserted + tail, caret: head.length + inserted.length }
}

/**
 * 후보를 골랐을 때 삽입. 클릭 시점의 커서가 아니라 검색한 `@접두어` 자리를 바꾼다
 * (목록이 열린 채 커서를 옮겨도 본문이 겹치거나 지워지지 않게). 그 자리가 이미 바뀌었으면 null.
 */
export function insertMention(text, query, nickname) {
  const end = query.start + 1 + query.prefix.length
  if (text.slice(query.start, end) !== `@${query.prefix}`) return null
  return applyMention(text, query, end, nickname)
}

function invalid(message) {
  return new ApiError({ kind: 'parse', status: 200, cause: new TypeError(message) })
}
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isPositiveId = (v) => Number.isSafeInteger(v) && v > 0
const isDateTime = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v))
const isAuthorSummary = (v) =>
  isObject(v) &&
  (v.memberId === null || isPositiveId(v.memberId)) &&
  typeof v.nickname === 'string' &&
  (v.profileImageUrl === null || typeof v.profileImageUrl === 'string') &&
  typeof v.withdrawn === 'boolean'
const isMention = (v) => isObject(v) && (v.memberId === null || isPositiveId(v.memberId)) && typeof v.nickname === 'string'

/** P-7 LikeResult */
export function assertLikeResult(raw) {
  if (!isObject(raw) || !isPositiveId(raw.postId) || raw.isLiked !== true || !(Number.isSafeInteger(raw.likeCount) && raw.likeCount >= 0)) {
    throw invalid('LikeResult 형식이 올바르지 않습니다.')
  }
  return raw
}

/**
 * R-1·R-2·R-4 CommentResponse. canEdit·edited·updatedAt은 선택 항목이다(운영 BE가 옛 응답일 수 있다):
 * 있으면 형식을 검사하고, 없으면 canEdit false·edited false·updatedAt = createdAt으로 채운 사본을 돌려준다.
 */
export function assertComment(raw) {
  const base =
    isObject(raw) &&
    isPositiveId(raw.commentId) &&
    typeof raw.deleted === 'boolean' &&
    typeof raw.isMine === 'boolean' &&
    typeof raw.canDelete === 'boolean' &&
    Array.isArray(raw.mentions) &&
    raw.mentions.every(isMention) &&
    isDateTime(raw.createdAt)
  const body = raw?.deleted
    ? raw.author === null && raw.content === null
    : isAuthorSummary(raw?.author) && typeof raw?.content === 'string'
  const optional =
    isObject(raw) &&
    (raw.canEdit === undefined || typeof raw.canEdit === 'boolean') &&
    (raw.edited === undefined || typeof raw.edited === 'boolean') &&
    (raw.updatedAt === undefined || isDateTime(raw.updatedAt))
  if (!base || !body || !optional) throw invalid('CommentResponse 형식이 올바르지 않습니다.')
  return {
    ...raw,
    canEdit: raw.canEdit === true && !raw.deleted,
    edited: raw.edited === true && !raw.deleted,
    updatedAt: raw.updatedAt ?? raw.createdAt,
  }
}

/** M-14 MemberSearchResponse */
export function assertMemberSearch(raw) {
  if (
    !isObject(raw) ||
    !Array.isArray(raw.content) ||
    !raw.content.every(
      (m) =>
        isObject(m) &&
        isPositiveId(m.memberId) &&
        typeof m.nickname === 'string' &&
        (m.profileImageUrl === null || typeof m.profileImageUrl === 'string'),
    )
  ) {
    throw invalid('MemberSearchResponse 형식이 올바르지 않습니다.')
  }
  return raw.content
}

/** 서버 오류 → 댓글 작성·수정 화면 문구 (서버 원문 미표시). null이면 공통 ApiErrorState로 표시 */
export function describeCommentError(error) {
  if (error?.status === 400 && error.errors?.some((e) => e.field === 'content')) {
    return `댓글을 확인해 주세요. 공백만 입력할 수 없고 ${COMMENT_CONTENT_MAX}자 이하여야 합니다.`
  }
  if (error?.status === 400 && error.errors?.some((e) => e.field === 'mentionMemberIds')) {
    return `언급한 회원을 다시 선택해 주세요. ${COMMENT_MENTION_LIMIT_MESSAGE}`
  }
  if (error?.code === 'MEMBER_NOT_FOUND') return '언급한 회원 중 찾을 수 없는 회원이 있습니다. 언급을 다시 선택해 주세요.'
  if (error?.code === 'COMMENT_NOT_FOUND') return '이미 삭제되었거나 찾을 수 없는 댓글입니다.'
  if (error?.code === 'AUTH_FORBIDDEN') return '내가 쓴 댓글만 수정할 수 있습니다.'
  return null
}

/** 공유용 상세 주소 (목록 필터 query 없이) */
export function postShareUrl(origin, postId) {
  return `${String(origin).replace(/\/+$/, '')}/board/posts/${postId}`
}
