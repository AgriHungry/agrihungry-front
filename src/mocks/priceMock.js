/**
 * 개발 전용 임시 데이터와 가짜 로딩 함수.
 * - 실제 백엔드 없이 로딩 → 정상/빈/오류/재시도 흐름을 확인하기 위한 용도
 * - 개발 mock 진입점(/dev/mock-states)에서만 import 되며 빌드 결과물에는 포함되지 않는다.
 * - 수치는 화면 확인용 임의 값이며 실제 시세가 아니다.
 */
export const MOCK_MARKER = 'AGRIHUNGRY_DEV_MOCK'

export const MOCK_SCENARIOS = [
  { id: 'success', label: '정상', description: '임시 가격 목록을 반환합니다.' },
  { id: 'empty', label: '빈 결과', description: '빈 배열을 반환합니다.' },
  { id: 'error', label: '오류 (계속)', description: '매번 실패합니다. 재시도해도 실패합니다.' },
  {
    id: 'error-once',
    label: '오류 후 재시도 성공',
    description: '첫 요청은 실패하고, 재시도하면 정상 데이터를 반환합니다.',
  },
]

const MOCK_PRICES = Object.freeze([
  { id: 1, item: '대파', unit: '1kg', price: 3200 },
  { id: 2, item: '감자', unit: '100g', price: 420 },
  { id: 3, item: '양파', unit: '1kg', price: 2500 },
  { id: 4, item: '사과', unit: '10개', price: 24000 },
  { id: 5, item: '깐마늘', unit: '1kg', price: 11800 },
  { id: 6, item: '고구마', unit: '1kg', price: 6300 },
  { id: 7, item: '오이', unit: '10개', price: 10500 },
  { id: 8, item: '애호박', unit: '1개', price: 1700 },
  { id: 9, item: '토마토', unit: '1kg', price: 9400 },
  { id: 10, item: '당근', unit: '1kg', price: 4100 },
  { id: 11, item: '양배추', unit: '1포기', price: 4600 },
  { id: 12, item: '배', unit: '10개', price: 31000 },
])

export const DEFAULT_DELAY_MS = 800

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 시나리오에 맞춰 임시 가격 목록을 반환하는 로더를 만든다.
 * 로더마다 호출 횟수를 따로 세므로 'error-once'는 첫 호출만 실패한다.
 */
export function createMockPriceLoader(scenario, { delayMs = DEFAULT_DELAY_MS } = {}) {
  let attempt = 0

  return async function loadMockPrices() {
    attempt += 1
    await wait(delayMs)

    switch (scenario) {
      case 'empty':
        return []
      case 'error':
        throw new Error(`임시 오류입니다 (시도 ${attempt}회). 재시도해도 계속 실패하는 시나리오입니다.`)
      case 'error-once':
        if (attempt === 1) {
          throw new Error('임시 오류입니다 (시도 1회). "다시 시도"를 누르면 성공합니다.')
        }
        return MOCK_PRICES.map((row) => ({ ...row }))
      case 'success':
      default:
        return MOCK_PRICES.map((row) => ({ ...row }))
    }
  }
}
