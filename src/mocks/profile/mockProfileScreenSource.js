import { createHttpClient } from '@/api/httpClient'
import { authSession } from '@/auth/appSession'
import { createAuthInterceptors } from '@/auth/authInterceptors'
import { env } from '@/config/env'
import { askMockMember } from '@/mocks/askMockMember'
import { mockEnv } from '@/mocks/mockTransport'
import { createProfileApi } from '@/features/profile/profileApi'
import { createProfileScreenMockServer } from './profileScreenMockServer'
import { sharedProfileImages } from './sharedProfileImages'

/**
 * 개발 서버 + VITE_USE_MOCK=true 에서만 쓰는 프로필·팔로우 소스 (SCRUM-38).
 * 운영과 같은 createHttpClient(Axios) + 앱 인증 interceptor를 쓰고 전송만 mock으로 바꾼다. 회원은 개발 인증 mock의 M-1에 물어 정한다.
 */
export function createMockProfileScreenSource() {
  const server = createProfileScreenMockServer({ basePath: env.apiBaseUrl, authenticate: askMockMember, images: sharedProfileImages })
  const client = createHttpClient({
    baseUrl: env.apiBaseUrl,
    env: mockEnv(server.fetch),
    interceptors: createAuthInterceptors({ session: authSession }),
  })
  return {
    kind: 'mock',
    api: createProfileApi(client),
    notice:
      '개발용 mock 프로필·팔로우입니다. 변경은 이 탭 메모리에만 남고, 프로필 이미지 mock과는 사진 상태를 공유하지만 게시판 mock과는 데이터를 공유하지 않습니다.',
  }
}
