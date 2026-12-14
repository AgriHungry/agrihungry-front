import { reactive } from 'vue'
import { createHttpClient } from '@/api/httpClient'
import { authSession } from '@/auth/appSession'
import { createAuthInterceptors } from '@/auth/authInterceptors'
import { env } from '@/config/env'
import { createWatchApi } from '@/features/watch/watchApi'
import { askMockMember } from '@/mocks/askMockMember'
import { mockEnv } from '@/mocks/mockTransport'
import { createWatchMockServer } from './watchMockServer'

/**
 * 개발 서버 + VITE_USE_MOCK=true 에서만 쓰는 출하 지켜보기 소스 (SCRUM-119). 챌린지 mock 소스와 같은 방식이다.
 * 운영과 같은 createHttpClient(Axios) + 앱 인증 interceptor를 쓰고 전송만 mock으로 바꾼다. 회원은 개발 인증 mock의 M-1에 물어 정한다.
 */
export function createMockWatchSource({ delayMs = 350 } = {}) {
  const log = reactive([])
  const server = createWatchMockServer({ basePath: env.apiBaseUrl, delayMs, log, authenticate: askMockMember })
  const client = createHttpClient({
    baseUrl: env.apiBaseUrl,
    env: mockEnv(server.fetch),
    interceptors: createAuthInterceptors({ session: authSession }),
  })
  return {
    kind: 'mock',
    api: createWatchApi(client),
    server,
    log,
    notice: '개발용 mock 관찰 그룹입니다. 변경은 이 탭 메모리에만 남아요. 시드 그룹은 목업농부 계정에 있어요.',
  }
}
