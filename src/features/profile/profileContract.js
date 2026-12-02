/**
 * 프로필·팔로우 계약 (SCRUM-38). BE origin/dev 424d449 기준:
 * ProfileController·FollowController·ProfileRequestParser·ProfileResponses·FollowResponses.
 *
 * - M-1·M-2 MyProfile(본인 전용) / M-7 PublicProfile(선택 인증, 이메일·소셜·권한 없음).
 * - M-8 작성 글·M-9 좋아요한 글(본인 전용)은 페이지 번호, M-10 팔로잉·M-11 팔로워는 커서.
 *   15 D14(2026-12-02 팀 결정, 변경 가능): 팔로잉·팔로워 모두 커서, 작성글·좋아요한 글은 페이지 번호.
 * - 자기소개 규칙은 15 D13(2026-12-02 팀 결정, 변경 가능): 최대 255 유니코드 코드포인트, NUL·짝 없는 서로게이트 거부,
 *   명시적 null = 삭제, 필드 생략 = 유지.
 *
 * Node 테스트에서 직접 import 하므로 vue·별칭(@/) 없이 상대 경로만 쓴다.
 */
import { ApiError, isApiError } from '../../api/ApiError.js'
import { toPageNumber } from '../../api/pagination.js'
import { validateNickname } from '../../auth/signup.js'
import { codePointLength, normalizeNewlines } from '../posts/postContract.js'

export const BIO_MAX = 255
export const PROFILE_POSTS_SIZE = 20
export const RELATION_SIZE = 20

export const TAB_LABELS = Object.freeze({
  posts: '작성글',
  liked: '좋아요한 글',
  followers: '팔로워',
  followings: '팔로잉',
})
/** 좋아요한 글(M-9)은 본인 화면에만 둔다. */
export const MY_TABS = Object.freeze(['posts', 'liked', 'followers', 'followings'])
export const PUBLIC_TABS = Object.freeze(['posts', 'followers', 'followings'])

/** 주소 query → { tab, page }. 허용하지 않는 탭·잘못된 페이지는 기본값. */
export function parseProfileQuery(query = {}, tabs = PUBLIC_TABS) {
  const one = (v) => (Array.isArray(v) ? v[0] : v)
  const tab = one(query.tab)
  return {
    tab: tabs.includes(tab) ? tab : 'posts',
    page: toPageNumber(one(query.page) ?? 1) ?? 1,
  }
}

export function toProfileQuery(tab, page = 1) {
  const query = {}
  if (tab !== 'posts') query.tab = tab
  if (page !== 1) query.page = String(page)
  return query
}

// NUL, 짝 없는 서로게이트 (BE가 거부)
const DISALLOWED = /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/

/**
 * 보낼 M-2 본문의 필드만 검사한다.
 * @returns {{ nickname?: string, bio?: string }} 필드별 화면 문구 (비어 있으면 통과)
 */
export function validateProfilePatch(body) {
  const errors = {}
  if ('nickname' in body) {
    const nickname = validateNickname(body.nickname)
    if (nickname) errors.nickname = nickname
  }
  if (typeof body.bio === 'string') {
    if (DISALLOWED.test(body.bio)) errors.bio = '자기소개에 사용할 수 없는 문자가 있습니다.'
    else if (codePointLength(body.bio) > BIO_MAX) errors.bio = `자기소개는 ${BIO_MAX}자 이하로 입력해 주세요.`
  }
  return errors
}

/** M-2 본문: 바뀐 필드만 보낸다(생략 = 유지). 비운 자기소개는 null(지우기). */
export function buildProfilePatch(original, form) {
  const body = {}
  if (form.nickname !== original.nickname) body.nickname = form.nickname
  const bio = normalizeNewlines(form.bio)
  if (bio !== normalizeNewlines(original.bio ?? '')) body.bio = bio === '' ? null : bio
  return body
}

function invalid(message) {
  return new ApiError({ kind: 'parse', status: 200, cause: new TypeError(message) })
}
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isId = (v) => Number.isSafeInteger(v) && v > 0
const isCount = (v) => Number.isSafeInteger(v) && v >= 0
const isStringOrNull = (v) => v === null || typeof v === 'string'

const hasMemberCore = (raw) =>
  isObject(raw) &&
  isId(raw.memberId) &&
  typeof raw.nickname === 'string' &&
  isStringOrNull(raw.bio) &&
  isStringOrNull(raw.profileImageUrl)

const hasStats = (raw) =>
  isCount(raw.postCount) &&
  isCount(raw.receivedLikeCount) &&
  isCount(raw.followingCount) &&
  isCount(raw.followerCount)

const hasViewerFlags = (raw) => typeof raw.isMe === 'boolean' && typeof raw.isFollowing === 'boolean'

/** M-1·M-2 */
export function assertMyProfile(raw) {
  if (
    !hasMemberCore(raw) ||
    !hasStats(raw) ||
    typeof raw.email !== 'string' ||
    typeof raw.createdAt !== 'string'
  ) {
    throw invalid('MyProfile 형식이 올바르지 않습니다.')
  }
  return raw
}

/** M-7 */
export function assertPublicProfile(raw) {
  if (!hasMemberCore(raw) || !hasStats(raw) || !hasViewerFlags(raw) || typeof raw.joinedAt !== 'string') {
    throw invalid('PublicProfile 형식이 올바르지 않습니다.')
  }
  return raw
}

/** M-10·M-11 항목 */
export function assertMemberListItem(raw) {
  if (!hasMemberCore(raw) || !hasViewerFlags(raw)) throw invalid('MemberListItem 형식이 올바르지 않습니다.')
  return raw
}

/** M-12 */
export function assertFollowResult(raw) {
  if (!isObject(raw) || !isId(raw.memberId) || typeof raw.isFollowing !== 'boolean' || !isCount(raw.followerCount)) {
    throw invalid('FollowResult 형식이 올바르지 않습니다.')
  }
  return raw
}

/**
 * 팔로우(M-12)·해제(M-13) 한 번. 409 ALREADY_FOLLOWING·404 NOT_FOLLOWING은 다른 탭 등에서 이미 바뀐 상태이므로
 * 서버 상태에 맞춘다. 그 밖의 오류(401·404 MEMBER_NOT_FOUND·503 등)는 그대로 던진다.
 * @returns {Promise<{ memberId: number, isFollowing: boolean }>}
 */
export async function changeFollow(api, memberId, follow) {
  try {
    if (follow) await api.follow(memberId)
    else await api.unfollow(memberId)
  } catch (error) {
    const settled = follow ? 'ALREADY_FOLLOWING' : 'NOT_FOLLOWING'
    if (!isApiError(error) || error.code !== settled) throw error
  }
  return { memberId, isFollowing: follow }
}
