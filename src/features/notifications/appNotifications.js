import { apiClient } from '@/api/client'
import { authSession } from '@/auth/appSession'
import { createNotificationApi } from './notificationApi.js'
import { createNotificationStore } from './notificationStore.js'

/**
 * 앱 전역 알림 상태 (탭마다 하나). 실제 API 클라이언트(인증 래퍼 포함)만 사용한다.
 * 개발 서버의 mock 모드에서는 같은 경로를 개발 서버 미들웨어(mock-server/notificationMock.js)가 응답한다.
 */
export const notificationStore = createNotificationStore({
  api: createNotificationApi(apiClient),
  session: authSession,
})
