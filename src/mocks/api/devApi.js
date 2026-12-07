import { reactive } from 'vue'
import { createHttpClient } from '@/api/httpClient'
import { env } from '@/config/env'
import { mockEnv } from '@/mocks/mockTransport'
import { createMockApiServer } from './mockApiServer'

/**
 * 개발 화면용: mock 서버 + 실제 HTTP 클라이언트를 함께 만든다.
 * 클라이언트는 운영과 같은 createHttpClient(Axios)이고, 전송만 mock으로 바꾼다.
 * 기본 경로는 VITE_API_BASE_URL(env.apiBaseUrl)을 그대로 사용한다.
 */
export function createDevApi({ counts, delayMs = 600, viewerMemberId = null } = {}) {
  const log = reactive([])
  // viewerMemberId: M-7 isMe/isFollowing 확인용 mock viewer (기본 게스트). 실제 인증과 무관하다.
  const server = createMockApiServer({ basePath: env.apiBaseUrl, counts, delayMs, log, viewerMemberId })
  const client = createHttpClient({ baseUrl: env.apiBaseUrl, env: mockEnv(server.fetch) })
  return { server, client, log }
}

/** 요청 기록을 "GET /api/v1/posts?page=1&size=10" 형태로 표시한다. */
export function formatRequest(entry) {
  const qs = new URLSearchParams(entry.query).toString()
  return `${entry.method} ${entry.path}${qs ? `?${qs}` : ''}`
}
