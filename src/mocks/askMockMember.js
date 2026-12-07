import { createHttpClient } from '@/api/httpClient'
import { env } from '@/config/env'

/**
 * 개발 mock 서버의 인증: 받은 Authorization을 개발 인증 mock(Vite 미들웨어)의 M-1 /members/me에 그대로 물어
 * { me } 또는 { problem: code } 를 돌려준다. 취소만 던진다.
 */
const client = createHttpClient({ baseUrl: env.apiBaseUrl })

export async function askMockMember(authorization, signal) {
  try {
    const me = await client.get('/members/me', { headers: { Authorization: authorization }, signal })
    return Number.isSafeInteger(me?.memberId) ? { me } : { problem: 'AUTH_UNAUTHORIZED' }
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    if (error.kind === 'network' || error.status === 503) return { problem: 'AUTH_STATE_UNAVAILABLE' }
    return { problem: error.code === 'AUTH_TOKEN_EXPIRED' ? 'AUTH_TOKEN_EXPIRED' : 'AUTH_UNAUTHORIZED' }
  }
}
