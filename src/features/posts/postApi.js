import { ApiError } from '../../api/ApiError.js'
import { normalizePageResponse } from '../../api/pagination.js'
import { assertPostDetail, assertPostSummary, toApiQuery } from './postContract.js'

/**
 * 게시글 API 호출 (API 명세 v2 P-1·P-2·P-4·P-5·P-6, 품목 선택용 I-1).
 * client는 createHttpClient()가 만든 클라이언트. 인증은 client의 fetch(authFetch)가 붙인다.
 * 응답은 최소 형식을 검사하고 어긋나면 ApiError(kind 'parse')로 던진다.
 *
 * @param {{ get: Function, post: Function, patch: Function, delete: Function }} client
 */
export function createPostApi(client) {
  const pathOf = (postId) => {
    if (!Number.isSafeInteger(postId) || postId < 1) throw new TypeError('postId는 양의 정수여야 합니다.')
    return `/posts/${postId}`
  }
  return {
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
    /** P-4 → 201 PostDetail */
    async create(body, { signal } = {}) {
      return assertPostDetail(await client.post('/posts', body, { signal }))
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
