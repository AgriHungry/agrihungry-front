import { normalizeNotification, normalizeNotificationPage, parseUnreadCount } from './notificationModel.js'
import { ApiError } from '../../api/ApiError.js'

/**
 * 사용자 알림 API (N-1~N-4). 모두 본인 인증 필수이므로 인증 interceptor가 연결된 클라이언트(apiClient)를 넘긴다.
 * N-5(SSE) 스트림은 JSON 응답이 아니므로 notificationStream.js가 다룬다.
 *
 * @param {ReturnType<typeof import('../../api/httpClient.js').createHttpClient>} client
 */
export function createNotificationApi(client) {
  return {
    /** N-1. cursor는 받은 그대로 전달한다(해석하지 않음). */
    async list({ cursor, size, signal } = {}) {
      const query = { size }
      if (cursor !== undefined && cursor !== null) query.cursor = cursor
      return normalizeNotificationPage(await client.get('/notifications', { query, signal }))
    },
    /** N-2 */
    async unreadCount({ signal } = {}) {
      return parseUnreadCount(await client.get('/notifications/unread-count', { signal }))
    },
    /** N-3. 반복 요청도 200(가안). 응답 형식이 다르면 parse 오류 */
    async markRead(notificationId, { signal } = {}) {
      if (!Number.isSafeInteger(notificationId) || notificationId <= 0) throw new TypeError('잘못된 알림 ID')
      const body = await client.patch(`/notifications/${notificationId}`, { read: true }, { signal })
      const item = normalizeNotification(body)
      if (!item || item.notificationId !== notificationId) {
        throw new ApiError({ kind: 'parse', status: 200, cause: new TypeError('알림 응답 형식이 올바르지 않습니다.') })
      }
      return item
    },
    /** N-4. 204 */
    async readAll({ signal } = {}) {
      await client.post('/notifications/read-all', undefined, { signal })
    },
  }
}
