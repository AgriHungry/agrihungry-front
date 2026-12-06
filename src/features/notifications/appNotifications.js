import { apiClient } from '@/api/client'
import { authFetch, authSession } from '@/auth/appSession'
import { env, isMockEnabled } from '@/config/env'
import { createNotificationApi } from './notificationApi.js'
import { createNotificationStream, createStreamRequest } from './notificationStream.js'

/** N-5 SSE(SCRUM-74). 개발 mock 서버에는 스트림이 없어 mock 모드와 VITE_NOTIFICATION_STREAM=off에서는 폴링만 한다. */
const createStream =
  env.notificationStreamEnabled && !isMockEnabled
    ? (handlers) =>
        createNotificationStream({ request: createStreamRequest({ baseUrl: env.apiBaseUrl, fetch: authFetch }), ...handlers })
    : null

/**
 * 앱 알림 저장소(src/stores/notification.js)가 쓰는 실제 의존성. 실제 API 클라이언트(인증 래퍼 포함)와 앱 세션만 사용한다.
 * 개발 서버의 mock 모드에서는 같은 경로를 개발 서버 미들웨어(mock-server/notificationMock.js)가 응답한다.
 * SCRUM-90: 저장소 인스턴스는 더 이상 이 모듈이 만들지 않는다(Pinia 저장소가 한 번만 만든다).
 */
export function createAppNotificationDeps() {
  return { api: createNotificationApi(apiClient), session: authSession, createStream }
}
