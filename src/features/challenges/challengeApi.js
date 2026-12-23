import { ApiError } from '../../api/ApiError.js'
import { normalizePageResponse } from '../../api/pagination.js'
import { IMAGE_BYTES_ACCEPT, IMAGE_DOWNLOAD_TIMEOUT_MS, assertImageBlob } from '../images/imageContract.js'
import { LIST_SIZE, assertChallenge, assertChallengeDetail, assertCheckin } from './challengeContract.js'

/**
 * 챌린지 API (CH-1~CH-11, 인증 사진 읽기). client는 createHttpClient() 결과이며 인증은 client의 interceptor가 붙인다.
 * 응답은 최소 형식을 검사하고 어긋나면 ApiError(kind 'parse')로 던진다.
 */
export function createChallengeApi(client) {
  const idOf = (value, name) => {
    if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`${name}는 양의 정수여야 합니다.`)
    return value
  }
  const path = (challengeId) => `/challenges/${idOf(challengeId, 'challengeId')}`
  const checkinPath = (challengeId, checkinId) => `${path(challengeId)}/checkins/${idOf(checkinId, 'checkinId')}`

  async function page(url, { page = 1, size = LIST_SIZE, status, signal } = {}) {
    const result = normalizePageResponse(await client.get(url, { query: { status: status || undefined, page, size }, signal }))
    return { ...result, content: result.content.map(assertChallenge) }
  }

  return {
    /** CH-1 (ADMIN, multipart) → 201 상세. body: buildChallengeForm() 결과 */
    async create(body, { signal } = {}) {
      return assertChallengeDetail(await client.post('/challenges', body, { signal }))
    },
    /** CH-2 (누구나) */
    list: (params) => page('/challenges', params),
    /** CH-3 (선택 인증) */
    async get(challengeId, { signal } = {}) {
      return assertChallengeDetail(await client.get(path(challengeId), { signal }))
    },
    /** CH-4 (ADMIN) → 204 */
    async remove(challengeId, { signal } = {}) {
      await client.delete(path(challengeId), { signal })
    },
    /** CH-5 → 200 상세. 그만둔 뒤 다시 참여하면 이전 인증 기록이 이어진다. */
    async join(challengeId, { signal } = {}) {
      return assertChallengeDetail(await client.put(`${path(challengeId)}/participation`, undefined, { signal }))
    },
    /** CH-6 → 204 */
    async quit(challengeId, { signal } = {}) {
      await client.delete(`${path(challengeId)}/participation`, { signal })
    },
    /** CH-7 내 챌린지. 삭제된 챌린지도 deleted:true로 남는다. */
    listMine: ({ status: _ignored, ...params } = {}) => page('/members/me/challenges', params),
    /** CH-8 내 인증 전체(날짜 내림차순) → 배열 */
    async listCheckins(challengeId, { signal } = {}) {
      const body = await client.get(`${path(challengeId)}/checkins`, { signal })
      if (!body || !Array.isArray(body.content)) {
        throw new ApiError({ kind: 'parse', status: 200, cause: new TypeError('CH-8 응답 형식이 올바르지 않습니다.') })
      }
      return body.content.map(assertCheckin)
    },
    /** CH-9 (multipart) → 201 인증. body: buildCheckinForm() 결과(메모·사진이 없으면 빈 본문) */
    async checkIn(challengeId, body, { signal } = {}) {
      return assertCheckin(await client.post(`${path(challengeId)}/checkins`, body ?? new FormData(), { signal }))
    },
    /** CH-10 (multipart) → 200 인증. body: buildCheckinPatch() 결과 */
    async updateCheckin(challengeId, checkinId, body, { signal } = {}) {
      return assertCheckin(await client.patch(checkinPath(challengeId, checkinId), body, { signal }))
    },
    /** CH-11 → 204 */
    async removeCheckin(challengeId, checkinId, { signal } = {}) {
      await client.delete(checkinPath(challengeId, checkinId), { signal })
    },
    /**
     * 인증 사진 읽기 → Blob. 응답의 imageUrl은 Bearer가 필요한 주소라 <img src>에 넣을 수 없다.
     * 같은 클라이언트(인증 interceptor 포함)로 ids에서 경로를 만들어 받는다.
     */
    async checkinImage(challengeId, checkinId, { signal } = {}) {
      const blob = await client.get(`${checkinPath(challengeId, checkinId)}/image`, {
        signal,
        responseType: 'blob',
        timeoutMs: IMAGE_DOWNLOAD_TIMEOUT_MS,
        headers: { Accept: IMAGE_BYTES_ACCEPT },
      })
      return assertImageBlob(blob)
    },
  }
}
