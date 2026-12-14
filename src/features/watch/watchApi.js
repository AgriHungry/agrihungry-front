import {
  assertGroupDetail,
  assertGroupList,
  assertWatchItem,
  buildCreateGroupBody,
  buildItemBody,
  buildRenameBody,
} from './watchContract.js'

/**
 * 출하 전 시세 지켜보기 API (계약 BE 저장소 docs/watch/shipment-watch-contract.md v1.1, WG-1~WG-8). 모두 회원 전용이다.
 * client는 createHttpClient() 결과이며 인증은 client의 interceptor가 붙인다.
 * 응답은 최소 형식을 검사하고 어긋나면 ApiError(kind 'parse')로 던진다. 실패는 ApiError(status·code 보존)다.
 */
export function createWatchApi(client) {
  const idOf = (value, name) => {
    if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`${name}는 양의 정수여야 합니다.`)
    return value
  }
  const groupPath = (groupId) => `/watch-groups/${idOf(groupId, 'groupId')}`
  const itemPath = (groupId, watchItemId) => `${groupPath(groupId)}/items/${idOf(watchItemId, 'watchItemId')}`

  return {
    /** WG-1 내 그룹 목록 → { groups } (updatedAt 내림차순, 페이지 없음) */
    async listGroups({ signal } = {}) {
      return assertGroupList(await client.get('/watch-groups', { signal }))
    },
    /** WG-2 그룹 생성 → 201 상세. items(0~30개)를 함께 넣으면 한 트랜잭션이다(하나라도 실패하면 그룹도 없다). */
    async createGroup({ name, items = [] }, { signal } = {}) {
      return assertGroupDetail(await client.post('/watch-groups', buildCreateGroupBody(name, items), { signal }))
    },
    /** WG-3 그룹 상세(항목·시세·예측) */
    async getGroup(groupId, { signal } = {}) {
      return assertGroupDetail(await client.get(groupPath(groupId), { signal }))
    },
    /** WG-4 이름 변경 → 200 상세 */
    async renameGroup(groupId, name, { signal } = {}) {
      return assertGroupDetail(await client.patch(groupPath(groupId), buildRenameBody(name), { signal }))
    },
    /** WG-5 그룹과 그 안의 항목 삭제 → 204 */
    async removeGroup(groupId, { signal } = {}) {
      await client.delete(groupPath(groupId), { signal })
    },
    /** WG-6 항목 추가 → 201 항목. 기준가는 서버가 정한다. */
    async addItem(groupId, item, { signal } = {}) {
      return assertWatchItem(await client.post(`${groupPath(groupId)}/items`, buildItemBody(item), { signal }))
    },
    /** WG-7 출하일·메모 수정 → 200 항목. patch는 buildItemPatch() 결과(바뀐 필드만). 기준가는 바뀌지 않는다. */
    async updateItem(groupId, watchItemId, patch, { signal } = {}) {
      if (!patch || Object.keys(patch).length === 0) throw new TypeError('바꿀 필드가 없습니다.')
      return assertWatchItem(await client.patch(itemPath(groupId, watchItemId), patch, { signal }))
    },
    /** WG-8 항목 제거 → 204 */
    async removeItem(groupId, watchItemId, { signal } = {}) {
      await client.delete(itemPath(groupId, watchItemId), { signal })
    },
  }
}
