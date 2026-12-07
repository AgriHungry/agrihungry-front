import { reactive } from 'vue'
import { createHttpClient } from '@/api/httpClient'
import { authSession } from '@/auth/appSession'
import { createAuthInterceptors } from '@/auth/authInterceptors'
import { env } from '@/config/env'
import { askMockMember } from '@/mocks/askMockMember'
import { mockEnv } from '@/mocks/mockTransport'
import { createProfileImageApi } from '@/features/images/imageContract'
import { createProfileImageMockServer } from './profileImageMockServer'
import { sharedProfileImages } from './sharedProfileImages'

/**
 * 개발 서버 + VITE_USE_MOCK=true 에서만 쓰는 프로필 이미지 소스 (SCRUM-35).
 * 운영과 같은 createHttpClient(Axios) + 앱 인증 interceptor를 쓰고 전송만 mock으로 바꾼다(게시글 mock과 같은 방식).
 * Authorization은 개발 인증 mock(Vite 미들웨어)의 M-1 /members/me에 그대로 물어 회원을 정한다.
 */
export function createMockProfileSource() {
  const log = reactive([])

  const server = createProfileImageMockServer({ basePath: env.apiBaseUrl, log, authenticate: askMockMember, images: sharedProfileImages })
  const client = createHttpClient({
    baseUrl: env.apiBaseUrl,
    env: mockEnv(server.fetch),
    interceptors: createAuthInterceptors({ session: authSession }),
  })
  return {
    kind: 'mock',
    api: createProfileImageApi(client),
    server,
    log,
    notice: '개발용 mock 프로필 이미지입니다. 올린 이미지는 이 탭 메모리에만 남습니다.',
  }
}
