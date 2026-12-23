import { ApiError } from '../../api/ApiError.js'
import { normalizePageResponse } from '../../api/pagination.js'
import { createPostImageApi } from '../images/imageContract.js'
import { idempotencyHeaders } from './idempotencyKey.js'
import { assertPostDetail, assertPostSummary, toApiQuery } from './postContract.js'
import {
  COMMENT_PAGE_SIZE,
  MENTION_SEARCH_SIZE,
  assertComment,
  assertLikeResult,
  assertMemberSearch,
} from './reactionContract.js'

/**
 * 게시글 API 호출 (API 명세 v2 P-1·P-2·P-4·P-5·P-6, 품목 선택용 I-1).
 * SCRUM-35: 이미지 P-3·P-9·미리보기(images), 좋아요 P-7·P-8, 댓글 R-1~R-4, 언급 자동완성 M-14.
 * client는 createHttpClient()가 만든 클라이언트. 인증은 client의 interceptor(authInterceptors)가 붙인다.
 * 응답은 최소 형식을 검사하고 어긋나면 ApiError(kind 'parse')로 던진다.
 *
 * @param {{ get: Function, post: Function, patch: Function, delete: Function }} client
 */
export function createPostApi(client) {
  const pathOf = (postId) => {
    if (!Number.isSafeInteger(postId) || postId < 1) throw new TypeError('postId는 양의 정수여야 합니다.')
    return `/posts/${postId}`
  }
  const commentPathOf = (postId, commentId) => {
    if (!Number.isSafeInteger(commentId) || commentId < 1) throw new TypeError('commentId는 양의 정수여야 합니다.')
    return `${pathOf(postId)}/comments/${commentId}`
  }
  return {
    images: createPostImageApi(client),
    /** P-7: 요청 본문 없이 보냄 → 201 응답 본문 { postId, isLiked: true, likeCount } */
    async like(postId, { signal } = {}) {
      return assertLikeResult(await client.post(`${pathOf(postId)}/likes`, undefined, { signal }))
    },
    /** P-8 → 204 */
    async unlike(postId, { signal } = {}) {
      await client.delete(`${pathOf(postId)}/likes`, { signal })
    },
    /** R-1 Page<CommentResponse> (선택 인증) */
    async listComments(postId, { page = 1, size = COMMENT_PAGE_SIZE, signal } = {}) {
      const result = normalizePageResponse(
        await client.get(`${pathOf(postId)}/comments`, { query: { page, size }, signal }),
      )
      return { ...result, content: result.content.map(assertComment) }
    },
    /** R-2 → 201 CommentResponse. body: buildCommentBody() 결과. idempotencyKey: 같은 키의 재요청은 처음 만든 댓글을 받는다 */
    async createComment(postId, body, { signal, idempotencyKey } = {}) {
      const headers = idempotencyHeaders(idempotencyKey)
      return assertComment(await client.post(`${pathOf(postId)}/comments`, body, { signal, headers }))
    },
    /** R-4 → 200 CommentResponse. body: buildCommentBody() 결과(작성자 본인만, 언급은 통째로 교체) */
    async updateComment(postId, commentId, body, { signal } = {}) {
      return assertComment(await client.patch(commentPathOf(postId, commentId), body, { signal }))
    },
    /** R-3 → 204 */
    async deleteComment(postId, commentId, { signal } = {}) {
      await client.delete(commentPathOf(postId, commentId), { signal })
    },
    /** M-14 닉네임 접두 검색 (회원 전용) → [{ memberId, nickname, profileImageUrl }] */
    async searchMembers(nickname, { size = MENTION_SEARCH_SIZE, signal } = {}) {
      return assertMemberSearch(await client.get('/members', { query: { nickname, size }, signal }))
    },
    /** P-1 Page<PostSummary>. filters: parseListQuery 결과 */
    async list({ filters, size, signal } = {}) {
      const page = normalizePageResponse(await client.get('/posts', { query: toApiQuery(filters ?? {}, size), signal }))
      page.content.forEach(assertPostSummary)
      return page
    },
    /** P-2 PostDetail (선택 인증: 로그인 상태면 isMine·canDelete가 viewer 기준) */
    async get(postId, { signal } = {}) {
      return assertPostDetail(await client.get(pathOf(postId), { signal }))
    },
    /** P-4 → 201 PostDetail. idempotencyKey: 같은 키의 재요청은 처음 만든 글을 받는다 */
    async create(body, { signal, idempotencyKey } = {}) {
      return assertPostDetail(await client.post('/posts', body, { signal, headers: idempotencyHeaders(idempotencyKey) }))
    },
    /** P-5 → 200 PostDetail (생략한 필드는 유지) */
    async update(postId, body, { signal } = {}) {
      return assertPostDetail(await client.patch(pathOf(postId), body, { signal }))
    },
    /** P-6 → 204 */
    async remove(postId, { signal } = {}) {
      await client.delete(pathOf(postId), { signal })
    },
    /** I-1 region 생략: 게시글 태그용 전체 서비스 품목 [{ itemId, name, ... }] */
    async getItems({ signal } = {}) {
      const items = await client.get('/items', { signal })
      if (!Array.isArray(items)) {
        throw new ApiError({ kind: 'parse', status: 200, cause: new TypeError('I-1 응답은 배열이어야 합니다.') })
      }
      return items.filter((i) => Number.isSafeInteger(i?.itemId) && typeof i?.name === 'string')
    },
  }
}
