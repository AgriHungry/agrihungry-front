/* global __AGRIHUNGRY_DEV_SERVER__ */
import { apiClient } from '@/api/client'
import { isMockEnabled } from '@/config/env'
import { createProfileImageApi } from '@/features/images/imageContract'

/**
 * 프로필 이미지(M-1·M-3·M-4) 데이터 소스 (SCRUM-35). 게시판(postSource)과 같은 분리 규칙:
 * - 개발 서버 + VITE_USE_MOCK=true: 개발 mock(동적 import, 운영 번들에서 제거)
 * - 그 외: 실제 BE (앱 기본 apiClient = VITE_API_BASE_URL + 인증 interceptor)
 */
let sourcePromise = null
export function loadProfileImageSource() {
  if (!sourcePromise) {
    sourcePromise = (async () => {
      if (__AGRIHUNGRY_DEV_SERVER__ && isMockEnabled) {
        const { createMockProfileSource } = await import('@/mocks/profile/mockProfileSource.js')
        return createMockProfileSource()
      }
      return { kind: 'live', api: createProfileImageApi(apiClient), notice: null, log: [] }
    })()
  }
  return sourcePromise
}
