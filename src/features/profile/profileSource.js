/* global __AGRIHUNGRY_DEV_SERVER__ */
import { apiClient } from '@/api/client'
import { isMockEnabled } from '@/config/env'
import { createProfileApi } from './profileApi.js'

/**
 * 프로필·팔로우 화면의 데이터 소스 (SCRUM-38). profileImageSource·postSource와 같은 분리 규칙:
 * 개발 서버 + VITE_USE_MOCK=true만 개발 mock(동적 import, 운영 번들에서 제거), 그 외는 실제 BE.
 */
let sourcePromise = null
export function loadProfileSource() {
  if (!sourcePromise) {
    sourcePromise = (async () => {
      if (__AGRIHUNGRY_DEV_SERVER__ && isMockEnabled) {
        const { createMockProfileScreenSource } = await import('@/mocks/profile/mockProfileScreenSource.js')
        return createMockProfileScreenSource()
      }
      return { kind: 'live', api: createProfileApi(apiClient), notice: null }
    })()
  }
  return sourcePromise
}
