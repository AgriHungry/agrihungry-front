import { reactive } from 'vue'
import { createHttpClient } from '@/api/httpClient'
import { authSession } from '@/auth/appSession'
import { createAuthFetch, readProblemCode } from '@/auth/authFetch'
import { env } from '@/config/env'
import { createPostApi } from '@/features/posts/postApi'
import { createPriceMockServer } from '@/mocks/price/priceMockServer'
import { createPostMockServer } from './postMockServer'

/**
 * 개발 서버 + VITE_USE_MOCK=true 에서만 쓰는 게시판 데이터 소스 (SCRUM-31).
 *
 * - 운영과 같은 createHttpClient + 앱 인증 래퍼(createAuthFetch, 같은 authSession)를 쓰고 전송만 mock으로 바꾼다.
 *   로그인 상태면 Authorization이 붙고, AUTH_TOKEN_EXPIRED면 공통 재발급 후 한 번 다시 보낸다(SCRUM-23 동작 그대로).
 * - 게시글 mock은 토큰을 직접 해석하지 않는다. Authorization이 오면 개발 인증 mock(Vite 미들웨어)의 M-1 /members/me에
 *   그대로 물어 memberId·role을 얻는다. 그래서 401·만료·503도 인증 mock 상태를 따른다.
 * - 품목 선택(I-1 region 생략)은 가격 mock(SCRUM-41)에 읽기만 위임한다.
 * - 작성·수정·삭제 결과는 이 탭의 메모리에만 남는다(새로고침하면 초기 표본으로 돌아감).
 */
export function createMockPostSource({ delayMs = 400 } = {}) {
  const log = reactive([])
  const basePath = new URL(env.apiBaseUrl, 'http://mock.invalid').pathname.replace(/\/+$/, '')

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
      return me && Number.isSafeInteger(me.memberId)
        ? { member: { memberId: me.memberId, nickname: me.nickname, role: me.role } }
        : { problem: 'AUTH_UNAUTHORIZED' }
    }
    const code = await readProblemCode(response)
    if (response.status === 503) return { problem: 'AUTH_STATE_UNAVAILABLE' }
    return { problem: code === 'AUTH_TOKEN_EXPIRED' ? 'AUTH_TOKEN_EXPIRED' : 'AUTH_UNAUTHORIZED' }
  }

  const posts = createPostMockServer({ basePath: env.apiBaseUrl, delayMs, log, authenticate })
  const prices = createPriceMockServer({ basePath: env.apiBaseUrl, log })
  const transport = (input, init) => {
    const { pathname } = new URL(String(input), 'http://mock.invalid')
    return pathname === `${basePath}/items` ? prices.fetch(input, init) : posts.fetch(input, init)
  }
  const client = createHttpClient({
    baseUrl: env.apiBaseUrl,
    fetch: createAuthFetch({ session: authSession, fetch: transport }),
  })
  return {
    kind: 'mock',
    api: createPostApi(client),
    server: posts,
    log,
    notice:
      '개발용 mock 게시글입니다. 작성·수정·삭제는 이 탭 메모리에만 반영됩니다. ' +
      '본인 글 확인: 로그인 mock 계정(목업농부)으로 로그인하세요.',
  }
}
