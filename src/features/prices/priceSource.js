/* global __AGRIHUNGRY_DEV_SERVER__ */
import { isMockEnabled } from '@/config/env'

/**
 * 홈·가격 화면의 데이터 소스를 고른다.
 * - 개발 서버 + VITE_USE_MOCK=true: 개발 mock 소스 (동적 import). `__AGRIHUNGRY_DEV_SERVER__`가 빌드 시 false로
 *   치환되므로 이 분기와 mock 모듈은 운영 번들에서 제거된다.
 * - 그 외(운영 빌드, mock 꺼짐): null. 실제 가격 API 연결은 SCRUM-47에서 하므로 화면은 "준비 중" 상태를 보여 주고
 *   요청을 보내지 않는다. 실제 데이터가 있는 것처럼 보이지 않게 하기 위함이다.
 *
 * @param {{ scenario?: string }} [options]
 * @returns {Promise<null | { api: object, scenario: string, sampleNotice: string, log: any[] }>}
 */
export async function loadPriceSource(options = {}) {
  if (__AGRIHUNGRY_DEV_SERVER__ && isMockEnabled) {
    const { createMockPriceSource } = await import('@/mocks/price/mockPriceSource.js')
    return createMockPriceSource(options)
  }
  return null
}

