import { ApiError } from '../../api/ApiError.js'

/**
 * 알림 응답 해석과 화면 표시 규칙 (API 명세 v2 §6 N-1~N-4, BE dev 7da2e6e 계약).
 *
 * Notification: { notificationId, type, actor(MemberSummary), target, message, read, createdAt }
 * target: FOLLOW {type:"MEMBER",memberId} / FOLLOWING_POST {type:"POST",postId} / COMMENT·MENTION {type:"POST",postId,commentId}
 *
 * 15 D15 가안(확정 아님): 삭제된 게시글·댓글의 target 처리(null/숨김), 탈퇴 actor 표시, 보관 기간.
 * 그래서 target이 null이거나 ID가 null·형식 밖이면 "대상 없음"으로 보고 이동 링크를 만들지 않는다.
 * 현재 BE는 삭제된 대상의 ID를 그대로 내리므로(이동 시 기존 404) 그 판정은 대상 화면의 404 처리에 맡긴다.
 */

export const NOTIFICATION_TYPES = Object.freeze(['FOLLOW', 'FOLLOWING_POST', 'COMMENT', 'MENTION'])

const isId = (v) => Number.isSafeInteger(v) && v > 0

/** 서버 문구가 없을 때 쓰는 종류별 문구. 서버 원문 문구(message)는 가안이므로 비어 있으면 이 표를 쓴다. */
const FALLBACK_MESSAGES = {
  FOLLOW: (name) => `${name}님이 회원님을 팔로우했어요.`,
  FOLLOWING_POST: (name) => `${name}님이 새 게시글을 작성했어요.`,
  COMMENT: (name) => `${name}님이 회원님의 게시글에 댓글을 남겼어요.`,
  MENTION: (name) => `${name}님이 댓글에서 회원님을 언급했어요.`,
}

export const TYPE_LABELS = Object.freeze({
  FOLLOW: '팔로우',
  FOLLOWING_POST: '새 글',
  COMMENT: '댓글',
  MENTION: '언급',
})

function normalizeActor(raw) {
  if (!raw || typeof raw !== 'object') return null
  const withdrawn = raw.withdrawn === true
  return {
    memberId: !withdrawn && isId(raw.memberId) ? raw.memberId : null,
    nickname: typeof raw.nickname === 'string' && raw.nickname.trim() ? raw.nickname : null,
    withdrawn,
  }
}

/** target을 검증한다. 형식 밖이거나 ID가 없으면 null(대상 없음). */
export function normalizeTarget(raw) {
  if (!raw || typeof raw !== 'object') return null
  if (raw.type === 'MEMBER') return isId(raw.memberId) ? { type: 'MEMBER', memberId: raw.memberId } : null
  if (raw.type === 'POST') {
    if (!isId(raw.postId)) return null
    const commentId = isId(raw.commentId) ? raw.commentId : null
    return { type: 'POST', postId: raw.postId, commentId }
  }
  return null
}

/**
 * 알림 한 건을 화면용으로 정리한다. 식별자·읽음·시각이 계약과 다르면 null(목록에서 제외)이다.
 * 알 수 없는 type은 그대로 두고 일반 문구를 쓴다(새 종류가 추가돼도 목록이 깨지지 않게).
 */
export function normalizeNotification(raw) {
  if (!raw || typeof raw !== 'object') return null
  const { notificationId, type, read, createdAt } = raw
  if (!isId(notificationId) || typeof type !== 'string' || typeof read !== 'boolean') return null
  if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) return null
  const actor = normalizeActor(raw.actor)
  const name = actor?.withdrawn ? '탈퇴한 회원' : (actor?.nickname ?? '알 수 없는 회원')
  const serverMessage = typeof raw.message === 'string' && raw.message.trim() ? raw.message.trim() : null
  const fallback = FALLBACK_MESSAGES[type]
  return {
    notificationId,
    type,
    actor,
    target: normalizeTarget(raw.target),
    message: serverMessage ?? (fallback ? fallback(name) : '새 알림이 있어요.'),
    read,
    createdAt,
  }
}

