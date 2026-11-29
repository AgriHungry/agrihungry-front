import { env } from '@/config/env'
import { createHttpClient } from './httpClient'

/**
 * 앱 기본 API 클라이언트. 기본 경로는 VITE_API_BASE_URL (기본 /api/v1).
 * 기능 화면은 이 클라이언트로 API를 호출한다. 인증 헤더·재발급(W09)은 이후 여기에 연결한다.
 */
export const apiClient = createHttpClient({ baseUrl: env.apiBaseUrl })

export { ApiError, isAbortError, isApiError } from './ApiError'
