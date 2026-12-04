import { apiClient } from '@/api/client'
import { authFetch, authSession } from '@/auth/appSession'
import { env, isMockEnabled } from '@/config/env'
import { createNotificationApi } from './notificationApi.js'
import { createNotificationStore } from './notificationStore.js'
import { createNotificationStream, createStreamRequest } from './notificationStream.js'

/** N-5 SSE(SCRUM-74). 개발 mock 서버에는 스트림이 없어 mock 모드와 VITE_NOTIFICATION_STREAM=off에서는 폴링만 한다. */
const createStream =
  env.notificationStreamEnabled && !isMockEnabled
    ? (handlers) =>
        createNotificationStream({ request: createStreamRequest({ baseUrl: env.apiBaseUrl, fetch: authFetch }), ...handlers })
    : null

/**
 * 앱 전역 알림 상태 (탭마다 하나). 실제 API 클라이언트(인증 래퍼 포함)만 사용한다.
 * 개발 서버의 mock 모드에서는 같은 경로를 개발 서버 미들웨어(mock-server/notificationMock.js)가 응답한다.
 */
export const notificationStore = createNotificationStore({
  api: createNotificationApi(apiClient),
  session: authSession,
  createStream,
})
