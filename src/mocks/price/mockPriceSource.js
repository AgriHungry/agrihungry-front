import { reactive } from 'vue'
import { createHttpClient } from '@/api/httpClient'
import { env } from '@/config/env'
import { mockEnv } from '@/mocks/mockTransport'
import { createPriceApi } from '@/features/prices/priceApi'
import { createPriceMockServer } from './priceMockServer'

/**
 * 개발 서버 + VITE_USE_MOCK=true 에서만 쓰는 가격 데이터 소스.
 * 운영과 같은 createHttpClient(Axios)를 쓰고 전송만 mock 서버로 바꾼다 (SCRUM-60 devApi와 같은 방식).
 */
export function createMockPriceSource({ scenario = 'normal', delayMs = 500 } = {}) {
  const log = reactive([])
  const server = createPriceMockServer({ scenario, basePath: env.apiBaseUrl, delayMs, log })
  const client = createHttpClient({ baseUrl: env.apiBaseUrl, env: mockEnv(server.fetch) })
  return {
    kind: 'mock',
    api: createPriceApi(client),
    scenario: server.scenario,
    log,
    notice: '개발용 mock 표본 데이터입니다. 지역·품목·가격은 실제 KAMIS 측정값이 아닙니다.',
  }
}
