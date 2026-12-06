import { createHttpClient } from '@/api/httpClient'
import { authSession } from '@/auth/appSession'
import { createAuthFetch, readProblemCode } from '@/auth/authFetch'
import { env } from '@/config/env'
import { createProfileApi } from '@/features/profile/profileApi'
import { createProfileScreenMockServer } from './profileScreenMockServer'
import { sharedProfileImages } from './sharedProfileImages'

/**
 * 개발 서버 + VITE_USE_MOCK=true 에서만 쓰는 프로필·팔로우 소스 (SCRUM-38).
 * 운영과 같은 createHttpClient + 앱 인증 래퍼를 쓰고 전송만 mock으로 바꾼다. 회원은 개발 인증 mock의 M-1에 물어 정한다.
 */
export function createMockProfileScreenSource() {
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

  const server = createProfileScreenMockServer({ basePath: env.apiBaseUrl, authenticate, images: sharedProfileImages })
  const client = createHttpClient({
    baseUrl: env.apiBaseUrl,
    fetch: createAuthFetch({ session: authSession, fetch: server.fetch }),
  })
  return {
    kind: 'mock',
    api: createProfileApi(client),
    notice:
      '개발용 mock 프로필·팔로우입니다. 변경은 이 탭 메모리에만 남고, 프로필 이미지 mock과는 사진 상태를 공유하지만 게시판 mock과는 데이터를 공유하지 않습니다.',
  }
}
