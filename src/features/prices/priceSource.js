/* global __AGRIHUNGRY_DEV_SERVER__ */
import { apiClient } from '@/api/client'
import { env, isMockEnabled } from '@/config/env'
import { createLivePriceSource } from './livePriceSource.js'

/**
 * 홈·가격 화면의 데이터 소스를 고른다.
 * - 개발 서버 + VITE_USE_MOCK=true: 개발 mock 소스 (동적 import). `__AGRIHUNGRY_DEV_SERVER__`가 빌드 시 false로
 *   치환되므로 이 분기와 mock 모듈은 운영 번들에서 제거된다. mock이 켜져 있으면 실제 API 설정보다 우선한다.
 * - VITE_PRICE_API=live (SCRUM-47): 앱 기본 API 클라이언트로 실제 가격·관련 글 API를 호출한다.
 *   응답은 최소 계약(KAMIS·RETAIL·배열 모양)을 검사하고, mock 데이터와 섞지 않는다.
 * - 그 외(기본값): null. 화면은 "준비 중" 상태를 보여 주고 요청을 보내지 않는다.
 *   실제 BE 가격·게시글 API(SCRUM-41·30)가 준비되기 전에 실제 데이터가 있는 것처럼 보이지 않게 하기 위함이다.
 *
 * @param {{ scenario?: string }} [options]
 * @returns {Promise<null | { kind: 'mock' | 'live', api: object, scenario: string | null, notice: string, log: any[] }>}
 */
export async function loadPriceSource(options = {}) {
  if (__AGRIHUNGRY_DEV_SERVER__ && isMockEnabled) {
    const { createMockPriceSource } = await import('@/mocks/price/mockPriceSource.js')
    return createMockPriceSource(options)
  }
  if (env.priceApiLive) return createLivePriceSource({ client: apiClient })
  return null
}
