import { reactive } from 'vue'
import { createHttpClient } from '@/api/httpClient'
import { authSession } from '@/auth/appSession'
import { createAuthInterceptors } from '@/auth/authInterceptors'
import { env } from '@/config/env'
import { createChallengeApi } from '@/features/challenges/challengeApi'
import { askMockMember } from '@/mocks/askMockMember'
import { mockEnv } from '@/mocks/mockTransport'
import { createChallengeMockServer } from './challengeMockServer'

/**
 * 개발 서버 + VITE_USE_MOCK=true 에서만 쓰는 챌린지 소스 (SCRUM-114).
 * 운영과 같은 createHttpClient(Axios) + 앱 인증 interceptor를 쓰고 전송만 mock으로 바꾼다. 회원·역할(role)은 개발 인증 mock의 M-1에 물어 정한다.
 * 관리자 확인: 로그인 mock 계정(목업관리자)으로 로그인하세요 (mock-server/authMock.js MOCK_ADMIN_ACCOUNT).
 */
export function createMockChallengeSource({ delayMs = 350 } = {}) {
  const log = reactive([])
  const server = createChallengeMockServer({ basePath: env.apiBaseUrl, delayMs, log, authenticate: askMockMember })
  const client = createHttpClient({
    baseUrl: env.apiBaseUrl,
    env: mockEnv(server.fetch),
    interceptors: createAuthInterceptors({ session: authSession }),
  })
  return {
    kind: 'mock',
    api: createChallengeApi(client),
    server,
    log,
    notice: '개발용 mock 챌린지입니다. 변경은 이 탭 메모리에만 남아요. 일반 회원은 목업농부, 관리자는 목업관리자 계정으로 로그인하세요.',
  }
}
