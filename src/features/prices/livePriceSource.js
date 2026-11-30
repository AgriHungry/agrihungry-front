import { createPriceApi } from './priceApi.js'
import { withPriceContract } from './priceContract.js'

export const LIVE_PRICE_NOTICE =
  '실제 API(VITE_API_BASE_URL) 응답을 표시합니다. 출처·수집 시각은 각 영역의 응답 값을 따릅니다.'

/**
 * 실제 BE 가격·관련 글 API 소스 (SCRUM-47). VITE_PRICE_API=live로 켤 때만 priceSource가 사용한다.
 * client는 앱 기본 클라이언트(apiClient) 또는 테스트용 createHttpClient() 결과.
 * 응답은 withPriceContract로 최소 계약(KAMIS·RETAIL·배열 모양)을 검사한다. mock 데이터를 섞지 않는다.
 *
 * @param {{ client: { get: Function } }} options
 */
export function createLivePriceSource({ client }) {
  if (!client || typeof client.get !== 'function') throw new TypeError('createLivePriceSource: client.get required')
  return {
    kind: 'live',
    api: withPriceContract(createPriceApi(client)),
    scenario: null,
    log: [],
    notice: LIVE_PRICE_NOTICE,
  }
}