/** N-1 응답을 확인하고 항목을 정리한다. content·nextCursor 형식 오류는 ApiError(kind 'parse'). */
export function normalizeNotificationPage(raw) {
  if (!raw || !Array.isArray(raw.content)) {
    throw new ApiError({ kind: 'parse', status: 200, cause: new TypeError('알림 목록 형식이 올바르지 않습니다.') })
  }
  return {
    content: raw.content.map(normalizeNotification).filter(Boolean),
    nextCursor: raw.nextCursor,
  }
}

/** N-2 응답 { count } 확인. 0 이상 정수가 아니면 ApiError(kind 'parse'). */
export function parseUnreadCount(raw) {
  const count = raw?.count
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new ApiError({ kind: 'parse', status: 200, cause: new TypeError('미읽음 수 형식이 올바르지 않습니다.') })
  }
  return count
}

/** 종 아이콘 배지 문구. 0이면 null(배지 없음), 100 이상은 "99+". */
export function badgeText(count) {
  if (!Number.isSafeInteger(count) || count <= 0) return null
  return count > 99 ? '99+' : String(count)
}

/** 종 아이콘 링크의 접근성 이름 */
export function bellLabel(count) {
  if (!Number.isSafeInteger(count) || count <= 0) return '알림'
  return `알림, 읽지 않은 알림 ${count > 99 ? '99개 이상' : `${count}개`}`
}

// 라우터의 :postId·:memberId 형식([1-9]\d{0,14}, router/index.js)과 같은 범위. 벗어난 ID로는 위치를 만들지 않는다.
const ROUTE_ID_MAX = 999_999_999_999_999
const routeLocation = (name, key, id) => (isId(id) && id <= ROUTE_ID_MAX ? { name, params: { [key]: id } } : null)

/**
 * 알림 대상 화면 연결표. 값은 앱 안의 라우트 위치를 돌려주는 함수다(외부 URL·문자열 경로를 만들지 않는다).
 * 게시글 상세에는 특정 댓글 위치로 가는 방법이 없으므로 댓글·언급 알림의 commentId는 쓰지 않고 게시글 상세로 보낸다.
 * 삭제된 게시글·탈퇴한 회원은 대상 화면의 "찾을 수 없음" 안내가 처리한다.
 */
export const DEFAULT_TARGET_ROUTES = Object.freeze({
  post: (postId) => routeLocation('post-detail', 'postId', postId),
  member: (memberId) => routeLocation('member-profile', 'memberId', memberId),
})

export const LINK_MESSAGES = Object.freeze({
  missing: '삭제되었거나 탈퇴한 회원의 알림이라 내용을 열 수 없어요.',
  unsupported: '이 알림의 상세 화면은 아직 준비 중이에요.',
})

/**
 * 알림의 이동 대상을 정한다.
 * @returns {{ status: 'available', to: object } | { status: 'missing' | 'unsupported', message: string }}
 *  - missing: target 없음·ID 없음(탈퇴 회원 FOLLOW 등, D15 가안)
 *  - unsupported: 대상은 있으나 연결할 앱 화면이 없음(ID가 라우트 형식 밖인 경우 포함)
 * 라우트 함수가 문자열 URL이나 형식 밖 값을 돌려주면 연결하지 않는다(앱 안 위치 객체만 허용).
 */
export function resolveNotificationLink(item, routes = DEFAULT_TARGET_ROUTES) {
  const target = item?.target
  if (!target) return { status: 'missing', message: LINK_MESSAGES.missing }
  const build = target.type === 'POST' ? routes?.post : target.type === 'MEMBER' ? routes?.member : null
  if (typeof build !== 'function') return { status: 'unsupported', message: LINK_MESSAGES.unsupported }
  const to = target.type === 'POST' ? build(target.postId, target.commentId) : build(target.memberId)
  const isInternal =
    to && typeof to === 'object' && (typeof to.name === 'string' || (typeof to.path === 'string' && to.path.startsWith('/') && !to.path.startsWith('//')))
  return isInternal ? { status: 'available', to } : { status: 'unsupported', message: LINK_MESSAGES.unsupported }
}

const timeFormatter = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/** 화면 표시 시각 (KST). 해석할 수 없으면 빈 문자열 */
export function formatNotificationTime(createdAt) {
  const ms = Date.parse(createdAt)
  return Number.isNaN(ms) ? '' : timeFormatter.format(ms)
}
