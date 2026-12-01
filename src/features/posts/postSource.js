/* global __AGRIHUNGRY_DEV_SERVER__ */
import { apiClient } from '@/api/client'
import { isMockEnabled } from '@/config/env'
import { createLivePostSource } from './livePostSource.js'

/**
 * 게시판 화면의 데이터 소스 (SCRUM-31).
 * - 개발 서버 + VITE_USE_MOCK=true: 개발 mock 소스 (동적 import). `__AGRIHUNGRY_DEV_SERVER__`가 빌드 시 false로
 *   치환되므로 이 분기와 mock 모듈은 운영 번들에서 제거된다. mock과 실제 BE 응답은 섞이지 않는다.
 * - 그 외: 실제 BE (앱 기본 apiClient, 알림 SCRUM-50과 같은 방식). 개발 서버는 AGRIHUNGRY_DEV_API_PROXY_TARGET 프록시,
 *   배포는 VITE_API_BASE_URL로 BE에 닿는다. 닿지 않으면 공통 API 오류 화면(404·연결 실패·응답 처리 불가)이 나온다.
 *
 * 탭 하나에 소스 하나: 목록 → 작성 → 상세로 이동해도 mock 메모리 상태가 이어진다.
 * @returns {Promise<null | { kind: 'mock' | 'live', api: ReturnType<typeof import('./postApi.js').createPostApi>, notice: string | null, log: any[] }>}
 */
let sourcePromise = null
export function loadPostSource() {
  if (!sourcePromise) {
    sourcePromise = (async () => {
      if (__AGRIHUNGRY_DEV_SERVER__ && isMockEnabled) {
        const { createMockPostSource } = await import('@/mocks/post/mockPostSource.js')
        return createMockPostSource()
      }
      return createLivePostSource({ client: apiClient })
    })()
  }
  return sourcePromise
}

/** 화면 이동 뒤 한 번 보여 줄 안내 (메모리 전용, URL·저장소에 남기지 않음). */
let pendingFlash = null
export function setPostFlash(message) {
  pendingFlash = message
}
export function takePostFlash() {
  const message = pendingFlash
  pendingFlash = null
  return message
}
