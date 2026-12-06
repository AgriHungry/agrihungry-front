import { reactive } from 'vue'
import { createHttpClient } from '@/api/httpClient'
import { authSession } from '@/auth/appSession'
import { createAuthFetch, readProblemCode } from '@/auth/authFetch'
import { env } from '@/config/env'
import { createProfileImageApi } from '@/features/images/imageContract'
import { createProfileImageMockServer } from './profileImageMockServer'
import { sharedProfileImages } from './sharedProfileImages'

/**
 * 개발 서버 + VITE_USE_MOCK=true 에서만 쓰는 프로필 이미지 소스 (SCRUM-35).
 * 운영과 같은 createHttpClient + 앱 인증 래퍼를 쓰고 전송만 mock으로 바꾼다(게시글 mock과 같은 방식).
 * Authorization은 개발 인증 mock(Vite 미들웨어)의 M-1 /members/me에 그대로 물어 회원을 정한다.
 */
export function createMockProfileSource() {
  const log = reactive([])

  async function authenticate(authorization, signal) {
    let response
    try {
      response = await fetch(`${env.apiBaseUrl}/members/me`, {
        headers: { Authorization: authorization, Accept: 'application/json, application/problem+json' },
        signal,
      })
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      return { problem: 'AUTH_STATE_UNAVAILABLE' }
    }
    if (response.ok) {
      const me = await response.json().catch(() => null)
      return me && Number.isSafeInteger(me.memberId) ? { me } : { problem: 'AUTH_UNAUTHORIZED' }
    }
    if (response.status === 503) return { problem: 'AUTH_STATE_UNAVAILABLE' }
    const code = await readProblemCode(response)
    return { problem: code === 'AUTH_TOKEN_EXPIRED' ? 'AUTH_TOKEN_EXPIRED' : 'AUTH_UNAUTHORIZED' }
  }

  const server = createProfileImageMockServer({ basePath: env.apiBaseUrl, log, authenticate, images: sharedProfileImages })
  const client = createHttpClient({
    baseUrl: env.apiBaseUrl,
    fetch: createAuthFetch({ session: authSession, fetch: server.fetch }),
  })
  return {
    kind: 'mock',
    api: createProfileImageApi(client),
    server,
    log,
    notice: '개발용 mock 프로필 이미지입니다. 올린 이미지는 이 탭 메모리에만 남습니다.',
  }
}
