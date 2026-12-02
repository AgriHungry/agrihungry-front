import { env } from '@/config/env'
import { authFetch } from '@/auth/appSession'
import { createHttpClient } from './httpClient'

/**
 * 앱 기본 API 클라이언트. 기본 경로는 VITE_API_BASE_URL (기본 /api/v1).
 * 기능 화면은 이 클라이언트로 API를 호출한다.
 * fetch 옵션으로 인증 래퍼(SCRUM-23)를 연결했다: 로그인 상태면 Authorization을 붙이고,
 * 401 AUTH_TOKEN_EXPIRED에서만 공통 재발급 후 한 번 다시 보낸다. 비로그인 요청은 그대로 전달된다.
 */
export const apiClient = createHttpClient({ baseUrl: env.apiBaseUrl, fetch: authFetch })

export { ApiError, isAbortError, isApiError } from './ApiError'
