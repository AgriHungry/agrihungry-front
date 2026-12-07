import { normalizeCursorResponse, normalizePageResponse } from '../../api/pagination.js'
import { assertPostSummary } from '../posts/postContract.js'
import {
  PROFILE_POSTS_SIZE,
  RELATION_SIZE,
  assertFollowResult,
  assertMemberListItem,
  assertMyProfile,
  assertPublicProfile,
} from './profileContract.js'

/**
 * 프로필·팔로우 API (M-1·M-2·M-7~M-13). client는 createHttpClient() 결과이며 인증은 client의 interceptor가 붙인다.
 * 프로필 이미지(M-3·M-4)는 features/images/imageContract.js의 createProfileImageApi.
 */
export function createProfileApi(client) {
  const memberPath = (memberId) => {
    if (!Number.isSafeInteger(memberId) || memberId < 1) throw new TypeError('memberId는 양의 정수여야 합니다.')
    return `/members/${memberId}`
  }

  async function postPage(path, { page = 1, size = PROFILE_POSTS_SIZE, signal } = {}) {
    const result = normalizePageResponse(await client.get(path, { query: { page, size }, signal }))
    result.content.forEach(assertPostSummary)
    return result
  }

  async function relationPage(path, { cursor, size = RELATION_SIZE, signal } = {}) {
    const result = normalizeCursorResponse(await client.get(path, { query: { cursor, size }, signal }))
    result.content.forEach(assertMemberListItem)
    return result
  }

  return {
    /** M-1 */
    async getMe({ signal } = {}) {
      return assertMyProfile(await client.get('/members/me', { signal }))
    },
    /** M-2 */
    async updateMe(body, { signal } = {}) {
      return assertMyProfile(await client.patch('/members/me', body, { signal }))
    },
    /** M-7 (선택 인증) */
    async getMember(memberId, { signal } = {}) {
      return assertPublicProfile(await client.get(memberPath(memberId), { signal }))
    },
    /** M-8 페이지 번호 */
    async listMemberPosts(memberId, params) {
      return postPage(`${memberPath(memberId)}/posts`, params)
    },
    /** M-9 페이지 번호, 본인 전용 (경로에 회원 ID를 받지 않는다) */
    async listLikedPosts(params) {
      return postPage('/members/me/liked-posts', params)
    },
    /** M-11 커서 */
    async listFollowers(memberId, params) {
      return relationPage(`${memberPath(memberId)}/followers`, params)
    },
    /** M-10 커서 (15 D14 확정) */
    async listFollowings(memberId, params) {
      return relationPage(`${memberPath(memberId)}/followings`, params)
    },
    /** M-12 본문 없음 → 201 FollowResult */
    async follow(memberId, { signal } = {}) {
      return assertFollowResult(await client.post(`${memberPath(memberId)}/followers`, undefined, { signal }))
    },
    /** M-13 → 204 */
    async unfollow(memberId, { signal } = {}) {
      await client.delete(`${memberPath(memberId)}/followers`, { signal })
    },
  }
}
