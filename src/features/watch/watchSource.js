/* global __AGRIHUNGRY_DEV_SERVER__ */
import { apiClient } from '@/api/client'
import { isMockEnabled } from '@/config/env'
import { createWatchApi } from './watchApi.js'

/**
 * 출하 지켜보기 화면의 데이터 소스 (SCRUM-119). 챌린지(challengeSource)와 같은 방식이다.
 * - 개발 서버 + VITE_USE_MOCK=true: 개발 mock 소스(동적 import). `__AGRIHUNGRY_DEV_SERVER__`가 빌드 시 false로 치환되므로 운영 번들에서 빠진다.
 * - 그 외: 실제 BE(앱 기본 apiClient).
 * 탭 하나에 소스 하나라, 가격 화면 → 목록 → 상세로 이동해도 mock 메모리 상태가 이어진다.
 * @returns {Promise<{ kind: 'mock' | 'live', api: ReturnType<typeof createWatchApi>, notice: string | null }>}
 */
let sourcePromise = null
export function loadWatchSource() {
  if (!sourcePromise) {
    sourcePromise = (async () => {
      if (__AGRIHUNGRY_DEV_SERVER__ && isMockEnabled) {
        const { createMockWatchSource } = await import('@/mocks/watch/mockWatchSource.js')
        return createMockWatchSource()
      }
      return { kind: 'live', api: createWatchApi(apiClient), notice: null }
    })()
  }
  return sourcePromise
}

/** 화면 이동 뒤 한 번 보여 줄 안내 (메모리 전용). 예: 그룹 삭제 뒤 목록, 가격 화면에서 담은 뒤 */
let pendingFlash = null
export const setWatchFlash = (message) => {
  pendingFlash = message
}
export function takeWatchFlash() {
  const message = pendingFlash
  pendingFlash = null
  return message
}
