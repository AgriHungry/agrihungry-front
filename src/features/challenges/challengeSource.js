/* global __AGRIHUNGRY_DEV_SERVER__ */
import { apiClient } from '@/api/client'
import { isMockEnabled } from '@/config/env'
import { createChallengeApi } from './challengeApi.js'

/**
 * 챌린지 화면의 데이터 소스 (SCRUM-114). 게시판(postSource)과 같은 방식이다.
 * - 개발 서버 + VITE_USE_MOCK=true: 개발 mock 소스(동적 import). `__AGRIHUNGRY_DEV_SERVER__`가 빌드 시 false로 치환되므로 운영 번들에서 빠진다.
 * - 그 외: 실제 BE(앱 기본 apiClient).
 * 탭 하나에 소스 하나라, 목록 → 상세 → 등록으로 이동해도 mock 메모리 상태가 이어진다.
 * @returns {Promise<{ kind: 'mock' | 'live', api: ReturnType<typeof createChallengeApi>, notice: string | null }>}
 */
let sourcePromise = null
export function loadChallengeSource() {
  if (!sourcePromise) {
    sourcePromise = (async () => {
      if (__AGRIHUNGRY_DEV_SERVER__ && isMockEnabled) {
        const { createMockChallengeSource } = await import('@/mocks/challenge/mockChallengeSource.js')
        return createMockChallengeSource()
      }
      return { kind: 'live', api: createChallengeApi(apiClient), notice: null }
    })()
  }
  return sourcePromise
}

/** 화면 이동 뒤 한 번 보여 줄 안내 (메모리 전용). 예: 등록·삭제 뒤 목록 */
let pendingFlash = null
export const setChallengeFlash = (message) => {
  pendingFlash = message
}
export function takeChallengeFlash() {
  const message = pendingFlash
  pendingFlash = null
  return message
}
